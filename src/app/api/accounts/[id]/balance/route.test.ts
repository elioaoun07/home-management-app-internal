// BUD-97: the balance read returns explicit Wallet cash next to the legacy
// `balance` field, whose meaning existing readers (recurring page, expense
// form) depend on. $100 posted, a $12 paid draft and an $8 future payment:
// legacy balance 80, expected cash 88. Reads never write.
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAccessibleAccount } from "@/lib/accountAccess";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const writes = vi.hoisted(() => ({ count: 0 }));
const rpc = vi.hoisted(() => vi.fn());
const tableRead = vi.hoisted(() => vi.fn<(_table: string) => Promise<void>>());
const matchFetch = vi.fn<typeof fetch>();
const matchClient = createClient("http://wallet.test", "fixture-key", {
  global: { fetch: (...args) => matchFetch(...args) },
  auth: { persistSession: false, autoRefreshToken: false },
});
const baseState = {
  posted_balance: 100, expected_cash: 88, initialized: true, paid_draft_total: 12,
  wallet_revision: "1", last_count: null, open_differences: [],
};
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { ...baseState, active_observation: null }, error: null });
  tableRead.mockReset().mockResolvedValue(undefined);
  matchFetch.mockReset().mockImplementation(async () =>
    Response.json([{ revision: { version: 1 }, matches: [], legacy: [] }]));
});

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: vi.fn(async () => ({
    rpc,
    auth: { getUser: async () => ({ data: { user: { id: "user-me" } } }) },
  })),
}));
vi.mock("@/lib/accountAccess", () => ({
  getAccessibleAccount: vi.fn(async (_s: unknown, _u: string, id: string) => ({
    id,
    user_id: "user-me",
    type: "expense",
    isOwner: true,
    canRead: true,
    canWrite: true,
  })),
}));

const tables: Record<string, unknown[]> = {
  account_balances: [{ balance: 100, balance_set_at: "2026-12-01T09:00:00Z", updated_at: "u", created_at: "c" }],
  transactions: [
    { id: "coffee", amount: 12, date: "2026-12-07", description: "Coffee", scheduled_date: null, is_debt_return: false },
    { id: "netflix", amount: 8, date: "2026-12-20", description: "Netflix", scheduled_date: "2026-12-20", is_debt_return: false },
  ],
  debts: [],
};

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "accounts") return matchClient.from(table);
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        insert: () => {
          writes.count++;
          return q;
        },
        update: () => {
          writes.count++;
          return q;
        },
        maybeSingle: async () => {
          await tableRead(table);
          return { data: tables[table][0] ?? null, error: null };
        },
        then: (resolve: (v: unknown) => void) => tableRead(table).then(() => resolve({ data: tables[table], error: null })),
      };
      return q;
    },
  }),
}));

describe("GET /api/accounts/[id]/balance", () => {
  it("keeps the legacy balance and adds posted / expected cash", async () => {
    const res = await GET(new NextRequest("http://localhost/api/accounts/w/balance"), {
      params: Promise.resolve({ id: "w" }),
    });
    const body = await res.json();
    expect(body).toMatchObject({
      balance: 80,
      pending_drafts: 12,
      draft_count: 1,
      future_payment_total: 8,
      future_payment_count: 1,
      initialized: true,
      last_matched_at: null,
      cash_counts_available: true,
      posted_balance: 100,
      expected_cash: 88,
      paid_draft_total: 12,
      paid_draft_count: 1,
      review_draft_count: 0,
    });
    expect(body.drafts).toEqual([
      { id: "coffee", amount: 12, date: "2026-12-07", description: "Coffee", status: "paid" },
    ]);
    expect(writes.count).toBe(0);
  });

  const read = () => GET(new NextRequest("http://localhost/api/accounts/w/balance"), {
    params: Promise.resolve({ id: "w" }),
  });

  it("starts all account reads and the necessary rollout fallback while unrelated table reads are pending", async () => {
    const gate = Promise.withResolvers<void>();
    tableRead.mockReturnValue(gate.promise);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValueOnce({ data: baseState, error: null });
    const response = read();
    try {
      await vi.waitFor(() => {
        expect(tableRead.mock.calls.flat().sort()).toEqual(["account_balances", "debts", "transactions"]);
        expect(rpc.mock.calls.map(([name]) => name)).toEqual(["wallet_observation_state", "wallet_count_state"]);
      });
    } finally {
      gate.resolve();
    }
    expect((await response).status).toBe(200);
  });

  it("starts no money or match reads when the selected account is inaccessible", async () => {
    vi.mocked(getAccessibleAccount).mockResolvedValueOnce(null);
    expect((await read()).status).toBe(404);
    expect(tableRead).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(matchFetch).not.toHaveBeenCalled();
  });

  it("uses the time Matches was recorded, even when the physical count was earlier", async () => {
    const recorded = "2026-12-10T18:00:00Z";
    rpc.mockResolvedValueOnce({ data: { ...baseState, uses_observations: true,
      last_count: { kind: "match", counted_at: "2026-12-06T12:00:00Z", recorded_at: recorded },
    }, error: null });
    expect(await (await read()).json()).toHaveProperty("last_matched_at", recorded);
    expect(matchFetch).not.toHaveBeenCalled();
  });

  it("keeps the earlier surviving match after a new count or Undo, also for a permitted partner", async () => {
    const recorded = "2026-12-06T12:00:00Z";
    vi.mocked(getAccessibleAccount).mockResolvedValueOnce({
      id: "w", name: "Wallet", user_id: "partner", type: "expense", isOwner: false, canRead: true, canWrite: true,
    });
    rpc.mockResolvedValueOnce({ data: { ...baseState, uses_observations: true,
      last_count: { kind: "observation", recorded_at: "2026-12-10T12:00:00Z" },
    }, error: null });
    matchFetch.mockResolvedValueOnce(Response.json([{ revision: { version: 1 },
      matches: [{ recorded_at: recorded }], legacy: [{ at: "2026-12-01T12:00:00Z" }],
    }]));
    expect(await (await read()).json()).toMatchObject({ is_owner: false, last_matched_at: recorded });
    expect(matchFetch).toHaveBeenCalledTimes(1);
    const { searchParams } = new URL(String(matchFetch.mock.calls[0][0]));
    expect(Object.fromEntries(searchParams)).toMatchObject({
      id: "eq.w", "matches.kind": "eq.match", "matches.undone_at": "is.null",
      "matches.order": "recorded_at.desc", "matches.limit": "1",
      "legacy.request->>mode": "eq.match", "legacy.undone_at": "is.null",
      "legacy.order": "at.desc", "legacy.limit": "1",
    });
  });

  it("retains explicit legacy matches after a correction, including when the newest correction equals expected cash", async () => {
    const at = "2026-12-05T13:00:00Z";
    rpc.mockResolvedValueOnce({ data: { ...baseState,
      last_count: { kind: "legacy", counted: 88, expected: 88, recorded_at: "2026-12-09T13:00:00Z" },
    }, error: null });
    matchFetch.mockResolvedValueOnce(Response.json([{ revision: { version: 1 }, legacy: [{ at }] }]));
    expect(await (await read()).json()).toHaveProperty("last_matched_at", at);
    expect(new URL(String(matchFetch.mock.calls[0][0])).searchParams.get("select")).not.toContain("wallet_observations");
  });

  it("keeps cash readable and omits an unverified date when another phone changes the revision", async () => {
    rpc.mockResolvedValueOnce({ data: { ...baseState, uses_observations: true, last_count: { kind: "observation" } }, error: null });
    matchFetch.mockResolvedValueOnce(Response.json([{ revision: { version: 2 }, matches: [], legacy: [] }]));
    const res = await read();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("expected_cash", 88);
    expect(body).not.toHaveProperty("last_matched_at");
  });

  it("distinguishes no surviving Matches from an unavailable receipt read", async () => {
    rpc.mockResolvedValue({ data: { ...baseState, uses_observations: true,
      last_count: { kind: "observation", counted: 88, expected: 88 },
    }, error: null });
    expect(await (await read()).json()).toHaveProperty("last_matched_at", null);
    matchFetch.mockResolvedValueOnce(Response.json({ message: "unavailable" }, { status: 403 }));
    const res = await read();
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("last_matched_at");
  });

  it("keeps authorized cash readable during an observations rollout and enables counts on the next successful read", async () => {
    const last = { id: "old-count", at: "2026-12-01T09:00:00Z", counted: 92 };
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValueOnce({ data: { ...baseState, last_count: last }, error: null });
    const limited = await read();
    expect(limited.status).toBe(200);
    const fallback = await limited.json();
    expect(fallback).toMatchObject({
      expected_cash: 88, posted_balance: 100, balance: 80, cash_counts_available: false,
      wallet_revision: null, last_count: last, active_observation: null,
    });
    expect(fallback).not.toHaveProperty("last_matched_at");
    expect(rpc.mock.calls).toEqual([
      ["wallet_observation_state", { p_account_id: "w" }],
      ["wallet_count_state", { p_account_id: "w" }],
    ]);
    expect(await (await read()).json()).toMatchObject({ wallet_revision: "1", cash_counts_available: true });
    expect(writes.count).toBe(0);
  });

  it.each([["42501", 403], ["PT404", 404], ["XX000", 503], ["42883", 503]])(
    "never falls back or returns money for an observation error %s", async (code, expectedStatus) => {
      rpc.mockResolvedValueOnce({ data: null, error: { code, message: "internal lookup failed" } });
      const res = await read();
      expect(res.status).toBe(expectedStatus);
      expect(await res.json()).not.toHaveProperty("expected_cash");
      expect(matchFetch).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledTimes(1);
    },
  );

  it("propagates a failed fallback without inventing a zero balance", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValueOnce({ data: null, error: { code: "PT404" } });
    const res = await read();
    expect(res.status).toBe(404);
    expect(await res.json()).not.toHaveProperty("expected_cash");
  });
});
