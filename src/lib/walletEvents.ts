/**
 * Wallet History (BUD-96): one date-grouped list per account, built from the
 * domain records rather than from the balance audit.
 *
 * The old "Transfers" tab listed account_balance_history minus three change
 * types, so an expense written as `transaction`, a confirmed draft
 * (`draft_confirmed`) or a manual check could show up as a "transfer". Here a
 * transfer is a `transfers` row touching this account — one row per transfer
 * ID, whatever its two balance legs — an expense is a `transactions` row, and
 * the audit only contributes what no domain record represents: checks and
 * legacy entries (shown under All, never presented as a transfer).
 *
 * Pure: the route does the reads and authorization, this decides the rows.
 */
import { classifyDraft } from "@/lib/walletCash";
import { getTransferDeltas, type AccountType } from "@/lib/balance-utils";

export type WalletFilter = "all" | "expenses" | "transfers" | "checks";
export type WalletEventKind =
  | "expense"
  | "income"
  | "transfer"
  | "check"
  | "other";

export const WALLET_FILTERS: WalletFilter[] = [
  "all",
  "expenses",
  "transfers",
  "checks",
];

export const OBSERVATION_CHANGE_TYPES = [
  "cash_observed",
  "cash_matched",
  "cash_observation_undone",
] as const;

export const isObservationChange = (type: string) =>
  OBSERVATION_CHANGE_TYPES.some(change => change === type);

export const CHECK_CHANGE_TYPES = [
  "initial_set",
  "manual_set",
  "manual_adjustment",
  ...OBSERVATION_CHANGE_TYPES,
] as const;

/**
 * Audit rows that only mirror a domain record (a transaction or a transfer).
 * Those records are listed themselves, so these rows never become events.
 */
export const DOMAIN_MIRROR_CHANGE_TYPES = [
  "transaction",
  "transaction_expense",
  "transaction_income",
  "transaction_deleted",
  "transaction_updated",
  "transaction_moved",
  "transaction_restored",
  "draft_confirmed",
  "transfer",
  "transfer_in",
  "transfer_out",
  "transfer_updated",
  "transfer_deleted",
] as const;

export interface WalletAccountRef {
  id: string;
  user_id: string;
  type: AccountType;
  currency?: string | null;
}

type CategoryJoin =
  | { name: string | null; color?: string | null }
  | Array<{ name: string | null; color?: string | null }>
  | null;

export interface TransactionRow {
  id: string;
  date: string;
  amount: number | string;
  description: string | null;
  is_draft?: boolean;
  scheduled_date?: string | null;
  wallet_cash_status?: "paid" | "review" | null;
  is_debt_return?: boolean | null;
  inserted_at?: string | null;
  account_id?: string | null;
  user_id?: string | null;
  is_private?: boolean | null;
  receipt_url?: string | null;
  trip_id?: string | null;
  split_requested?: boolean | null;
  split_completed_at?: string | null;
  collaborator_id?: string | null;
  category?: CategoryJoin;
  subcategory?: CategoryJoin;
}

/** Everything the transaction detail needs, so a row opens without another read. */
export interface WalletTransactionDetail {
  id: string;
  date: string;
  /** As stored (positive). */
  amount: number;
  description: string;
  account_id: string;
  inserted_at: string;
  category: string | null;
  category_color: string | null;
  subcategory: string | null;
  user_id: string;
  is_owner: boolean;
  is_private: boolean;
  receipt_url: string | null;
  trip_id: string | null;
  split_requested: boolean;
  split_completed_at: string | null;
  collaborator_id: string | null;
}

export interface TransferAccountJoin {
  id: string;
  name: string | null;
  type?: AccountType | null;
  user_id: string | null;
  is_public?: boolean | null;
  currency?: string | null;
}

export interface TransferRow {
  id: string;
  user_id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number | string;
  to_amount: number | string | null;
  exchange_rate: number | string | null;
  description: string | null;
  date: string;
  transfer_type: "self" | "household" | null;
  recipient_user_id: string | null;
  fee_amount: number | string | null;
  returned_amount: number | string | null;
  household_link_id: string | null;
  return_of?: string | null;
  last_operation_id?: string | null;
  created_at: string;
  updated_at: string;
  from_account: TransferAccountJoin | TransferAccountJoin[] | null;
  to_account: TransferAccountJoin | TransferAccountJoin[] | null;
}

export interface HistoryRow {
  user_id?: string;
  id: string;
  change_type: string;
  previous_balance: number | string;
  new_balance: number | string;
  change_amount: number | string;
  reason: string | null;
  is_reconciliation: boolean | null;
  expected_balance: number | string | null;
  discrepancy_amount: number | string | null;
  discrepancy_explanation: string | null;
  transaction_id: string | null;
  transfer_id: string | null;
  effective_date: string;
  created_at: string;
}

/** Same shape as GET /api/transfers rows, so one receipt renders both. */
export interface WalletTransfer {
  id: string;
  user_id: string;
  from_account_id: string;
  to_account_id: string;
  from_account_name: string;
  to_account_name: string;
  from_account_type: AccountType;
  to_account_type: AccountType;
  from_account_user_id: string | null;
  to_account_user_id: string | null;
  from_account_currency: string;
  to_account_currency: string;
  amount: number;
  to_amount: number | null;
  exchange_rate: number | null;
  description: string;
  date: string;
  transfer_type: "self" | "household";
  recipient_user_id: string | null;
  fee_amount: number;
  returned_amount: number;
  household_link_id: string | null;
  return_of?: string | null;
  last_operation_id?: string | null;
  created_at: string;
  updated_at: string;
  is_owner: boolean;
  is_recipient: boolean;
}

export interface WalletEvent {
  /** Stable across pages: kind prefix + record id. */
  key: string;
  kind: WalletEventKind;
  paidDraft?: boolean;
  checkId?: string;
  statementLabel?: string;
  /** Local effective date (yyyy-MM-dd) the event is grouped under. */
  date: string;
  /** Tie-break within a day, newest first. */
  at: string;
  /** Signed effect on THIS account, in this account's currency. */
  amount: number;
  currency: string;
  title: string;
  subtitle: string | null;
  direction?: "in" | "out";
  transaction?: WalletTransactionDetail;
  transfer?: WalletTransfer;
  check?: {
    change_type: string;
    previous_balance: number;
    new_balance: number;
    expected: number | null;
    counted: number | null;
    note: string | null;
    is_match: boolean;
  };
}

const num = (value: number | string | null | undefined): number =>
  value == null ? 0 : Number(value);

const one = <T>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? (value[0] ?? null) : (value ?? null);

/** Kind of an audit row, or null when a domain record already represents it. */
export function classifyHistoryRow(
  row: Pick<HistoryRow, "change_type" | "transfer_id">,
): "check" | "other" | null {
  if ((CHECK_CHANGE_TYPES as readonly string[]).includes(row.change_type)) {
    return "check";
  }
  if (row.transfer_id) return null;
  if (
    (DOMAIN_MIRROR_CHANGE_TYPES as readonly string[]).includes(row.change_type)
  ) {
    return null;
  }
  return "other";
}

export function transactionEvent(
  row: TransactionRow,
  account: WalletAccountRef,
  viewerId?: string,
): WalletEvent {
  const category = one(row.category);
  const subcategory = one(row.subcategory);
  const ownerId = row.user_id ?? account.user_id;
  const amount = num(row.amount);
  const adds = row.is_debt_return || account.type !== "expense";
  const description = row.description ?? "";
  return {
    key: `tx:${row.id}`,
    paidDraft: row.is_draft === true,
    kind: adds ? "income" : "expense",
    date: row.date,
    at: row.inserted_at ?? `${row.date}T00:00:00Z`,
    amount: adds ? amount : -amount,
    currency: account.currency || "USD",
    title: description || category?.name || "Expense",
    subtitle: description ? (category?.name ?? null) : null,
    transaction: {
      id: row.id,
      date: row.date,
      amount,
      description,
      account_id: row.account_id ?? account.id,
      inserted_at: row.inserted_at ?? `${row.date}T00:00:00Z`,
      category: category?.name ?? null,
      category_color: category?.color ?? null,
      subcategory: subcategory?.name ?? null,
      user_id: ownerId,
      is_owner: viewerId ? ownerId === viewerId : true,
      is_private: row.is_private === true,
      receipt_url: row.receipt_url ?? null,
      trip_id: row.trip_id ?? null,
      split_requested: row.split_requested === true,
      split_completed_at: row.split_completed_at ?? null,
      collaborator_id: row.collaborator_id ?? null,
    },
  };
}

/**
 * The counterparty name is shown when the viewer may know that account: their
 * own, a public partner account, or a transfer they sent or received.
 */
function visibleName(
  join: TransferAccountJoin | null,
  viewerId: string,
  viewerIsParty: boolean,
): string {
  if (!join) return "Unknown";
  if (viewerIsParty || join.user_id === viewerId || join.is_public === true) {
    return join.name || "Unknown";
  }
  return "Private account";
}

export function formatWalletTransfer(
  row: TransferRow,
  viewerId: string,
): WalletTransfer {
  const from = one(row.from_account);
  const to = one(row.to_account);
  const viewerIsParty =
    row.user_id === viewerId || row.recipient_user_id === viewerId;
  const showFrom = !!from && (viewerIsParty || from.user_id === viewerId || from.is_public === true);
  const showTo = !!to && (viewerIsParty || to.user_id === viewerId || to.is_public === true);
  return {
    id: row.id,
    user_id: row.user_id,
    from_account_id: showFrom ? row.from_account_id : "",
    to_account_id: showTo ? row.to_account_id : "",
    from_account_name: visibleName(from, viewerId, viewerIsParty),
    to_account_name: visibleName(to, viewerId, viewerIsParty),
    from_account_type: (from?.type as AccountType) || "expense",
    to_account_type: (to?.type as AccountType) || "expense",
    from_account_user_id: from?.user_id ?? null,
    to_account_user_id: to?.user_id ?? null,
    from_account_currency: from?.currency || "USD",
    to_account_currency: to?.currency || "USD",
    amount: num(row.amount),
    to_amount: row.to_amount == null ? null : num(row.to_amount),
    exchange_rate: row.exchange_rate == null ? null : num(row.exchange_rate),
    description: showFrom && showTo ? row.description ?? "" : "",
    date: row.date,
    transfer_type: row.transfer_type || "self",
    recipient_user_id: row.recipient_user_id,
    fee_amount: num(row.fee_amount),
    returned_amount: num(row.returned_amount),
    household_link_id: row.household_link_id,
    return_of: row.return_of,
    last_operation_id: row.last_operation_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    is_owner: row.user_id === viewerId,
    is_recipient: row.recipient_user_id === viewerId,
  };
}

/** One row per transfer; its amount is the leg this account actually moved. */
export function transferEvent(
  row: TransferRow,
  account: WalletAccountRef,
  viewerId: string,
): WalletEvent {
  const transfer = formatWalletTransfer(row, viewerId);
  const { fromDelta, toDelta } = getTransferDeltas(
    transfer.amount,
    transfer.returned_amount,
    transfer.transfer_type,
    transfer.to_amount,
  );
  const direction: "in" | "out" =
    row.from_account_id === account.id ? "out" : "in";
  return {
    key: `tr:${row.id}`,
    kind: "transfer",
    date: row.date,
    at: row.created_at,
    amount: direction === "out" ? fromDelta : toDelta,
    currency:
      direction === "out"
        ? transfer.from_account_currency
        : transfer.to_account_currency,
    title: `${transfer.from_account_name} → ${transfer.to_account_name}`,
    subtitle: transfer.description || null,
    direction,
    transfer,
  };
}

export function historyEvent(
  row: HistoryRow,
  account: WalletAccountRef,
  kind: "check" | "other",
): WalletEvent {
  const observation = isObservationChange(row.change_type);
  const change = observation ? 0 : num(row.change_amount);
  const newBalance = num(row.new_balance);
  const expected =
    row.expected_balance == null ? null : num(row.expected_balance);
  // A check stores what the owner expected and the difference they counted.
  const counted =
    row.is_reconciliation && expected != null && (!observation || row.change_type === "cash_observed")
      ? Math.round((expected + num(row.discrepancy_amount)) * 100) / 100
      : null;
  return {
    key: `h:${row.id}`,
    kind,
    date: row.effective_date,
    at: row.created_at,
    amount: change,
    currency: account.currency || "USD",
    title: row.reason || (kind === "check" ? "Check" : row.change_type),
    subtitle: row.discrepancy_explanation,
    ...(kind === "check" && {
      check: {
        change_type: row.change_type,
        previous_balance: num(row.previous_balance),
        new_balance: newBalance,
        expected,
        counted,
        note: row.discrepancy_explanation,
        is_match: observation ? row.change_type === "cash_matched" : Math.abs(change) < 0.005,
      },
    }),
  };
}

export interface BuildWalletEventsInput {
  account: WalletAccountRef;
  viewerId: string;
  filter: WalletFilter;
  direction?: "in" | "out" | null;
  transactions?: TransactionRow[];
  transfers?: TransferRow[];
  history?: HistoryRow[];
}

/** Newest first; one event per domain record. */
export function buildWalletEvents({
  account,
  viewerId,
  filter,
  direction,
  transactions = [],
  transfers = [],
  history = [],
}: BuildWalletEventsInput): WalletEvent[] {
  const events = new Map<string, WalletEvent>();
  const add = (event: WalletEvent) => events.set(event.key, event);

  if (filter === "all" || filter === "expenses") {
    for (const row of transactions) {
      if (row.is_draft && classifyDraft({ ...row, scheduled_date: row.scheduled_date ?? null }, account.type) !== "paid") continue;
      const event = transactionEvent(row, account, viewerId);
      if (filter === "expenses" && event.kind !== "expense") continue;
      add(event);
    }
  }

  if (filter === "all" || filter === "transfers") {
    for (const row of transfers) {
      if (
        row.from_account_id !== account.id &&
        row.to_account_id !== account.id
      ) {
        continue;
      }
      const event = transferEvent(row, account, viewerId);
      if (direction && event.direction !== direction) continue;
      add(event);
    }
  }

  if (filter === "all" || filter === "checks") {
    for (const row of history) {
      const kind = classifyHistoryRow(row);
      if (!kind) continue;
      if (filter === "checks" && kind !== "check") continue;
      add(historyEvent(row, account, kind));
    }
  }

  return [...events.values()].sort(
    (a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at),
  );
}

/** Group by local effective date, newest day first. */
export function groupWalletEvents(
  events: WalletEvent[],
  dateFor: (event: WalletEvent) => string = event => event.date,
): Array<{ date: string; events: WalletEvent[]; total: number | null }> {
  const days = new Map<string, WalletEvent[]>();
  for (const event of events) {
    const date = dateFor(event);
    const list = days.get(date) ?? [];
    list.push(event);
    days.set(date, list);
  }
  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, list]) => {
      const currencies = new Set(list.map((e) => e.currency));
      // A day total only makes sense in one currency; mixed days show none.
      const total =
        currencies.size === 1
          ? Math.round(list.reduce((sum, e) => sum + e.amount, 0) * 100) / 100
          : null;
      return { date, events: list, total };
    });
}

/** yyyy-MM-dd arithmetic on calendar dates, independent of the host timezone. */
export function shiftIsoDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return shifted.toISOString().slice(0, 10);
}
