// BUD-96: Wallet History is built from domain records. The old "Transfers"
// tab read the balance audit minus three change types, so an expense written
// as `transaction`, a confirmed draft or a manual check could appear there.
//
// WORKED EXAMPLE (self transfer $25, Wallet $100 → Savings $50)
//   legs −25 / +25                 → Wallet $75, Savings $75
//   Wallet Transfers               → one row "Wallet → Savings −$25"
//   Savings Transfers              → the same transfer id, "+$25"
//   spend (sum of expense rows)    → $0
//   Undo (delete)                  → Wallet $100, Savings $50 (transfer hooks)
import { describe, expect, it } from "vitest";
import {
  buildWalletEvents,
  classifyHistoryRow,
  groupWalletEvents,
  shiftIsoDate,
  type HistoryRow,
  type TransactionRow,
  type TransferRow,
} from "./walletEvents";

const ME = "user-me";
const PARTNER = "user-partner";
const WALLET = { id: "wallet", user_id: ME, type: "expense" as const, currency: "USD" };
const SAVINGS = { id: "savings", user_id: ME, type: "saving" as const, currency: "USD" };
const EUR_CASH = { id: "eur", user_id: ME, type: "expense" as const, currency: "EUR" };

const join = (a: { id: string; user_id: string; type: string; currency: string }, name: string, isPublic = false) => ({
  id: a.id,
  name,
  type: a.type as "expense",
  user_id: a.user_id,
  is_public: isPublic,
  currency: a.currency,
});

function transfer(over: Partial<TransferRow> & { id: string }): TransferRow {
  return {
    user_id: ME,
    from_account_id: WALLET.id,
    to_account_id: SAVINGS.id,
    amount: 25,
    to_amount: null,
    exchange_rate: null,
    description: "",
    date: "2026-12-07",
    transfer_type: "self",
    recipient_user_id: null,
    fee_amount: 0,
    returned_amount: 0,
    household_link_id: null,
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    from_account: join(WALLET, "Wallet"),
    to_account: join(SAVINGS, "Savings"),
    ...over,
  };
}

function history(over: Partial<HistoryRow> & { id: string; change_type: string }): HistoryRow {
  return {
    previous_balance: 100,
    new_balance: 100,
    change_amount: 0,
    reason: null,
    is_reconciliation: false,
    expected_balance: null,
    discrepancy_amount: null,
    discrepancy_explanation: null,
    transaction_id: null,
    transfer_id: null,
    effective_date: "2026-12-07",
    created_at: "2026-12-07T09:00:00Z",
    ...over,
  };
}

const tx = (over: Partial<TransactionRow> & { id: string }): TransactionRow => ({
  date: "2026-12-07",
  amount: 12,
  description: "Coffee",
  is_debt_return: false,
  inserted_at: "2026-12-07T08:00:00Z",
  category: { name: "Food", color: "#fff" },
  ...over,
});

// The mixed day from the acceptance criteria, as stored today.
const transactions = [
  tx({ id: "t-expense" }),
  tx({ id: "t-draft-confirmed", description: "Bread", amount: 3 }),
  tx({ id: "t-split", description: "Dinner", amount: 40 }),
];
const transfers = [transfer({ id: "tr-1" })];
const audit = [
  // ordinary expense written with the generic type the old filter admitted
  history({ id: "h-tx", change_type: "transaction", change_amount: -12, transaction_id: "t-expense" }),
  history({ id: "h-draft", change_type: "draft_confirmed", change_amount: -3, transaction_id: "t-draft-confirmed" }),
  history({ id: "h-split", change_type: "transaction_expense", change_amount: -40, transaction_id: "t-split" }),
  history({ id: "h-check", change_type: "manual_set", is_reconciliation: true, expected_balance: 100, discrepancy_amount: 0, reason: "Reconciliation confirmed" }),
  history({ id: "h-out", change_type: "transfer_out", change_amount: -25, transfer_id: "tr-1" }),
  history({ id: "h-legacy", change_type: "split_bill_paid", change_amount: -5, reason: "Split with partner" }),
];

describe("classifyHistoryRow", () => {
  it("keeps checks, drops rows a domain record already shows, keeps unknown legacy rows", () => {
    expect(classifyHistoryRow({ change_type: "manual_set", transfer_id: null })).toBe("check");
    expect(classifyHistoryRow({ change_type: "initial_set", transfer_id: null })).toBe("check");
    expect(classifyHistoryRow({ change_type: "transaction", transfer_id: null })).toBeNull();
    expect(classifyHistoryRow({ change_type: "draft_confirmed", transfer_id: null })).toBeNull();
    expect(classifyHistoryRow({ change_type: "transfer_out", transfer_id: "x" })).toBeNull();
    expect(classifyHistoryRow({ change_type: "split_bill_paid", transfer_id: null })).toBe("other");
  });
});

describe("buildWalletEvents — BUD-96 mixed history", () => {
  const input = { account: WALLET, viewerId: ME, transactions, transfers, history: audit };

  it("preserves observation gaps as evidence and totals only the real purchase", () => {
    const cashEvents = [
      history({ id: "count", change_type: "cash_observed", is_reconciliation: true, expected_balance: 150, discrepancy_amount: -50 }),
      history({ id: "match", change_type: "cash_matched", is_reconciliation: true, expected_balance: 110, discrepancy_amount: -10 }),
      history({ id: "undo", change_type: "cash_observation_undone" }),
    ];
    const events = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "all",
      history: cashEvents, transactions: [tx({id:"purchase", amount:40})] });
    expect(events.find(e => e.key === "h:count")).toMatchObject({ kind: "check", amount: 0, check: { expected: 150, counted: 100, is_match: false } });
    expect(events.find(e => e.key === "h:match")).toMatchObject({ kind: "check", amount: 0, check: { expected: 110, counted: null, is_match: true } });
    expect(events.find(e => e.key === "h:undo")).toMatchObject({ kind: "check", amount: 0, check: { counted: null, is_match: false } });
    expect(groupWalletEvents(events).map(d => d.total)).toEqual([-40]);
  });

  it("Transfers shows exactly the one real transfer", () => {
    const events = buildWalletEvents({ ...input, filter: "transfers" });
    expect(events.map((e) => e.key)).toEqual(["tr:tr-1"]);
    expect(events[0]).toMatchObject({
      kind: "transfer",
      direction: "out",
      amount: -25,
      currency: "USD",
      title: "Wallet → Savings",
    });
  });

  it("All keeps every authorized event once, including the legacy audit row", () => {
    const events = buildWalletEvents({ ...input, filter: "all" });
    expect(events.map((e) => e.key).sort()).toEqual(
      ["h:h-check", "h:h-legacy", "tr:tr-1", "tx:t-draft-confirmed", "tx:t-expense", "tx:t-split"].sort(),
    );
    expect(events.find((e) => e.key === "h:h-legacy")?.kind).toBe("other");
  });

  it("Expenses and Checks stay in their own filters", () => {
    expect(buildWalletEvents({ ...input, filter: "expenses" }).map((e) => e.kind)).toEqual([
      "expense",
      "expense",
      "expense",
    ]);
    const checks = buildWalletEvents({ ...input, filter: "checks" });
    expect(checks.map((e) => e.key)).toEqual(["h:h-check"]);
    expect(checks[0].check).toMatchObject({ is_match: true, counted: 100 });
  });

  it("a transfer contributes zero spend", () => {
    const events = buildWalletEvents({ ...input, transactions: [], filter: "all" });
    const spend = events.filter((e) => e.kind === "expense").reduce((s, e) => s + e.amount, 0);
    expect(spend).toBe(0);
  });

  it("both legs open the same receipt", () => {
    const fromWallet = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "transfers", transfers });
    const fromSavings = buildWalletEvents({ account: SAVINGS, viewerId: ME, filter: "transfers", transfers });
    expect(fromWallet[0].transfer).toEqual(fromSavings[0].transfer);
    expect(fromSavings[0]).toMatchObject({ direction: "in", amount: 25 });
  });

  it("direction filter narrows Transfers", () => {
    const refill = transfer({ id: "tr-in", from_account_id: SAVINGS.id, to_account_id: WALLET.id, from_account: join(SAVINGS, "Savings"), to_account: join(WALLET, "Wallet") });
    const all = [...transfers, refill];
    const ins = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "transfers", direction: "in", transfers: all });
    expect(ins.map((e) => e.key)).toEqual(["tr:tr-in"]);
    expect(ins[0].title).toBe("Savings → Wallet");
  });
});

describe("receipt units — returned cash, fee and FX", () => {
  it("household transfer: the sender's leg is amount minus returned cash", () => {
    const sent = transfer({
      id: "tr-h",
      transfer_type: "household",
      amount: 50,
      returned_amount: 10,
      fee_amount: 40,
      recipient_user_id: PARTNER,
      to_account_id: "partner-wallet",
      to_account: { id: "partner-wallet", name: "Her Wallet", type: "expense", user_id: PARTNER, is_public: false, currency: "USD" },
    });
    const [event] = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "transfers", transfers: [sent] });
    expect(event.amount).toBe(-40);
    expect(event.transfer).toMatchObject({ amount: 50, returned_amount: 10, fee_amount: 40 });
    // I sent it, so I may see where it went.
    expect(event.title).toBe("Wallet → Her Wallet");
  });

  it("conversion: each account sees its own currency", () => {
    const fx = transfer({
      id: "tr-fx",
      to_account_id: EUR_CASH.id,
      to_account: join(EUR_CASH, "Euro cash"),
      amount: 100,
      to_amount: 85,
      exchange_rate: 0.85,
    });
    const [out] = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "transfers", transfers: [fx] });
    const [inn] = buildWalletEvents({ account: EUR_CASH, viewerId: ME, filter: "transfers", transfers: [fx] });
    expect(out).toMatchObject({ amount: -100, currency: "USD" });
    expect(inn).toMatchObject({ amount: 85, currency: "EUR" });
    expect(groupWalletEvents([out, inn])[0].total).toBeNull();
  });

  it("hides a private counterparty the viewer is not party to", () => {
    // Partner's public wallet → partner's private savings, viewed by me.
    const theirs = transfer({
      id: "tr-p",
      user_id: PARTNER,
      from_account_id: "pw",
      to_account_id: "ps",
      from_account: { id: "pw", name: "Her Wallet", type: "expense", user_id: PARTNER, is_public: true, currency: "USD" },
      to_account: { id: "ps", name: "Her Savings", type: "saving", user_id: PARTNER, is_public: false, currency: "USD" },
    });
    const [event] = buildWalletEvents({
      account: { id: "pw", user_id: PARTNER, type: "expense", currency: "USD" },
      viewerId: ME,
      filter: "transfers",
      transfers: [theirs],
    });
    expect(event.title).toBe("Her Wallet → Private account");
  });
});

describe("groupWalletEvents", () => {
  it("groups by local effective date, newest first, with a single-currency total", () => {
    const events = buildWalletEvents({
      account: WALLET,
      viewerId: ME,
      filter: "all",
      transactions: [tx({ id: "a", date: "2026-12-06" }), tx({ id: "b", date: "2026-12-07", amount: 8 })],
      transfers: [transfer({ id: "c", date: "2026-12-07" })],
    });
    const days = groupWalletEvents(events);
    expect(days.map((d) => d.date)).toEqual(["2026-12-07", "2026-12-06"]);
    expect(days[0].total).toBe(-33);
  });

  it("shiftIsoDate crosses month and year boundaries", () => {
    expect(shiftIsoDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftIsoDate("2027-01-01", -31)).toBe("2026-12-01");
  });
});

describe("expense rows open their detail without another read", () => {
  const row: TransactionRow = {
    id: "tx-coffee",
    date: "2026-12-07",
    amount: "12.5",
    description: "Coffee",
    inserted_at: "2026-12-07T08:00:00Z",
    account_id: WALLET.id,
    user_id: ME,
    is_private: true,
    receipt_url: "r/1.jpg",
    category: { name: "Food", color: "#f00" },
    subcategory: [{ name: "Coffee" }],
  };

  it("carries what the transaction detail shows and edits", () => {
    const [event] = buildWalletEvents({ account: WALLET, viewerId: ME, filter: "expenses", transactions: [row] });
    expect(event.amount).toBe(-12.5);
    expect(event.transaction).toEqual({
      id: "tx-coffee",
      date: "2026-12-07",
      amount: 12.5,
      description: "Coffee",
      account_id: WALLET.id,
      inserted_at: "2026-12-07T08:00:00Z",
      category: "Food",
      category_color: "#f00",
      subcategory: "Coffee",
      user_id: ME,
      is_owner: true,
      is_private: true,
      receipt_url: "r/1.jpg",
      trip_id: null,
      split_requested: false,
      split_completed_at: null,
      collaborator_id: null,
    });
  });

  it("a partner viewing a public Wallet opens it read-only", () => {
    const [event] = buildWalletEvents({ account: WALLET, viewerId: PARTNER, filter: "all", transactions: [{ ...row, is_private: false }] });
    expect(event.transaction?.is_owner).toBe(false);
  });
});
