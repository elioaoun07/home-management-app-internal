import { getAccessibleAccount } from "@/lib/accountAccess";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import {
  buildWalletEvents,
  CHECK_CHANGE_TYPES,
  DOMAIN_MIRROR_CHANGE_TYPES,
  shiftIsoDate,
  type HistoryRow,
  type TransactionRow,
  type TransferRow,
} from "@/lib/walletEvents";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const querySchema = z.object({
  filter: z.enum(["all", "expenses", "transfers", "checks"]).default("all"),
  direction: z.enum(["in", "out"]).optional(),
  /** Newest local date of the window (inclusive); the client sends its today. */
  end: isoDate.optional(),
  /** Window length in days. */
  days: z.coerce.number().int().min(1).max(366).default(31),
});

/** A month of a personal wallet is far below this; it only bounds a bad day. */
const ROW_CAP = 1000;

const TRANSFER_SELECT = `
  id, user_id, from_account_id, to_account_id, amount, to_amount, exchange_rate,
  description, date, transfer_type, recipient_user_id, fee_amount,
  returned_amount, household_link_id, created_at, updated_at,
  from_account:accounts!transfers_from_account_id_fkey(id, name, type, user_id, is_public, currency),
  to_account:accounts!transfers_to_account_id_fkey(id, name, type, user_id, is_public, currency)
`;

/**
 * GET /api/accounts/[id]/balance/events — Wallet History (BUD-96).
 *
 * One window of dated events for this account: expenses and income from
 * `transactions`, one row per `transfers` record touching the account, and
 * checks/legacy entries from the audit. Every read is filtered by this account
 * BEFORE any limit, so a busy household never pushes an older Wallet transfer
 * out of reach; `next_end` names the newest older date that has a matching
 * event, so "Older" jumps straight to it.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: accountId } = await params;
  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { filter, direction, days } = parsed.data;
  const end = parsed.data.end ?? new Date().toISOString().slice(0, 10);
  const start = shiftIsoDate(end, -(days - 1));

  const account = await getAccessibleAccount(supabase, user.id, accountId);
  if (!account?.canRead) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  // Reads after authorization use the service role, like the other balance
  // reads, so a missing RLS grant cannot silently empty the list.
  const admin = supabaseAdmin();
  const wantTransactions = filter === "all" || filter === "expenses";
  const wantTransfers = filter === "all" || filter === "transfers";
  const wantHistory = filter === "all" || filter === "checks";

  const transactionsQuery = () => {
    let q = admin
      .from("transactions")
      .select(
        `id, date, amount, description, is_debt_return, inserted_at, account_id,
         user_id, is_private, receipt_url, trip_id, split_requested,
         split_completed_at, collaborator_id,
         category:user_categories!transactions_category_fk(name, color),
         subcategory:user_categories!transactions_subcategory_fk(name)`,
      )
      .eq("account_id", accountId)
      .eq("is_draft", false)
      .is("deleted_at", null);
    if (!account.isOwner) q = q.eq("is_private", false);
    if (filter === "expenses") {
      // Expenses only exist on expense accounts (other types add money).
      q = q.eq("is_debt_return", false);
    }
    return q;
  };

  const transfersQuery = () => {
    let q = admin.from("transfers").select(TRANSFER_SELECT).is("deleted_at", null);
    if (direction === "in") q = q.eq("to_account_id", accountId);
    else if (direction === "out") q = q.eq("from_account_id", accountId);
    else
      q = q.or(`from_account_id.eq.${accountId},to_account_id.eq.${accountId}`);
    return q;
  };

  const historyQuery = () => {
    let q = admin
      .from("account_balance_history")
      .select(
        `id, change_type, previous_balance, new_balance, change_amount, reason,
         is_reconciliation, expected_balance, discrepancy_amount,
         discrepancy_explanation, transaction_id, transfer_id, effective_date,
         created_at`,
      )
      .eq("account_id", accountId);
    if (filter === "checks") {
      q = q.in("change_type", [...CHECK_CHANGE_TYPES]);
    } else {
      q = q
        .is("transfer_id", null)
        .not("change_type", "in", `(${DOMAIN_MIRROR_CHANGE_TYPES.join(",")})`);
    }
    return q;
  };

  const expensesOnly = filter === "expenses" && account.type !== "expense";

  const [txResult, trResult, histResult, olderTx, olderTr, olderHist] =
    await Promise.all([
      wantTransactions && !expensesOnly
        ? transactionsQuery()
            .gte("date", start)
            .lte("date", end)
            .order("date", { ascending: false })
            .order("inserted_at", { ascending: false })
            .limit(ROW_CAP)
        : null,
      wantTransfers
        ? transfersQuery()
            .gte("date", start)
            .lte("date", end)
            .order("date", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(ROW_CAP)
        : null,
      wantHistory
        ? historyQuery()
            .gte("effective_date", start)
            .lte("effective_date", end)
            .order("created_at", { ascending: false })
            .limit(ROW_CAP)
        : null,
      wantTransactions && !expensesOnly
        ? transactionsQuery()
            .lt("date", start)
            .order("date", { ascending: false })
            .limit(1)
        : null,
      wantTransfers
        ? transfersQuery()
            .lt("date", start)
            .order("date", { ascending: false })
            .limit(1)
        : null,
      wantHistory
        ? historyQuery()
            .lt("effective_date", start)
            .order("effective_date", { ascending: false })
            .limit(1)
        : null,
    ]);

  const failed = [txResult, trResult, histResult, olderTx, olderTr, olderHist]
    .map((r) => r?.error)
    .find(Boolean);
  if (failed) {
    console.error("[wallet events] read failed", failed);
    return NextResponse.json(
      { error: "Failed to load history" },
      { status: 500 },
    );
  }

  const events = buildWalletEvents({
    account: {
      id: account.id,
      user_id: account.user_id,
      type: account.type,
      currency: account.currency,
    },
    viewerId: user.id,
    filter,
    direction: direction ?? null,
    transactions: (txResult?.data ?? []) as unknown as TransactionRow[],
    transfers: (trResult?.data ?? []) as unknown as TransferRow[],
    history: (histResult?.data ?? []) as unknown as HistoryRow[],
  });

  // Audit-only "other" rows that classify as mirrors were excluded above; an
  // older audit row may still classify as nothing, which only costs one empty
  // "Older" step. Dates are compared as strings (yyyy-MM-dd).
  const olderDates = [
    (olderTx?.data?.[0] as { date?: string } | undefined)?.date,
    (olderTr?.data?.[0] as { date?: string } | undefined)?.date,
    (olderHist?.data?.[0] as { effective_date?: string } | undefined)
      ?.effective_date,
  ].filter((d): d is string => !!d);
  const nextEnd = olderDates.length ? olderDates.sort().at(-1)! : null;

  return NextResponse.json({
    account_id: accountId,
    currency: account.currency || "USD",
    filter,
    direction: direction ?? null,
    start,
    end,
    events,
    next_end: nextEnd,
  });
}
