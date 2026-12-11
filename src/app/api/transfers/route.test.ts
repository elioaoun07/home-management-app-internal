// Route contract exercised against the actual privileged functions in disposable PostgreSQL.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { DELETE, PATCH } from "./[id]/route";
import { fixtureSchema } from "../../../../tests/wallet/postgres-fixture.mjs";

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
const ACTOR = "91111111-1111-4111-8111-111111111111";
let pg: PGlite;
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: ACTOR } } }) },
    rpc: async (name: string, p: Record<string, unknown>) => {
      try {
        if (name !== "wallet_write_transfer") throw new Error("Unexpected RPC");
        const result = await pg.query<{ receipt: unknown }>(
          "SELECT public.wallet_write_transfer($1,$2,$3,$4) AS receipt",
          [
            p.p_operation_id,
            p.p_transfer_id,
            p.p_action,
            JSON.stringify(p.p_body),
          ],
        );
        return { data: result.rows[0].receipt, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  }),
}));
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(fixtureSchema());
  await pg.exec(
    readFileSync("migrations/2026-12-10_atomic-wallet-transfers.sql", "utf8"),
  );
}, 30000);
afterAll(async () => {
  await pg?.close();
});

const ID = "7d1c6a52-6b0e-4a43-9a51-0d1d7a1e3c11";
const WALLET = "11111111-1111-4111-8111-111111111111";
const SAVINGS = "22222222-2222-4222-8222-222222222222";
const create = {
  id: ID,
  from_account_id: WALLET,
  to_account_id: SAVINGS,
  amount: 20,
  date: "2026-10-28",
};

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/transfers", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const del = (id: string) =>
  DELETE(
    new NextRequest(`http://localhost/api/transfers/${id}`, {
      method: "DELETE",
    }),
    {
      params: Promise.resolve({ id }),
    },
  );
const patch = (id: string, body: unknown) =>
  PATCH(
    new NextRequest(`http://localhost/api/transfers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    {
      params: Promise.resolve({ id }),
    },
  );

beforeEach(async () => {
  await pg.exec(
    "TRUNCATE accounts, transfers, account_balances, account_balance_history, wallet_transfer_operations CASCADE",
  );
  await pg.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [
    ACTOR,
  ]);
  await pg.query(
    "INSERT INTO accounts(id,user_id,name,type) VALUES ($1,$3,'Wallet','expense'),($2,$3,'Savings','saving')",
    [WALLET, SAVINGS, ACTOR],
  );
});
async function moved() {
  return (
    await pg.query<{ account_id: string; delta: number; change_type: string }>(
      "SELECT account_id,change_amount::float8 AS delta,change_type FROM account_balance_history ORDER BY ctid",
    )
  ).rows.map((row) => [row.account_id, row.delta, row.change_type]);
}

describe("POST /api/transfers — client id makes a retry safe", () => {
  it("answers a same-id retry with the committed row and moves no more money", async () => {
    const first = await post(create);
    expect(first.status).toBe(200);
    expect(await moved()).toEqual([
      [WALLET, -20, "transfer_out"],
      [SAVINGS, 20, "transfer_in"],
    ]);

    const retry = await post(create);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ id: ID, amount: 20 });
    expect((await pg.query("SELECT id FROM transfers")).rows.length).toBe(1);
    expect(await moved()).toHaveLength(2);
  });

  it("refuses the same id with a different payload", async () => {
    await post(create);
    const res = await post({ ...create, amount: 25 });
    expect(res.status).toBe(409);
    expect(await moved()).toHaveLength(2);
  });

  it("refuses to resurrect a transfer the user already undid", async () => {
    await post(create);
    await del(ID);
    const res = await post(create);
    expect(res.status).toBe(409);
    expect((await pg.query("SELECT id FROM transfers")).rows.length).toBe(1);
  });

  it("still creates without an id (legacy callers)", async () => {
    const { id: _ignored, ...legacy } = create;
    void _ignored;
    expect((await post(legacy)).status).toBe(200);
    expect((await post(legacy)).status).toBe(200);
    expect((await pg.query("SELECT id FROM transfers")).rows.length).toBe(2);
  });
});

describe("DELETE /api/transfers/[id] — reverses exactly once", () => {
  it("a second delete is a no-op, not a second reversal", async () => {
    await post(create);
    await pg.exec("TRUNCATE account_balance_history");

    expect((await del(ID)).status).toBe(200);
    const again = await del(ID);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ alreadyDeleted: true });

    expect(await moved()).toEqual([
      [WALLET, 20, "transfer_deleted"],
      [SAVINGS, -20, "transfer_deleted"],
    ]);
  });
});

describe("PATCH /api/transfers/[id] — absolute values, so a replay moves nothing", () => {
  it("applies 20 → 30 once even when the request is sent twice", async () => {
    await post(create);
    await pg.exec("TRUNCATE account_balance_history");

    expect((await patch(ID, { amount: 30 })).status).toBe(200);
    expect((await patch(ID, { amount: 30 })).status).toBe(200);

    expect(await moved()).toEqual([
      [WALLET, -10, "transfer_updated"],
      [SAVINGS, 10, "transfer_updated"],
    ]);
  });

  it("rejects an invalid body before touching anything", async () => {
    await post(create);
    await pg.exec("TRUNCATE account_balance_history");

    expect((await patch(ID, { amount: -5 })).status).toBe(400);
    expect(await moved()).toEqual([]);
  });
});
