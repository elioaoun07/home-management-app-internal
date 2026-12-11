import { beforeEach, expect, it, vi } from "vitest";
import { createSyncEngine } from "./offlineSyncEngine";
import { safeFetch } from "./safeFetch";
import type { OfflineOperation } from "./offlineQueue";

const fixture = vi.hoisted(() => ({ actor: "a", ops: [] as OfflineOperation[] }));
vi.mock("./safeFetch", () => ({ safeFetch: vi.fn() }));
vi.mock("./connectivityManager", () => ({ isReallyOnline: () => true, markOffline: vi.fn() }));
vi.mock("./supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: fixture.actor } } } }) } }),
}));
vi.mock("./offlineQueue", () => ({
  getAllPending: async () => fixture.ops.slice(),
  getQueueCount: async () => fixture.ops.length,
  removeStaleOperations: async () => {},
  cancelCreateDeletePair: async () => {},
  removeFromQueue: async (id: string) => { fixture.ops = fixture.ops.filter(row => row.id !== id); },
  updateQueuedOperation: async (id: string, changes: Partial<OfflineOperation>) => {
    Object.assign(fixture.ops.find(row => row.id === id)!, changes);
    return true;
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  fixture.actor = "a";
  fixture.ops = ["PATCH", "DELETE"].map((method, index) => ({
    id: String(index), feature: "transfer", endpoint: "/api/transfers/handoff",
    operation: method === "PATCH" ? "update" : "delete",
    method: method === "PATCH" ? "PATCH" : "DELETE",
    body: { actor_id: "a", operation_id: index === 0 ? "edit" : "delete", ...(index === 0 ? { amount: 40 } : {}) },
    retryCount: 0, maxRetries: 3, createdAt: Date.now(),
  }));
});

it("replays edits and deletes only for the original Wallet, including the DELETE operation body", async () => {
  const invalidateQueries = vi.fn();
  const engine = createSyncEngine({ invalidateQueries });
  fixture.actor = "b";
  expect((await engine.processQueue()).processed).toBe(0);
  expect(safeFetch).not.toHaveBeenCalled();
  const commands = fixture.ops.map(row => ({ method: row.method, body: JSON.stringify(row.body) }));
  fixture.actor = "a";
  vi.mocked(safeFetch).mockImplementation(async () => Response.json({ success: true }));
  expect((await engine.processQueue()).succeeded).toBe(2);
  expect(safeFetch).toHaveBeenNthCalledWith(1, "/api/transfers/handoff", expect.objectContaining(commands[0]));
  expect(safeFetch).toHaveBeenNthCalledWith(2, "/api/transfers/handoff", expect.objectContaining(commands[1]));
  expect(fixture.ops).toHaveLength(0);
  expect(invalidateQueries).toHaveBeenCalledWith(expect.arrayContaining([["balance-history"], ["transfers"]]));
});

it("preserves a rejected edit for review", async () => {
  fixture.ops = fixture.ops.slice(0, 1);
  vi.mocked(safeFetch).mockResolvedValue(Response.json({ error: "Changed" }, { status: 409 }));
  const engine = createSyncEngine({ invalidateQueries: vi.fn() });
  expect((await engine.processQueue()).failed).toBe(1);
  expect(fixture.ops[0]).toMatchObject({ reviewRequired: true, body: { operation_id: "edit", amount: 40 } });
  expect((await engine.processQueue()).processed).toBe(0);
  expect(safeFetch).toHaveBeenCalledTimes(1);
});
