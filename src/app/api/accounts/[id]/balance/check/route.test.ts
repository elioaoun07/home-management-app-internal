import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "./route";
import { DELETE as unlink, GET as details, POST as explain } from "./[checkId]/explain/route";

const { rpc, getUser } = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc, auth: { getUser } }) }));

const accountId = "00000000-0000-4000-8000-000000000001";
const checkId = "00000000-0000-4000-8000-000000000002";
const operationId = "00000000-0000-4000-8000-000000000003";
const ctx = { params: Promise.resolve({ id: accountId }) };
const detailCtx = { params: Promise.resolve({ id: accountId, checkId }) };
const request = (body: unknown) => new Request("http://localhost/test", { method: "POST", body: JSON.stringify(body) });
const match = { check_id: checkId, mode: "match", seen_expected: 88, seen_posted: 100, seen_revision: "4", local_date: "2026-12-07" };

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  getUser.mockReset().mockResolvedValue({ data: { user: { id: accountId } } });
});

describe("Wallet cash commands", () => {
  it("requires an authenticated user and validates the count before invoking SQL", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await POST(request(match), ctx)).status).toBe(401);
    expect((await POST(request({ ...match, mode: "correct" }), ctx)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("submits the exact viewed Wallet revision to the atomic command", async () => {
    expect((await POST(request(match), ctx)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("wallet_save_observation", { p_account_id: accountId, p_request: match, p_undo: false });
  });
  it("returns refreshed figures on stale count and never falls back to legacy writes", async () => {
    rpc.mockResolvedValueOnce({ data: { code: "changed", expected_cash: 82 }, error: null });
    const stale = await POST(request(match), ctx);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "changed", expected_cash: 82 });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not in schema" } });
    expect((await POST(request(match), ctx)).status).toBe(503);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("derives Undo entirely from the saved receipt and discards legacy client timestamps", async () => {
    await DELETE(request({ check_id: checkId, previous_balance_set_at: "2020-01-01T03:00:00Z" }), ctx);
    expect(rpc).toHaveBeenCalledWith("wallet_save_observation", { p_account_id: accountId, p_request: { check_id: checkId }, p_undo: true });
  });
  it("returns the authorized explanation projection and makes user-specific responses uncacheable", async () => {
    const res = await details(new Request("http://localhost/test"), detailCtx);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(rpc).toHaveBeenCalledWith("wallet_observation_state", { p_account_id: accountId, p_check_id: checkId });
  });
  it("requires explicit interval confirmation before recording a new purchase", async () => {
    const body = { operation_id: operationId, kind: "new_expense", date: "2026-12-07", amount: 6, description: "Taxi" };
    expect((await explain(request(body), detailCtx)).status).toBe(400);
    rpc.mockResolvedValueOnce({ data: { count: { kind: "legacy", closed: false } } });
    expect((await explain(request({ ...body, before_count: true }), detailCtx)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("wallet_explain_count", {
      p_account_id: accountId, p_check_id: checkId, p_undo: false, p_request: { ...body, before_count: true },
    });
  });
  it("treats a claimed receipt as a conflict and an unauthorized read as unavailable", async () => {
    const link = { operation_id: operationId, kind: "existing_expense", source_id: accountId, before_count: true };
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PT409", message: "Already linked" } });
    expect((await explain(request(link), detailCtx)).status).toBe(409);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PT404", message: "Unavailable" } });
    expect((await details(new Request("http://localhost/test"), detailCtx)).status).toBe(404);
  });
  it("undoes only the referenced explanation", async () => {
    rpc.mockResolvedValueOnce({ data: { count: { kind: "legacy" } } });
    await unlink(request({ operation_id: operationId }), detailCtx);
    expect(rpc).toHaveBeenCalledWith("wallet_explain_count", {
      p_account_id: accountId, p_check_id: checkId, p_undo: true, p_request: { operation_id: operationId },
    });
  });
  it("keeps a legacy client count on the observation command and binds Matches to the visible receipt", async () => {
    const observed = { ...match, mode: "correct", counted: 100, seen_expected: 150, seen_posted: 150 };
    await POST(request(observed), ctx);
    expect(rpc).toHaveBeenLastCalledWith("wallet_save_observation", { p_account_id: accountId, p_undo: false, p_request: observed });
    const close = { ...match, observation_id: operationId };
    await POST(request(close), ctx);
    expect(rpc).toHaveBeenLastCalledWith("wallet_save_observation", { p_account_id: accountId, p_undo: false, p_request: close });
  });
  it.each([{kind:"observation"}, {kind:"match"}, {kind:"legacy",closed:true}])("rejects compensation for an ineligible receipt (%o)", async count => {
    rpc.mockResolvedValueOnce({ data: { count } });
    const entry = { operation_id: operationId, kind: "existing_expense", source_id: accountId, before_count: true };
    expect((await explain(request(entry), detailCtx)).status).toBe(409);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["wallet_observation_state"]);
  });
});
