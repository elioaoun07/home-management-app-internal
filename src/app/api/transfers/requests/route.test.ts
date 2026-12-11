// BUD-98 route contract, exercised against the real database command in disposable PostgreSQL.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fixtureSchema } from "../../../../../tests/wallet/postgres-fixture.mjs";

const mock = vi.hoisted(() => ({
  actor: "",
  after: vi.fn(),
  push: vi.fn(async () => ({ sent: 1, failed: 0, deactivated: [], allFailed: false })),
  list: vi.fn(),
  rpcError: vi.fn(),
}));
let pg: PGlite;
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: mock.after,
}));
vi.mock("@/lib/pushSender", () => ({ sendPushToUser: mock.push }));
vi.mock("@/lib/accountAccess", () => ({ getActiveHouseholdPartnerId: async () => B }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: mock.actor } } }) },
    from: (table: string) => table === "transfer_requests" ? {
      select: () => ({ in: () => ({ or: () => ({ order: () => ({ limit: mock.list }) }) }) }),
    } : ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { full_name: "Ana" } }),
        }),
      }),
    }),
    rpc: async (name: string, p: Record<string, unknown>) => {
      try {
        if (name !== "wallet_transfer_request") throw new Error("Unexpected RPC");
        const error = mock.rpcError();
        if (error) return { data: null, error };
        await pg.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [
          mock.actor,
        ]);
        const result = await pg.query<{ out: unknown }>(
          "SELECT public.wallet_transfer_request($1,$2,$3) AS out",
          [p.p_request_id, p.p_action, JSON.stringify(p.p_body)],
        );
        return { data: result.rows[0].out, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  }),
}));

import { GET, POST } from "./route";
import { POST as ANSWER } from "./[id]/route";
import { visibleRequests, type TransferRequestRow } from "./requestWrite";

const A = "a1111111-1111-4111-8111-111111111111";
const B = "b2222222-2222-4222-8222-222222222222";
const WALLET_A = "a3333333-3333-4333-8333-333333333333";
const WALLET_B = "b4444444-4444-4444-8444-444444444444";
const BANK_B = "b5555555-5555-4555-8555-555555555555";
const REQUEST = "c6666666-6666-4666-8666-666666666666";
const OP = "d7777777-7777-4777-8777-777777777777";

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(fixtureSchema());
  for (const migration of ["atomic-wallet-transfers", "transfer-requests"]) {
    await pg.exec(
      readFileSync(`migrations/2026-12-10_${migration}.sql`, "utf8"),
    );
  }
  await pg.exec(`
    INSERT INTO auth.users VALUES ('${A}'),('${B}');
    INSERT INTO public.accounts(id,user_id,name,type,currency) VALUES
      ('${WALLET_A}','${A}','Wallet','expense','USD'),
      ('${WALLET_B}','${B}','Wallet','expense','USD'),
      ('${BANK_B}','${B}','Bank','income','USD');
    INSERT INTO public.household_links(code,owner_user_id,partner_user_id) VALUES('pair','${A}','${B}');
    INSERT INTO public.account_balances(account_id,user_id,balance) VALUES
      ('${WALLET_A}','${A}',20),('${WALLET_B}','${B}',100),('${BANK_B}','${B}',500);
  `);
}, 30_000);
afterAll(async () => {
  await pg?.close();
});

const ask = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/transfers/requests", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const answer = (id: string, body: unknown) =>
  ANSWER(
    new NextRequest(`http://localhost/api/transfers/requests/${id}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
const balance = async (account: string) =>
  Number(
    (
      await pg.query<{ balance: string }>(
        "SELECT balance FROM public.account_balances WHERE account_id=$1",
        [account],
      )
    ).rows[0].balance,
  );

const request = {
  id: REQUEST,
  actor_id: A,
  from_account_id: WALLET_B,
  to_account_id: WALLET_A,
  amount: 50,
  description: "Groceries",
};

describe("transfer requests", () => {
  it("distinguishes a missing requests table from an installed, empty inbox", async () => {
    mock.actor = A;
    mock.list.mockResolvedValueOnce({
      error: { code: "PGRST205", message: "Could not find the table 'public.transfer_requests' in the schema cache" },
    });
    const missing = await GET();
    expect(missing.status).toBe(503);
    expect(await missing.json()).toMatchObject({
      code: "transfer_requests_setup_required", migration: "2026-12-10_transfer-requests.sql",
    });

    mock.list.mockResolvedValueOnce({ data: [], error: null });
    const ready = await GET();
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual([]);
  });

  it("reports setup on a missing request command without sending a notification", async () => {
    mock.actor = A;
    mock.rpcError.mockReturnValueOnce({
      code: "PGRST202", message: "Could not find the function public.wallet_transfer_request in the schema cache",
    });
    const missing = await ask(request);
    expect(missing.status).toBe(503);
    expect(await missing.json()).toMatchObject({ code: "transfer_requests_setup_required" });
    expect(mock.after).not.toHaveBeenCalled();
  });

  it("asks without moving money, replays, and notifies the payer after answering", async () => {
    mock.actor = A;
    const res = await ask(request);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.request).toMatchObject({
      id: REQUEST,
      status: "pending",
      amount: 50,
      currency: "USD",
      payer_user_id: B,
      direction: "outgoing",
    });
    expect(json.transfer).toBeNull();
    expect(mock.after).toHaveBeenCalledTimes(1);
    const send = mock.after.mock.calls[0][0] as () => Promise<void>;
    await send();
    expect(mock.push).toHaveBeenCalledWith(
      expect.anything(),
      B,
      expect.stringContaining("Ana · 50.00 USD"),
    );
    const replay = await ask(request);
    expect((await replay.json()).request.id).toBe(REQUEST);
    expect(await balance(WALLET_A)).toBe(20);
    expect(await balance(WALLET_B)).toBe(100);
  });

  it("refuses a reused id, bad input and another person's command", async () => {
    mock.actor = A;
    expect((await ask({ ...request, amount: 60 })).status).toBe(409);
    expect((await ask({ ...request, amount: -1 })).status).toBe(400);
    expect((await ask({ ...request, actor_id: B })).status).toBe(403);
    expect(
      (await answer(REQUEST, { action: "approve", operation_id: OP })).status,
    ).toBe(403);
  });

  it("approves once from the account the payer picks, then Undo reverses it", async () => {
    mock.actor = B;
    const res = await answer(REQUEST, {
      action: "approve",
      actor_id: B,
      operation_id: OP,
      from_account_id: BANK_B,
      date: "2026-12-10",
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.request).toMatchObject({ status: "approved", direction: "incoming" });
    expect(json.transfer).toMatchObject({
      id: OP,
      from_account_id: BANK_B,
      to_account_id: WALLET_A,
      transfer_type: "household",
      amount: 50,
    });
    expect(await balance(BANK_B)).toBe(450);
    expect(await balance(WALLET_A)).toBe(70);
    expect(await balance(WALLET_B)).toBe(100);

    const again = await answer(REQUEST, {
      action: "approve",
      operation_id: "e8888888-8888-4888-8888-888888888888",
    });
    expect(again.status).toBe(409);
    expect(await balance(WALLET_A)).toBe(70);

    const undo = await answer(REQUEST, {
      action: "reopen",
      expected_answered_at: json.request.answered_at,
      operation_id: "f9999999-9999-4999-8999-999999999999",
    });
    expect(undo.status).toBe(200);
    expect((await undo.json()).request.status).toBe("pending");
    expect(await balance(BANK_B)).toBe(500);
    expect(await balance(WALLET_A)).toBe(20);
  });

  it("validates the answer body", async () => {
    mock.actor = B;
    expect((await answer(REQUEST, { action: "approve" })).status).toBe(400);
    expect((await answer(REQUEST, { action: "reopen" })).status).toBe(400);
    expect((await answer("not-a-uuid", { action: "decline" })).status).toBe(404);
  });
});

describe("visibleRequests", () => {
  const row = (extra: Partial<TransferRequestRow>): TransferRequestRow => ({
    id: REQUEST,
    requester_user_id: A,
    payer_user_id: B,
    from_account_id: WALLET_B,
    to_account_id: WALLET_A,
    amount: "50",
    currency: "USD",
    description: "",
    status: "pending",
    transfer_id: null,
    answered_at: null,
    created_at: "2026-12-10T10:00:00Z",
    ...extra,
  });
  const now = Date.parse("2026-12-10T12:00:00Z");

  it("shows pending requests to both people and a recent decline to the requester only", () => {
    const declined = row({ status: "declined", answered_at: "2026-12-09T12:00:00Z" });
    expect(visibleRequests([row({})], A, B, now)).toHaveLength(1);
    expect(visibleRequests([row({})], B, A, now)).toHaveLength(1);
    expect(visibleRequests([declined], A, B, now)).toHaveLength(1);
    expect(visibleRequests([declined], B, A, now)).toHaveLength(0);
    expect(
      visibleRequests(
        [row({ status: "declined", answered_at: "2026-11-01T00:00:00Z" })],
        A,
        B,
        now,
      ),
    ).toHaveLength(0);
  });

  it("hides requests from a previous partner", () => {
    expect(
      visibleRequests([row({})], A, "99999999-9999-4999-8999-999999999999", now),
    ).toHaveLength(0);
  });
});
