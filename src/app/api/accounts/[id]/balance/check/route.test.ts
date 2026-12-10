// BUD-97 route: the cash-count table against the real handlers, over an
// in-memory account_balances / transactions / account_balance_history.
//
//   $100 posted, $12 paid draft, $8 future payment
//   Matches $88            → posted 100, checkpoint moves, zero delta
//   count $86              → posted 98 (−2 once, even if Save is repeated)
//   post the $12 draft     → posted 86 (draft_confirmed, outside this route)
//   Undo the correction    → posted 88; the Matches checkpoint is back
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "./route";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  failHistoryInsert: false,
  canWrite: true,
  clock: 0,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-me" } } }) },
  })),
}));
vi.mock("@/lib/accountAccess", () => ({
  getAccessibleAccount: vi.fn(async (_s: unknown, _u: string, id: string) =>
    db.canWrite
      ? { id, user_id: "user-me", name: "Wallet", type: "expense", currency: "USD", isOwner: true, canRead: true, canWrite: true }
      : null,
  ),
}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ from: (table: string) => query(table) }),
}));

const same = (a: unknown, b: unknown) => {
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "string" && typeof b === "string" && /T\d\d:/.test(a) && /T\d\d:/.test(b)) {
    return new Date(a).getTime() === new Date(b).getTime();
  }
  return String(a) === String(b);
};

function query(table: string) {
  const rows = (db.tables[table] ??= []);
  const preds: Array<(r: Row) => boolean> = [];
  let op: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row = {};
  let castBalance = false;
  const run = () => {
    if (op === "insert") {
      if (table === "account_balance_history" && db.failHistoryInsert) {
        return { data: null, error: { code: "XX000", message: "boom" } };
      }
      const key = table === "account_balances" ? "account_id" : "id";
      if (rows.some((r) => r[key] === payload[key])) {
        return { data: null, error: { code: "23505", message: "duplicate" } };
      }
      const row = { ...payload };
      if (table === "account_balances") row.balance = String(row.balance);
      if (!row.created_at) row.created_at = `2026-12-07T00:00:0${db.clock++}.000Z`;
      rows.push(row);
      return { data: [row], error: null };
    }
    const hits = rows.filter((r) => preds.every((p) => p(r)));
    if (op === "update") {
      hits.forEach((r) => {
        Object.assign(r, payload);
        if (table === "account_balances" && "balance" in payload) r.balance = String(payload.balance);
      });
    }
    if (op === "delete") hits.forEach((r) => rows.splice(rows.indexOf(r), 1));
    const data = hits.map((r) => ({ ...r, ...(castBalance ? { balance: String(r.balance) } : {}) }));
    return { data, error: null };
  };
  const q = {
    select(cols?: string) {
      if (cols?.includes("::text")) castBalance = true;
      return q;
    },
    insert(p: Row) {
      op = "insert";
      payload = p;
      return q;
    },
    update(p: Row) {
      op = "update";
      payload = p;
      return q;
    },
    delete() {
      op = "delete";
      return q;
    },
    eq(c: string, v: unknown) {
      preds.push((r) => same(r[c], v));
      return q;
    },
    is(c: string, v: unknown) {
      preds.push((r) => (r[c] ?? null) === v);
      return q;
    },
    async maybeSingle() {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    },
    then(resolve: (v: unknown) => void) {
      resolve(run());
    },
  };
  return q;
}

const WALLET = "wallet-id";
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

const post = (body: Row) =>
  POST(new NextRequest(`http://localhost/api/accounts/${WALLET}/balance/check`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: WALLET }),
  });
const undo = (body: Row) =>
  DELETE(new NextRequest(`http://localhost/api/accounts/${WALLET}/balance/check`, { method: "DELETE", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: WALLET }),
  });

const posted = () => Number(db.tables.account_balances.find((r) => r.account_id === WALLET)?.balance);
const setAt = () => db.tables.account_balances.find((r) => r.account_id === WALLET)?.balance_set_at as string;
const checks = () => db.tables.account_balance_history.filter((r) => r.account_id === WALLET);

function seed(balance: number | null) {
  db.tables = {
    account_balances:
      balance === null ? [] : [{ account_id: WALLET, user_id: "user-me", balance: String(balance), balance_set_at: "2026-11-01T09:00:00.000Z" }],
    transactions: [
      { id: "coffee", account_id: WALLET, amount: 12, is_draft: true, deleted_at: null, scheduled_date: null, is_debt_return: false, date: "2026-12-07", description: "Coffee" },
      { id: "netflix", account_id: WALLET, amount: 8, is_draft: true, deleted_at: null, scheduled_date: "2026-12-20", is_debt_return: false, date: "2026-12-20", description: "Netflix" },
    ],
    account_balance_history: [],
    error_logs: [],
  };
}

const base = { local_date: "2026-12-07" };

beforeEach(() => {
  db.failHistoryInsert = false;
  db.canWrite = true;
  seed(100);
});

describe("POST /api/accounts/[id]/balance/check — the cash-count table", () => {
  it("runs the whole table and Undo restores only the correction", async () => {
    // Matches $88
    const matchId = id();
    const match = await post({ ...base, check_id: matchId, mode: "match", seen_posted: 100, seen_expected: 88 });
    expect(match.status).toBe(200);
    expect(await match.json()).toMatchObject({ delta: 0, posted_balance: 100, counted: 88 });
    expect(posted()).toBe(100);
    const matchStamp = setAt();
    expect(matchStamp).not.toBe("2026-11-01T09:00:00.000Z");

    // Count $86 → −2 once
    const fixId = id();
    const fix = await post({ ...base, check_id: fixId, mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88, note: "coins" });
    const fixBody = await fix.json();
    expect(fixBody).toMatchObject({ delta: -2, posted_balance: 98, counted: 86 });
    expect(posted()).toBe(98);

    // Repeated Save (lost response): replay, no second −2
    const again = await post({ ...base, check_id: fixId, mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88 });
    expect(await again.json()).toMatchObject({ replay: true, delta: -2 });
    expect(posted()).toBe(98);
    expect(checks()).toHaveLength(2);

    // Post the $12 draft (what PATCH /api/drafts/[id] does)
    db.tables.transactions[0].is_draft = false;
    db.tables.account_balances[0].balance = "86";

    // Undo just the correction
    const undone = await undo({ check_id: fixId, previous_balance_set_at: fixBody.previous_balance_set_at });
    expect(undone.status).toBe(200);
    expect(posted()).toBe(88);
    expect(new Date(setAt()).getTime()).toBe(new Date(matchStamp).getTime());
    expect(checks().map((r) => r.id)).toEqual([matchId]);

    // Undo again is a no-op
    const twice = await undo({ check_id: fixId, previous_balance_set_at: fixBody.previous_balance_set_at });
    expect(await twice.json()).toMatchObject({ undone: true, replay: true });
    expect(posted()).toBe(88);
  });

  it("an intervening spend is never overwritten: stale figures get the new ones back", async () => {
    db.tables.account_balances[0].balance = "90"; // a $10 spend landed after the card was read
    const res = await post({ ...base, check_id: id(), mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "changed", posted_balance: 90, expected_cash: 78 });
    expect(posted()).toBe(90);
    expect(checks()).toHaveLength(0);
  });

  it("a new paid draft also counts as a change", async () => {
    db.tables.transactions.push({ id: "bread", account_id: WALLET, amount: 3, is_draft: true, deleted_at: null, scheduled_date: null, is_debt_return: false });
    const res = await post({ ...base, check_id: id(), mode: "match", seen_posted: 100, seen_expected: 88 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ expected_cash: 85 });
  });

  it("Undo keeps a later spend counted", async () => {
    const fixId = id();
    const fix = await (await post({ ...base, check_id: fixId, mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88 })).json();
    db.tables.account_balances[0].balance = "88"; // $10 spend after the correction
    await undo({ check_id: fixId, previous_balance_set_at: fix.previous_balance_set_at });
    expect(posted()).toBe(90);
  });

  it("Undo refuses once a later check owns the checkpoint", async () => {
    const fixId = id();
    const fix = await (await post({ ...base, check_id: fixId, mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88 })).json();
    await post({ ...base, check_id: id(), mode: "match", seen_posted: 98, seen_expected: 86 });
    const res = await undo({ check_id: fixId, previous_balance_set_at: fix.previous_balance_set_at });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "superseded" });
    expect(posted()).toBe(98);
  });

  it("a failed audit write puts the balance and checkpoint back", async () => {
    db.failHistoryInsert = true;
    const res = await post({ ...base, check_id: id(), mode: "correct", counted: 86, seen_posted: 100, seen_expected: 88 });
    expect(res.status).toBe(500);
    expect(posted()).toBe(100);
    expect(setAt()).toBe("2026-11-01T09:00:00.000Z");
  });

  it("genuine zero versus never initialized", async () => {
    // Never initialized: no balance row. Counting $50 with a $12 paid draft
    // opens the Wallet at 62 posted, 50 expected.
    seed(null);
    const open = await post({ ...base, check_id: id(), mode: "correct", counted: 50, seen_posted: 0, seen_expected: -12 });
    expect(await open.json()).toMatchObject({ delta: 62, posted_balance: 62 });
    expect(checks()[0].change_type).toBe("initial_set");

    // Genuine zero: an existing row at 0 is a normal check, not an opening.
    seed(0);
    db.tables.transactions = [];
    const zero = await post({ ...base, check_id: id(), mode: "match", seen_posted: 0, seen_expected: 0 });
    expect(zero.status).toBe(200);
    expect(checks()[0].change_type).toBe("manual_set");
    expect(posted()).toBe(0);
  });

  it("refuses an account the caller cannot write and a correction without an amount", async () => {
    const bad = await post({ ...base, check_id: id(), mode: "correct", seen_posted: 100, seen_expected: 88 });
    expect(bad.status).toBe(400);
    db.canWrite = false;
    const denied = await post({ ...base, check_id: id(), mode: "match", seen_posted: 100, seen_expected: 88 });
    expect(denied.status).toBe(404);
    expect(posted()).toBe(100);
  });
});
