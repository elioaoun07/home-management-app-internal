import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const viewer = "00000000-0000-4000-8000-000000000001";
const wallet = "00000000-0000-4000-8000-000000000002";
const reachable = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accountAccess", () => ({ getAccessibleAccount: reachable }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: { id: viewer } } }) }, from }),
}));

const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), then: (resolve: (result: unknown) => void) => resolve({ data: [], error: null }),
};
const read = (params = "") => GET(new Request(`http://local.test/api/drafts${params}`));

describe("Wallet drafts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reachable.mockResolvedValue({ canRead: true });
    from.mockReturnValue(query);
  });
  it("requires an accessible account and returns only the viewer's unscheduled drafts in it", async () => {
    const response = await read(`?accountId=${wallet}&viewer=${viewer}`);
    expect(response.status).toBe(200);
    expect(reachable).toHaveBeenCalledWith(expect.anything(), viewer, wallet);
    expect(query.eq.mock.calls).toEqual([["user_id", viewer], ["is_draft", true], ["account_id", wallet]]);
    expect(query.is.mock.calls).toEqual([["deleted_at", null], ["scheduled_date", null]]);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
  it("preserves the all-drafts list, including scheduled drafts, for existing callers", async () => {
    expect((await read()).status).toBe(200);
    expect(reachable).not.toHaveBeenCalled();
    expect(query.eq.mock.calls).toEqual([["user_id", viewer], ["is_draft", true]]);
    expect(query.is.mock.calls).toEqual([["deleted_at", null]]);
  });
  it("denies inaccessible accounts and stale viewer identities before listing drafts", async () => {
    reachable.mockResolvedValue(null);
    expect((await read(`?accountId=${wallet}`)).status).toBe(404);
    expect((await read(`?accountId=${wallet}&viewer=${wallet}`)).status).toBe(403);
    expect((await read("?accountId=invalid")).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
});
