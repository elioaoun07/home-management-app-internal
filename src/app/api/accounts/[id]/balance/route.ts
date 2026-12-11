import { getAccessibleAccount } from "@/lib/accountAccess";
import { walletWriteError } from "@/lib/walletWriteError";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { summarizeWalletCash, type WalletDraftRow } from "@/lib/walletCash";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const postBalanceSchema = z.object({
  balance: z.number().finite(),
  seen_revision: z.string().regex(/^\d+$/).optional(),
  check_id: z.string().uuid().optional(),
  local_date: z.string().date().optional(),
  reason: z.string().max(200).nullish(),
  is_reconciliation: z.boolean().optional(),
  discrepancy_explanation: z.string().max(500).nullish(),
  // Undo support: when restoring a prior reconciliation, the client supplies
  // the original balance_set_at timestamp and the history row id to remove.
  balanceSetAt: z.string().datetime().optional(),
  restoreHistoryId: z.string().uuid().optional(),
});

async function lastMatchedAt(
  admin: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  state: {
    last_count: { kind?: string; recorded_at?: string } | null;
    uses_observations?: boolean;
    wallet_revision: string;
  },
): Promise<string | null | undefined> {
  if (!state.last_count) return null;
  if (state.last_count.kind === "match") return state.last_count.recorded_at;

  // Each embed returns at most one timestamp. The same statement reads the
  // revision so concurrent Matches or Undo cannot mix two snapshots.
  const fields = "revision:wallet_cash_revisions(version),legacy:wallet_cash_counts(at)";
  let query = admin.from("accounts")
    .select(state.uses_observations ? fields + ",matches:wallet_observations(recorded_at)" : fields)
    .eq("id", accountId)
    .eq("legacy.request->>mode", "match")
    .is("legacy.undone_at", null)
    .order("at", { referencedTable: "legacy", ascending: false })
    .limit(1, { referencedTable: "legacy" });
  if (state.uses_observations) {
    query = query.eq("matches.kind", "match")
      .is("matches.undone_at", null)
      .order("recorded_at", { referencedTable: "matches", ascending: false })
      .limit(1, { referencedTable: "matches" });
  }
  const { data, error } = await query.maybeSingle().overrideTypes<{
    revision: { version: number } | null;
    legacy: { at: string }[];
    matches?: { recorded_at: string }[];
  }, { merge: false }>();
  // Omit an unverified date; null is reserved for a confirmed absence.
  if (error || !data || String(data.revision?.version ?? 0) !== state.wallet_revision) return undefined;
  // The observation upgrade freezes legacy inserts; a surviving modern match is newer.
  return data.matches?.[0]?.recorded_at ?? data.legacy[0]?.at ?? null;
}

// GET /api/accounts/[id]/balance - Get balance for a specific account
export async function GET(
  _req: NextRequest,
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

  const account = await getAccessibleAccount(supabase, user.id, accountId);
  if (!account) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const admin = supabaseAdmin();
  const readWalletState = async () => {
    const args = { p_account_id: accountId };
    const observations = await supabase.rpc("wallet_observation_state", args);
    // The previous RPC still authorizes this viewer during rollout.
    const missingObservations = observations.error?.code === "PGRST202" ||
      (observations.error?.code === "42883" &&
        /function (?:public\.)?wallet_observation_state\(/i.test(observations.error.message));
    const state = missingObservations ? await supabase.rpc("wallet_count_state", args) : observations;
    return { ...state, missingObservations };
  };
  const [
    { data: balanceRow, error: balanceError },
    { data: draftTransactions, error: draftsError },
    { data: openDebts },
    { data: countState, error: countError, missingObservations },
  ] = await Promise.all([
    admin.from("account_balances").select("balance, balance_set_at, updated_at, created_at")
      .eq("account_id", accountId).maybeSingle(),
    admin.from("transactions").select(
      "id, amount, date, description, scheduled_date, is_debt_return, inserted_at, wallet_cash_status, is_private, wallet_private_source, user_id",
    ).eq("account_id", accountId).eq("is_draft", true).is("deleted_at", null)
      .order("inserted_at", { ascending: false }),
    admin.from("debts").select("original_amount, returned_amount")
      .eq("user_id", account.user_id).eq("status", "open"),
    readWalletState(),
  ]);
  if (countError?.code === "42501" || countError?.code === "PT404") {
    return NextResponse.json({ error: "Wallet unavailable" }, {
      status: countError.code === "PT404" ? 404 : 403,
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  }
  if (balanceError || draftsError || countError || !countState) {
    return NextResponse.json(
      { error: "Wallet figures unavailable" },
      { status: 503 },
    );
  }
  const storedBalance = balanceRow ? Number(balanceRow.balance) : 0;
  const balanceSetAt = balanceRow?.balance_set_at || null;
  const updatedAt = balanceRow?.updated_at || null;
  const createdAt = balanceRow?.created_at || null;
  const visibleDrafts = new Set(
    (draftTransactions ?? [])
      .filter(
        (row) =>
          (!row.is_private && !row.wallet_private_source) ||
          row.user_id === user.id,
      )
      .map((row) => row.id),
  );
  const cash = summarizeWalletCash(
    storedBalance,
    account.type,
    (draftTransactions ?? []) as WalletDraftRow[],
  );
  const regularDraftCount = cash.paidDraftCount + cash.reviewDraftCount;
  const totalDrafts = cash.paidDraftTotal + cash.reviewDraftTotal;

  // `balance` keeps its original meaning for existing readers (recurring
  // page, expense form): stored − every draft − every future payment. Wallet
  // cash checks use the explicit fields below instead (BUD-97).
  const currentBalance = cash.legacyBalance;

  // The rollout fallback cannot say whether a newer observation exists.
  const matchedAt = missingObservations ? undefined : await lastMatchedAt(admin, accountId, countState);

  const debtCount = openDebts?.length || 0;
  const totalOutstandingDebt =
    openDebts?.reduce(
      (sum, d) => sum + (Number(d.original_amount) - Number(d.returned_amount)),
      0,
    ) || 0;

  return NextResponse.json(
    {
      account_id: accountId,
      balance: currentBalance,
      pending_drafts: totalDrafts,
      draft_count: regularDraftCount,
      future_payment_total: cash.scheduledTotal,
      future_payment_count: cash.scheduledCount,
      // BUD-97 Wallet cash
      initialized: countState.initialized,
      cash_counts_available: !missingObservations,
      wallet_revision: missingObservations ? null : countState.wallet_revision,
      last_count: countState.last_count,
      last_matched_at: matchedAt,
      active_observation: countState.active_observation ?? null,
      uses_observations: countState.uses_observations === true,
      currency: account.currency,
      open_differences: countState.open_differences,
      is_owner: account.isOwner,
      posted_balance: countState.posted_balance,
      expected_cash: countState.expected_cash,
      paid_draft_total: countState.paid_draft_total,
      paid_draft_count: cash.paidDraftCount,
      review_draft_total: cash.reviewDraftTotal,
      review_draft_count: cash.reviewDraftCount,
      drafts: cash.drafts.filter((d) => visibleDrafts.has(d.id)).slice(0, 20),
      debt_count: debtCount,
      outstanding_debt: totalOutstandingDebt,
      balance_set_at: balanceSetAt,
      created_at: createdAt || new Date().toISOString(),
      updated_at: updatedAt || new Date().toISOString(),
    },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}

// Compatibility entry point for installed Wallet clients.
export async function POST(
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
  const body = await req.json();
  const parsed = postBalanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const account = await getAccessibleAccount(supabase, user.id, accountId);
  if (!account?.canWrite)
    return NextResponse.json({ error: "Wallet unavailable" }, { status: 404 });
  const { balance, restoreHistoryId, reason, discrepancy_explanation } =
    parsed.data;
  // Older clients use the posted figure and reference the original check for Undo.
  if (restoreHistoryId) {
    const { data, error } = await supabase.rpc("wallet_save_observation", {
      p_account_id: accountId,
      p_request: { check_id: restoreHistoryId },
      p_undo: true,
    });
    if (error) return walletWriteError(error);
    return NextResponse.json({ ...data, history_id: null });
  }
  const { data: state, error: readError } = await supabase.rpc(
    "wallet_observation_state",
    { p_account_id: accountId },
  );
  if (readError || !state)
    return NextResponse.json({ error: "Wallet unavailable" }, { status: 503 });
  // An absolute number alone cannot distinguish a delayed retry from a fresh
  // correction after a purchase. Older installed clients must refresh the card.
  const id = parsed.data.check_id ?? req.headers.get("Idempotency-Key");
  if (!id || !parsed.data.seen_revision || !parsed.data.local_date) {
    return NextResponse.json(
      {
        error: "Refresh Wallet and confirm the cash count",
        code: "refresh_required",
      },
      { status: 409 },
    );
  }
  const request = {
    check_id: id,
    mode: "observe",
    counted: Math.round((balance - state.paid_draft_total) * 100) / 100,
    seen_revision: parsed.data.seen_revision,
    seen_expected: state.expected_cash,
    seen_posted: state.posted_balance,
    local_date: parsed.data.local_date,
    note: discrepancy_explanation || reason || undefined,
  };
  const { data, error } = await supabase.rpc("wallet_save_observation", {
    p_account_id: accountId,
    p_request: request,
    p_undo: false,
  });
  if (error) return walletWriteError(error);
  if (data.code === "changed") return NextResponse.json(data, { status: 409 });
  return NextResponse.json({
    ...data,
    account_id: accountId,
    balance: data.posted_balance,
    previous_balance: data.previous_posted,
    previous_balance_set_at: data.previous_balance_set_at,
    history_id: data.check_id,
  });
}
