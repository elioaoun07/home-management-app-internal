// BUD-97: the balance read returns explicit Wallet cash next to the legacy
// `balance` field, whose meaning existing readers (recurring page, expense
// form) depend on. $100 posted, a $12 paid draft and an $8 future payment:
// legacy balance 80, expected cash 88. Reads never write.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const writes = vi.hoisted(() => ({ count: 0 }));

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: vi.fn(async () => ({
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
        maybeSingle: async () => ({ data: tables[table][0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: tables[table], error: null }),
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
});
