/**
 * Wallet cash (BUD-97): what the owner should be able to count.
 *
 *   posted        = account_balances.balance (every confirmed movement)
 *   expected cash = posted − drafts already paid from this Wallet
 *   scheduled     = future payments (drafts with a scheduled_date), kept apart
 *
 * A cash check compares the counted amount with EXPECTED cash and applies only
 * the difference to posted. The old "Balance matches" sent the displayed
 * figure (posted − every draft − every future payment) back as the new posted
 * balance, so a $12 draft and an $8 future payment turned $100 into $80 and
 * then displayed $60.
 *
 * Which drafts are "already paid": a regular (unscheduled) draft on an expense
 * account with a positive amount that is not a debt return. Every writer of
 * such drafts records a purchase that happened — the expense form's
 * missing-category save, voice, watch, ERA, Hub conversion and statement
 * import — and the Wallet already subtracted them before this change. Drafts
 * whose meaning is not settled (income/saving accounts, BUD-75; debt returns;
 * zero or negative amounts) stay out of expected cash and are listed for
 * review instead.
 */
import type { AccountType } from "@/lib/balance-utils";

export interface WalletDraftRow {
  id: string;
  amount: number | string;
  date: string | null;
  description: string | null;
  scheduled_date: string | null;
  is_debt_return?: boolean | null;
  inserted_at?: string | null;
}

export type WalletDraftStatus = "paid" | "review" | "scheduled";

export interface WalletDraft {
  id: string;
  amount: number;
  date: string | null;
  description: string;
  status: WalletDraftStatus;
}

export interface WalletCash {
  /** Stored balance: every posted movement. */
  posted: number;
  /** What the owner should be able to count. */
  expected: number;
  paidDraftTotal: number;
  paidDraftCount: number;
  reviewDraftTotal: number;
  reviewDraftCount: number;
  scheduledTotal: number;
  scheduledCount: number;
  /** Pre-BUD-97 `balance` field: posted − every draft − every future payment. */
  legacyBalance: number;
  drafts: WalletDraft[];
}

export const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

/** Money equality after arithmetic: compare whole cents. */
export const sameMoney = (a: number, b: number): boolean =>
  Math.round(a * 100) === Math.round(b * 100);

export function classifyDraft(
  draft: Pick<WalletDraftRow, "amount" | "scheduled_date" | "is_debt_return">,
  accountType: AccountType,
): WalletDraftStatus {
  if (draft.scheduled_date) return "scheduled";
  const amount = Number(draft.amount);
  if (
    accountType === "expense" &&
    !draft.is_debt_return &&
    Number.isFinite(amount) &&
    amount > 0
  ) {
    return "paid";
  }
  return "review";
}

export function summarizeWalletCash(
  posted: number,
  accountType: AccountType,
  draftRows: WalletDraftRow[],
): WalletCash {
  let paidDraftTotal = 0;
  let paidDraftCount = 0;
  let reviewDraftTotal = 0;
  let reviewDraftCount = 0;
  let scheduledTotal = 0;
  let scheduledCount = 0;
  let regularRaw = 0;
  let scheduledRaw = 0;
  const drafts: WalletDraft[] = [];

  for (const row of draftRows) {
    const amount = Number(row.amount);
    const status = classifyDraft(row, accountType);
    if (status === "scheduled") {
      scheduledTotal += amount;
      scheduledCount++;
      scheduledRaw += amount;
      continue;
    }
    regularRaw += amount;
    if (status === "paid") {
      paidDraftTotal += amount;
      paidDraftCount++;
    } else {
      reviewDraftTotal += amount;
      reviewDraftCount++;
    }
    drafts.push({
      id: row.id,
      amount,
      date: row.date,
      description: row.description ?? "",
      status,
    });
  }

  return {
    posted: round2(posted),
    expected: round2(posted - paidDraftTotal),
    paidDraftTotal: round2(paidDraftTotal),
    paidDraftCount,
    reviewDraftTotal: round2(reviewDraftTotal),
    reviewDraftCount,
    scheduledTotal: round2(scheduledTotal),
    scheduledCount,
    // Unrounded on purpose: identical to the field existing readers consume.
    legacyBalance: posted - (regularRaw + scheduledRaw),
    drafts,
  };
}

/** The money a check moves: zero for a match, counted − expected otherwise. */
export function checkDelta(
  mode: "match" | "correct",
  expected: number,
  counted?: number,
): number {
  if (mode === "match") return 0;
  if (counted === undefined || !Number.isFinite(counted)) {
    throw new Error("A correction needs the counted amount");
  }
  return round2(counted - expected);
}
