import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/hub/wallet/route";

const db = vi.hoisted(() => ({
  privateThread: false,
  usesObservations: false,
  actor: "11111111-1111-4111-8111-111111111111",
  command: vi.fn(async () => ({ data: { receipts: [] }, error: null })),
  replay: vi.fn(async () => ({ data: { receipts: [{ status: "posted" }] }, error: null })),
}));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => ({ rpc: db.command }) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: db.actor } } }) },
    rpc: (name: string) => name === "wallet_observation_state"
      ? Promise.resolve({ data: { uses_observations: db.usesObservations }, error: null }) : db.replay(),
    from: (table: string) => {
      const builder = {
        eq: () => builder,
        maybeSingle: async () => ({ data: { is_private: db.privateThread } }),
        then(resolve: (data: unknown) => void) {
          resolve({data: table === "user_categories" ? [] : null, error: null});
        },
      };
      return {select: () => builder};
    },
  }),
}));

function send(action: string, actor = db.actor, replay = false, entry: Record<string, unknown> = {}) {
  return POST(new NextRequest("http://local.test/api/hub/wallet", {
    method: "POST",
    headers: replay ? { "X-Wallet-Replay": "1" } : {},
    body: JSON.stringify({
      actor_id: actor, operation_id: crypto.randomUUID(), thread_id: crypto.randomUUID(),
      message_id: crypto.randomUUID(), version: 1, action, entry,
    }),
  }));
}
beforeEach(() => {
  db.command.mockClear();
  db.replay.mockClear();
  db.privateThread = false;
  db.usesObservations = false;
  vi.stubEnv("WALLET_CHAT_POSTING", "");
  vi.stubEnv("WALLET_SHARED_PAYER_POSTING", "");
});
afterEach(() => vi.unstubAllEnvs());

it("a pre-count private purchase passes the old checkpoint only after the Wallet has adopted observations", async () => {
  vi.stubEnv("WALLET_CHAT_POSTING", "true");
  const entry = {account_id: crypto.randomUUID(), description: "Coffee $4 yesterday", currency:"USD", amount:4,
    date:"2025-12-06", source_day:"2025-12-07", time_zone:"UTC", seen_check:"2025-12-07T08:00:00Z"};
  expect((await send("send_draft", db.actor, false, entry)).status).toBe(409);
  expect(db.command).not.toHaveBeenCalled();
  db.usesObservations = true;
  expect((await send("send_draft", db.actor, false, entry)).status).toBe(200);
  expect(db.command).toHaveBeenCalledOnce();
});

it("recovers an already-committed receipt while posting is paused", async () => {
  const response = await send("send_post", db.actor, true);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ receipts: [{ status: "posted" }] });
  expect(db.command).not.toHaveBeenCalled();
  expect(db.replay).toHaveBeenCalledOnce();
});

it("retains manual conversion and Undo with both rollout switches off", async () => {
  for (const action of ["convert_post", "convert_draft", "undo"]) expect((await send(action)).status).toBe(200);
  for (const action of ["send_post", "assign", "post", "link", "dismiss"]) expect((await send(action)).status).toBe(503);
  expect(db.command).toHaveBeenCalledTimes(3);
});

it("enabling private capture allows private draft completion and keeps all shared payer actions closed", async () => {
  vi.stubEnv("WALLET_CHAT_POSTING", "true");
  for (const action of ["assign", "post", "link", "dismiss"]) expect((await send(action)).status).toBe(503);
  db.privateThread = true;
  expect((await send("post")).status).toBe(200);
  expect(db.command).toHaveBeenCalledTimes(1);
});

it("requires both gates and the signed-in actor before dispatching a shared payer command", async () => {
  vi.stubEnv("WALLET_SHARED_PAYER_POSTING", "true");
  expect((await send("post")).status).toBe(503);
  vi.stubEnv("WALLET_CHAT_POSTING", "true");
  expect((await send("post", crypto.randomUUID())).status).toBe(403);
  expect((await send("post")).status).toBe(200);
  expect(db.command).toHaveBeenCalledTimes(1);
});
