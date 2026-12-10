import { getAccessibleAccount } from "@/lib/accountAccess";
import { getErrorCode } from "@/lib/errors";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import {
  checkDelta,
  round2,
  sameMoney,
  summarizeWalletCash,
  type WalletCash,
  type WalletDraftRow,
} from "@/lib/walletCash";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * Wallet cash checks (BUD-97).
 *
 * POST   — "Matches $88" (mode match: checkpoint, zero money) or "Correct"
 *          (mode correct: posted moves by counted − expected, once).
 * DELETE — Undo one check: the inverse delta plus the previous checkpoint,
 *          only while it is still the latest check. Later spends survive.
 *
 * Guarantees, without a DB transaction (the atomic primitive is BUD-63):
 * - Version check: the client sends the posted and expected figures it showed;
 *   if either changed, nothing is written and the new figures come back (409).
 * - The balance and the checkpoint move in ONE row update, compare-and-swapped
 *   on the exact stored balance, so an intervening spend is never overwritten.
 * - `check_id` is the audit row's id: a repeated Save replays, never re-applies.
 * - If the audit row cannot be written the balance update is reversed with
 *   the same compare-and-swap, so a check is never half-applied silently.
 *
 * This is the manual-checkpoint route, like POST /api/accounts/[id]/balance:
 * it is the only kind of write allowed to move balance_set_at.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().finite().gte(-1e12).lte(1e12);

const checkSchema = z
  .object({
    check_id: z.string().uuid(),
    mode: z.enum(["match", "correct"]),
    counted: money.optional(),
    seen_posted: money,
    seen_expected: money,
    note: z.string().trim().max(200).optional(),
    local_date: isoDate,
  })
  .refine((v) => v.mode === "match" || v.counted !== undefined, {
    message: "counted is required for a correction",
    path: ["counted"],
  });

const undoSchema = z.object({
  check_id: z.string().uuid(),
  previous_balance_set_at: z.string().datetime().nullable(),
});

export type WalletCheckInput = z.infer<typeof checkSchema>;

const CHECK_TYPES = ["initial_set", "manual_set"];
const MAX_CAS_ATTEMPTS = 5;

type Admin = ReturnType<typeof supabaseAdmin>;

interface StoredBalance {
  text: string | null;
  balanceSetAt: string | null;
}

async function readStored(admin: Admin, accountId: string): Promise<StoredBalance> {
  const { data } = await admin
    .from("account_balances")
    .select("balance::text, balance_set_at")
    .eq("account_id", accountId)
    .maybeSingle();
  const row = data as { balance?: string; balance_set_at?: string } | null;
  return {
    text: row?.balance ?? null,
    balanceSetAt: row?.balance_set_at ?? null,
  };
}

async function readCash(
  admin: Admin,
  accountId: string,
  accountType: "expense" | "income" | "saving",
): Promise<{ stored: StoredBalance; cash: WalletCash }> {
  const [stored, drafts] = await Promise.all([
    readStored(admin, accountId),
    admin
      .from("transactions")
      .select("id, amount, date, description, scheduled_date, is_debt_return")
      .eq("account_id", accountId)
      .eq("is_draft", true)
      .is("deleted_at", null),
  ]);
  const posted = stored.text === null ? 0 : Number(stored.text);
  return {
    stored,
    cash: summarizeWalletCash(
      posted,
      accountType,
      (drafts.data ?? []) as WalletDraftRow[],
    ),
  };
}

function figures(cash: WalletCash) {
  return {
    posted_balance: cash.posted,
    expected_cash: cash.expected,
    paid_draft_total: cash.paidDraftTotal,
    paid_draft_count: cash.paidDraftCount,
  };
}

function changed(cash: WalletCash) {
  return NextResponse.json(
    { error: "Wallet changed", code: "changed", ...figures(cash) },
    { status: 409 },
  );
}

async function logIssue(admin: Admin, userId: string, message: string, detail: unknown) {
  try {
    await admin.from("error_logs").insert({
      user_id: userId,
      error_message: message,
      error_stack: JSON.stringify(detail ?? {}),
      component_name: "walletCheck",
    });
  } catch {
    /* diagnostics only */
  }
}

/** Shape of a stored check, returned for both first writes and replays. */
function checkResult(row: Record<string, unknown>, previousSetAt: string | null) {
  const expected = Number(row.expected_balance);
  const delta = Number(row.change_amount);
  return {
    check_id: row.id,
    mode: Math.abs(delta) < 0.005 ? "match" : "correct",
    delta,
    previous_posted: Number(row.previous_balance),
    posted_balance: Number(row.new_balance),
    expected_before: expected,
    counted: round2(expected + delta),
    balance_set_at: row.created_at,
    previous_balance_set_at: previousSetAt,
  };
}

async function authorize(req: NextRequest, params: Promise<{ id: string }>) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const { id: accountId } = await params;
  const account = await getAccessibleAccount(supabase, user.id, accountId);
  if (!account?.canWrite) {
    return { error: NextResponse.json({ error: "Account not found" }, { status: 404 }) };
  }
  return { user, account, accountId };
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const parsed = checkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const auth = await authorize(req, params);
  if (auth.error) return auth.error;
  const { user, account, accountId } = auth;
  const input = parsed.data;
  const admin = supabaseAdmin();

  // A repeated Save (lost response, double tap) answers with what committed.
  const { data: existing } = await admin
    .from("account_balance_history")
    .select("*")
    .eq("id", input.check_id)
    .maybeSingle();
  if (existing) {
    if (existing.account_id !== accountId) {
      return NextResponse.json({ error: "Check id already used" }, { status: 409 });
    }
    return NextResponse.json({ ...checkResult(existing, null), replay: true });
  }

  const { stored, cash } = await readCash(admin, accountId, account.type);

  // Show the new figure before accepting a count made against an old one.
  if (
    !sameMoney(cash.posted, input.seen_posted) ||
    !sameMoney(cash.expected, input.seen_expected)
  ) {
    return changed(cash);
  }

  const delta = checkDelta(input.mode, cash.expected, input.counted);
  const newBalance = round2(cash.posted + delta);
  // Each check's stamp is strictly later than the one it replaces, so "is this
  // still the latest check?" (Undo) can never tie.
  const previousMs = stored.balanceSetAt
    ? new Date(stored.balanceSetAt).getTime()
    : 0;
  const now = new Date(Math.max(Date.now(), previousMs + 1)).toISOString();
  const initialSet = stored.text === null;

  // Balance and checkpoint in one row write, guarded by the exact stored value.
  if (initialSet) {
    const { error } = await admin.from("account_balances").insert({
      account_id: accountId,
      user_id: account.user_id,
      balance: newBalance,
      balance_set_at: now,
      updated_at: now,
    });
    if (error) {
      if (getErrorCode(error) === "23505") {
        return changed((await readCash(admin, accountId, account.type)).cash);
      }
      return NextResponse.json({ error: "Not saved" }, { status: 500 });
    }
  } else {
    const { data: swapped, error } = await admin
      .from("account_balances")
      .update({ balance: newBalance, balance_set_at: now, updated_at: now })
      .eq("account_id", accountId)
      .eq("balance", stored.text)
      .select("account_id");
    if (error) {
      return NextResponse.json({ error: "Not saved" }, { status: 500 });
    }
    if ((swapped?.length ?? 0) === 0) {
      return changed((await readCash(admin, accountId, account.type)).cash);
    }
  }

  const historyRow = {
    id: input.check_id,
    account_id: accountId,
    user_id: user.id,
    previous_balance: cash.posted,
    new_balance: newBalance,
    change_amount: delta,
    change_type: initialSet ? "initial_set" : "manual_set",
    reason: delta === 0 ? "Matches" : "Correction",
    is_reconciliation: true,
    expected_balance: cash.expected,
    discrepancy_amount: delta,
    discrepancy_explanation: input.note || null,
    effective_date: input.local_date,
    created_at: now,
  };
  const { error: historyError } = await admin
    .from("account_balance_history")
    .insert(historyRow);

  if (historyError) {
    const duplicate = getErrorCode(historyError) === "23505";
    // Put the balance and checkpoint back exactly as they were, but only if
    // nothing moved them since our write.
    if (delta !== 0 || !duplicate) {
      const revert = initialSet
        ? await admin
            .from("account_balances")
            .delete()
            .eq("account_id", accountId)
            .eq("balance_set_at", now)
            .select("account_id")
        : await admin
            .from("account_balances")
            .update({
              balance: cash.posted,
              balance_set_at: stored.balanceSetAt,
              updated_at: new Date().toISOString(),
            })
            .eq("account_id", accountId)
            .eq("balance", newBalance)
            .eq("balance_set_at", now)
            .select("account_id");
      if (revert.error || (revert.data?.length ?? 0) === 0) {
        await logIssue(admin, user.id, "Wallet check left without audit row", {
          accountId,
          check: historyRow,
          historyError,
          revertError: revert.error ?? "balance moved before revert",
        });
      }
    }
    if (duplicate) {
      const { data: winner } = await admin
        .from("account_balance_history")
        .select("*")
        .eq("id", input.check_id)
        .maybeSingle();
      if (winner?.account_id === accountId) {
        return NextResponse.json({ ...checkResult(winner, null), replay: true });
      }
    }
    return NextResponse.json({ error: "Not saved" }, { status: 500 });
  }

  return NextResponse.json(checkResult(historyRow, stored.balanceSetAt));
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const parsed = undoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const auth = await authorize(req, params);
  if (auth.error) return auth.error;
  const { user, accountId } = auth;
  const { check_id: checkId, previous_balance_set_at: previousSetAt } =
    parsed.data;
  const admin = supabaseAdmin();

  const { data: row } = await admin
    .from("account_balance_history")
    .select("*")
    .eq("id", checkId)
    .eq("account_id", accountId)
    .maybeSingle();
  // Already undone (or never written): nothing left to reverse.
  if (!row) return NextResponse.json({ undone: true, replay: true });
  if (!row.is_reconciliation || !CHECK_TYPES.includes(row.change_type)) {
    return NextResponse.json({ error: "Not a cash check" }, { status: 400 });
  }
  if (
    previousSetAt &&
    new Date(previousSetAt).getTime() > new Date(row.created_at).getTime()
  ) {
    return NextResponse.json({ error: "Invalid checkpoint" }, { status: 400 });
  }

  const delta = Number(row.change_amount);
  let restored = false;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS && !restored; attempt++) {
    const stored = await readStored(admin, accountId);
    // A later check owns the checkpoint now; undoing this one would rewrite it.
    if (!stored.text || stored.balanceSetAt === null) break;
    if (new Date(stored.balanceSetAt).getTime() !== new Date(row.created_at).getTime()) {
      return NextResponse.json(
        { error: "Checked again since", code: "superseded" },
        { status: 409 },
      );
    }
    const { data: swapped, error } = await admin
      .from("account_balances")
      .update({
        // The inverse delta, not the old absolute: later spends stay counted.
        balance: round2(Number(stored.text) - delta),
        balance_set_at: previousSetAt ?? stored.balanceSetAt,
        updated_at: new Date().toISOString(),
      })
      .eq("account_id", accountId)
      .eq("balance", stored.text)
      .eq("balance_set_at", stored.balanceSetAt)
      .select("account_id");
    if (error) {
      return NextResponse.json({ error: "Not undone" }, { status: 500 });
    }
    restored = (swapped?.length ?? 0) > 0;
  }
  if (!restored) {
    return NextResponse.json({ error: "Not undone" }, { status: 409 });
  }

  const { error: deleteError } = await admin
    .from("account_balance_history")
    .delete()
    .eq("id", checkId)
    .eq("account_id", accountId);
  if (deleteError) {
    await logIssue(admin, user.id, "Wallet check undone but audit row kept", {
      accountId,
      checkId,
      deleteError,
    });
  }

  return NextResponse.json({ undone: true, delta: -delta });
}
