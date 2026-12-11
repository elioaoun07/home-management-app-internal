// BUD-96 route: Wallet History filters by this account BEFORE any limit, so a
// Wallet transfer older than a household's first 100 transfers stays
// reachable; deleted transfers and the partner's private expenses never show.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  viewer: "user-me",
  statement: vi.fn(),
  accounts: {} as Record<string, Record<string, unknown> | null>,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: vi.fn(async () => ({
    rpc: db.statement,
    auth: { getUser: async () => ({ data: { user: { id: db.viewer } } }) },
  })),
}));
vi.mock("@/lib/accountAccess", () => ({
  getAccessibleAccount: vi.fn(async (_s: unknown, _u: string, id: string) => db.accounts[id] ?? null),
}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ from: (table: string) => query(table) }),
}));

/** Enough of PostgREST's filter/order/limit grammar over in-memory rows. */
function query(table: string) {
  const preds: Array<(r: Row) => boolean> = [];
  const orders: Array<[string, boolean]> = [];
  let cap = Infinity;
  const q = {
    select: () => q,
    eq(c: string, v: unknown) {
      preds.push((r) => r[c] === v);
      return q;
    },
    is(c: string, v: unknown) {
      preds.push((r) => (r[c] ?? null) === v);
      return q;
    },
    in(c: string, vs: unknown[]) {
      preds.push((r) => vs.includes(r[c]));
      return q;
    },
    not(c: string, op: string, list: string) {
      const vs = list.replace(/[()]/g, "").split(",");
      preds.push((r) => !vs.includes(String(r[c])));
      return q;
    },
    or(expr: string) {
      if (expr.startsWith("private_source_owner.is.null,")) {
        preds.push(r => r.private_source_owner == null || r.private_source_owner === db.viewer);
        return q;
      }
      const parts = expr.split(",").map((p) => p.split(".eq."));
      preds.push((r) => parts.some(([c, v]) => String(c === "wallet_private_source" ? r[c] ?? false : r[c]) === v));
      return q;
    },
    gte(c: string, v: string) {
      preds.push((r) => String(r[c]) >= v);
      return q;
    },
    lte(c: string, v: string) {
      preds.push((r) => String(r[c]) <= v);
      return q;
    },
    lt(c: string, v: string) {
      preds.push((r) => String(r[c]) < v);
      return q;
    },
    order(c: string, opts?: { ascending?: boolean }) {
      orders.push([c, opts?.ascending !== false]);
      return q;
    },
    limit(n: number) {
      cap = n;
      return q;
    },
    then(resolve: (v: unknown) => void) {
      let rows = (db.tables[table] ?? []).filter((r) => preds.every((p) => p(r)));
      rows = rows.sort((a, b) => {
        for (const [c, asc] of orders) {
          const cmp = String(a[c]).localeCompare(String(b[c]));
          if (cmp) return asc ? cmp : -cmp;
        }
        return 0;
      });
      resolve({ data: rows.slice(0, cap), error: null });
    },
  };
  return q;
}

const WALLET = "wallet-id";
const account = (id: string, user: string, isOwner: boolean) => ({
  id,
  user_id: user,
  name: id,
  type: "expense",
  currency: "USD",
  isOwner,
  canRead: true,
  canWrite: true,
});

const acct = (id: string, user = "user-me") => ({ id, name: id, type: "expense", user_id: user, is_public: false, currency: "USD" });

function transferRow(id: string, date: string, from: string, to: string, extra: Row = {}): Row {
  return {
    id,
    user_id: "user-me",
    from_account_id: from,
    to_account_id: to,
    amount: 25,
    to_amount: null,
    exchange_rate: null,
    description: "",
    date,
    transfer_type: "self",
    recipient_user_id: null,
    fee_amount: 0,
    returned_amount: 0,
    household_link_id: null,
    created_at: `${date}T10:00:00Z`,
    updated_at: `${date}T10:00:00Z`,
    deleted_at: null,
    from_account: acct(from),
    to_account: acct(to),
    ...extra,
  };
}

const get = (query: string, id = WALLET) =>
  GET(new NextRequest(`http://localhost/api/accounts/${id}/balance/events?${query}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  db.viewer = "user-me";
  db.accounts = { [WALLET]: account(WALLET, "user-me", true) };
  db.tables = { transactions: [], transfers: [], account_balance_history: [] };
});

describe("GET /api/accounts/[id]/balance/events", () => {
  it("reaches a Wallet transfer older than 150 newer household transfers", async () => {
    // 150 recent transfers between two other accounts…
    for (let i = 0; i < 150; i++) {
      db.tables.transfers.push(transferRow(`other-${i}`, "2026-12-01", "bank", "savings"));
    }
    // …and one old Wallet refill.
    db.tables.transfers.push(transferRow("old-refill", "2026-06-02", "savings", WALLET));

    const first = await (await get("filter=transfers&end=2026-12-07")).json();
    expect(first.events).toEqual([]);
    expect(first.next_end).toBe("2026-06-02");

    const older = await (await get(`filter=transfers&end=${first.next_end}`)).json();
    expect(older.events.map((e: { key: string }) => e.key)).toEqual(["tr:old-refill"]);
    expect(older.events[0]).toMatchObject({ direction: "in", amount: 25 });
  });

  it("leaves out a deleted transfer and honours direction", async () => {
    db.tables.transfers.push(
      transferRow("live-out", "2026-12-05", WALLET, "savings"),
      transferRow("live-in", "2026-12-04", "savings", WALLET),
      transferRow("deleted", "2026-12-03", WALLET, "savings", { deleted_at: "2026-12-03T11:00:00Z" }),
    );
    const both = await (await get("filter=transfers&end=2026-12-07")).json();
    expect(both.events.map((e: { key: string }) => e.key)).toEqual(["tr:live-out", "tr:live-in"]);
    const out = await (await get("filter=transfers&direction=out&end=2026-12-07")).json();
    expect(out.events.map((e: { key: string }) => e.key)).toEqual(["tr:live-out"]);
  });

  it("All mixes expenses, the transfer once and checks; audit mirrors stay out", async () => {
    db.tables.transactions.push(
      { id: "t1", account_id: WALLET, date: "2026-12-07", amount: 12, description: "Coffee", is_draft: false, is_private: false, is_debt_return: false, deleted_at: null, inserted_at: "2026-12-07T08:00:00Z", category: null },
      { id: "t-draft", account_id: WALLET, date: "2026-12-07", amount: 4, description: "Draft", is_draft: true, is_private: false, is_debt_return: false, deleted_at: null, inserted_at: "2026-12-07T08:30:00Z", category: null },
    );
    db.tables.transfers.push(transferRow("tr", "2026-12-07", WALLET, "savings"));
    db.tables.account_balance_history.push(
      { id: "h1", account_id: WALLET, change_type: "transaction", transaction_id: "t1", transfer_id: null, effective_date: "2026-12-07", created_at: "2026-12-07T08:00:01Z", change_amount: -12, previous_balance: 100, new_balance: 88 },
      { id: "h2", account_id: WALLET, change_type: "transfer_out", transaction_id: null, transfer_id: "tr", effective_date: "2026-12-07", created_at: "2026-12-07T10:00:01Z", change_amount: -25, previous_balance: 88, new_balance: 63 },
      { id: "h3", account_id: WALLET, change_type: "manual_set", transaction_id: null, transfer_id: null, effective_date: "2026-12-07", created_at: "2026-12-07T11:00:00Z", change_amount: 0, previous_balance: 63, new_balance: 63, is_reconciliation: true, expected_balance: 63, discrepancy_amount: 0 },
    );
    const body = await (await get("filter=all&end=2026-12-07")).json();
    expect(body.events.map((e: { key: string }) => e.key).sort()).toEqual(["h:h3", "tr:tr", "tx:t-draft", "tx:t1"]);
    const transfers = await (await get("filter=transfers&end=2026-12-07")).json();
    expect(transfers.events).toHaveLength(1);
  });

  it("a partner viewing a public Wallet does not see private expenses", async () => {
    db.viewer = "user-partner";
    db.accounts = { [WALLET]: account(WALLET, "user-me", false) };
    db.tables.transactions.push(
      { id: "pub", account_id: WALLET, date: "2026-12-07", amount: 5, description: "Bus", is_draft: false, is_private: false, is_debt_return: false, deleted_at: null, inserted_at: "a", category: null },
      { id: "priv", account_id: WALLET, date: "2026-12-07", amount: 9, description: "Gift", is_draft: false, is_private: true, is_debt_return: false, deleted_at: null, inserted_at: "b", category: null },
    );
    const body = await (await get("filter=expenses&end=2026-12-07")).json();
    expect(body.events.map((e: { key: string }) => e.key)).toEqual(["tx:pub"]);
  });

  it("refuses an account the caller cannot read", async () => {
    const res = await get("filter=all", "someone-else");
    expect(res.status).toBe(404);
  });

  it("rejects an unknown filter", async () => {
    const res = await get("filter=everything");
    expect(res.status).toBe(400);
  });
});


it("keeps the original check, zero-net categorization and a deleted receipt in the statement", async () => {
  const at = "2026-12-07T08:00:00Z";
  db.tables.account_balance_history.push({ id:"count", account_id:WALLET, user_id:"user-me", change_type:"manual_set",
    previous_balance:100,new_balance:94,change_amount:-6,is_reconciliation:true,expected_balance:88,
    discrepancy_amount:-6,created_at:at,effective_date:"2026-12-07",transfer_id:null });
  db.statement.mockResolvedValueOnce({data:[
    {seq:3,source_kind:"transaction",source_id:"gone",change_type:"transaction_deleted",delta:6},
    {seq:2,source_kind:"transaction",source_id:"old",change_type:"draft_confirmed",delta:0},
    {seq:1,source_kind:"audit",source_id:"count",opening:true,change_type:"manual_set",delta:-6},
  ].map(row=>({...row,effective_date:"2026-12-07",recorded_at:at})),error:null});
  const response = await get("filter=all&since=" + at);
  expect(response.status).toBe(200);
  const {events} = await response.json();
  expect(events.map((e:{amount:number})=>e.amount)).toEqual([6,0,0]);
  expect(events[2]).toMatchObject({checkId:"count",statementLabel:"Starting count",check:{counted:82}});
});

it("pages a busy statement by sequence even when all records have the same date", async () => {
  const at = "2026-12-07T08:00:00Z";
  db.statement.mockResolvedValueOnce({data:Array.from({length:101},(_,i)=>({
    seq:101-i,source_kind:"audit",source_id:null,opening:false,change_type:"correction",delta:1,
    effective_date:"2026-12-07",recorded_at:at,
  })),error:null});
  const page = await (await get("since="+at)).json();
  expect(page.events).toHaveLength(100);
  expect(page.next_end).toBe("2");
  db.statement.mockResolvedValueOnce({data:[],error:null});
  await get("since="+at+"&before=2");
  expect(db.statement).toHaveBeenLastCalledWith("wallet_read_statement",{p_account:WALLET,p_since:at,p_before:"2"});
});

it("anchors an observation statement on the expected cash and leaves the counted difference outside movement totals", async () => {
  const at = "2026-12-07T08:00:00Z";
  db.tables.account_balance_history.push({ id: "observation", account_id: WALLET, user_id: "user-me", change_type: "cash_observed",
    previous_balance: 150, new_balance: 150, change_amount: 0, is_reconciliation: true, expected_balance: 150,
    discrepancy_amount: -50, created_at: at, effective_date: "2026-12-07", transfer_id: null });
  db.statement.mockResolvedValueOnce({ data: [
    { seq: 2, source_kind: "transaction", source_id: "purchase", change_type: "transaction", delta: -40 },
    { seq: 1, source_kind: "audit", source_id: "observation", opening: true, change_type: "cash_observed", delta: 0 },
  ].map(row => ({ ...row, effective_date: "2026-12-07", recorded_at: at })), error: null });
  const { events } = await (await get("filter=all&since=" + at)).json();
  expect(events.map((e: { amount: number }) => e.amount)).toEqual([-40, 0]);
  expect(events[1]).toMatchObject({ checkId: "observation", statementLabel: "Starting expected cash", check: { expected: 150, counted: 100, is_match: false } });
});
