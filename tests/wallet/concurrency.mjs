// Run with a cached postgres:17 image. No network, ports, volumes, project
// credentials or external database connections. Destroy only this test container.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fixtureSchema } from "./postgres-fixture.mjs";

function docker(args, input = "", onOutput) {
  return new Promise((resolve, reject) => {
    const proc = spawn("docker", args, { windowsHide: true });
    let stdout = "",
      stderr = "";
    proc.stdout.on("data", (chunk) => {
      stdout += chunk;
      onOutput?.(stdout);
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr)),
    );
    proc.stdin.on("error", () => {});
    proc.stdin.end(input);
  });
}
const container = await docker([
  "run",
  "--pull=never",
  "--rm",
  "-d",
  "--network",
  "none",
  "--tmpfs",
  "/var/lib/postgresql/data",
  "-e",
  "POSTGRES_HOST_AUTH_METHOD=trust",
  "postgres:17",
]);
if (!/^[a-f0-9]{64}$/.test(container))
  throw new Error("Unexpected container identity");
const query = (sql, onOutput) =>
  docker(
    [
      "exec",
      "-i",
      container,
      "psql",
      "-X",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
    ],
    sql,
    onOutput,
  );
try {
  for (let i = 0; i < 60; i++) {
    try {
      await query("SELECT 1;");
      break;
    } catch (error) {
      if (i === 59) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  await query(fixtureSchema());
  for (const name of [
    "atomic-wallet-transfers",
    "wallet-expenses",
    "wallet-counts",
    "wallet-statement",
    "wallet-chat",
    "wallet-observations",
  ]) {
    await query(readFileSync(`migrations/2026-12-10_${name}.sql`, "utf8"));
  }
  const actor = "11000000-0000-4000-8000-000000000001",
    wallet = "21000000-0000-4000-8000-000000000001";
  const cat = "31000000-0000-4000-8000-000000000001",
    id = "41000000-0000-4000-8000-000000000001";
  await query(`INSERT INTO auth.users VALUES('${actor}');
    INSERT INTO accounts(id,user_id,name,type,currency) VALUES('${wallet}','${actor}','Cash','expense','USD');
    INSERT INTO user_categories(id,user_id,account_id,name) VALUES('${cat}','${actor}','${wallet}','Food');
    INSERT INTO account_balances(account_id,user_id,balance) VALUES('${wallet}','${actor}',100);`);
  const auth = `SET request.jwt.claim.sub='${actor}'; SET ROLE authenticated;`;
  const post = `SELECT wallet_post_expense('${id}',jsonb_build_object('amount',12,'date',current_date,'account_id','${wallet}','category_id','${cat}'));`;
  async function race(first, second) {
    let signal;
    const locked = new Promise((resolve) => {
      signal = resolve;
    });
    const a = query(
      `${auth} BEGIN; ${first} SELECT 'locked'; SELECT pg_sleep(0.8); COMMIT;`,
      (out) => {
        if (out.includes("locked")) signal();
      },
    );
    await Promise.race([locked, a]);
    await Promise.all([a, query(auth + second)]);
  }
  await race(post, post);
  await query(`DO $$ BEGIN ASSERT (SELECT balance FROM account_balances WHERE account_id='${wallet}')=88;
    ASSERT (SELECT count(*) FROM account_balance_history WHERE transaction_id='${id}')=1; END $$;`);
  const del = `SELECT wallet_change_transaction('${id}','delete','{}');`;
  await race(del, del);
  await query(
    `DO $$ BEGIN ASSERT (SELECT balance FROM account_balances WHERE account_id='${wallet}')=100; END $$;`,
  );
  const restore = `SELECT wallet_change_transaction('${id}','restore','{}');`;
  await race(restore, restore);
  await query(`DO $$ BEGIN ASSERT (SELECT balance FROM account_balances WHERE account_id='${wallet}')=88;
    ASSERT (SELECT count(*) FROM account_balance_history WHERE transaction_id='${id}')=3; END $$;`);
  console.log("PostgreSQL 17: two-session create, delete and restore passed.");
  const partner = "11000000-0000-4000-8000-000000000002";
  const otherWallet = "21000000-0000-4000-8000-000000000002";
  const handoff = "51000000-0000-4000-8000-000000000001";
  const edit = "51000000-0000-4000-8000-000000000002";
  const remove = "51000000-0000-4000-8000-000000000003";
  const undo = "51000000-0000-4000-8000-000000000004";
  await query(`INSERT INTO auth.users VALUES('${partner}');
    INSERT INTO household_links(code,owner_user_id,partner_user_id) VALUES ('test-transfer','${actor}','${partner}');
    INSERT INTO accounts(id,user_id,name,type,currency) VALUES('${otherWallet}','${partner}','Partner cash','expense','USD');
    INSERT INTO account_balances(account_id,user_id,balance) VALUES('${otherWallet}','${partner}',20);`);
  async function doubleTap(
    op,
    action,
    body,
    expectedSender,
    expectedReceiver,
    legs,
  ) {
    const command = `SELECT wallet_write_transfer('${op}','${handoff}','${action}','${JSON.stringify(body)}'::jsonb);`;
    await race(command, command);
    await query(`DO $$ BEGIN
      ASSERT (SELECT balance FROM account_balances WHERE account_id='${wallet}')=${expectedSender};
      ASSERT (SELECT balance FROM account_balances WHERE account_id='${otherWallet}')=${expectedReceiver};
      ASSERT (SELECT count(*) FROM transfers WHERE id='${handoff}')=1;
      ASSERT (SELECT count(*) FROM wallet_transfer_operations WHERE id='${op}')=1;
      ASSERT (SELECT count(*) FROM account_balance_history WHERE transfer_id='${handoff}')=${legs};
    END $$;`);
  }
  await doubleTap(
    handoff,
    "create",
    {
      from_account_id: wallet,
      to_account_id: otherWallet,
      amount: 50,
      transfer_type: "household",
    },
    38,
    70,
    2,
  );
  await doubleTap(edit, "edit", { amount: 40 }, 48, 60, 4);
  await doubleTap(remove, "delete", {}, 88, 20, 6);
  await doubleTap(undo, "undo", { reverses_operation: remove }, 48, 60, 8);
  console.log(
    "PostgreSQL 17: two simultaneous handoff creates, edits, deletes and Undo each committed one operation and two balance legs.",
  );

  const cash = "21000000-0000-4000-8000-000000000003";
  const food = "31000000-0000-4000-8000-000000000003";
  const observation = "61000000-0000-4000-8000-000000000001";
  const match = "61000000-0000-4000-8000-000000000002";
  const purchase = "41000000-0000-4000-8000-000000000003";
  await query(`INSERT INTO accounts(id,user_id,name,type,currency) VALUES('${cash}','${actor}','Daily cash','expense','USD');
    INSERT INTO user_categories(id,user_id,account_id,name) VALUES('${food}','${actor}','${cash}','Food');
    INSERT INTO account_balances(account_id,user_id,balance) VALUES('${cash}','${actor}',150);`);
  const today = await query("SELECT current_date;");
  const state = async () => JSON.parse(await query(`${auth} SELECT wallet_observation_state('${cash}');`));
  const save = (request) => `SELECT wallet_save_observation('${cash}','${JSON.stringify(request)}'::jsonb);`;
  const snapshot = (s) => ({
    local_date: today,
    seen_posted: s.posted_balance,
    seen_expected: s.expected_cash,
    seen_revision: s.wallet_revision,
  });
  const count = save({ ...snapshot(await state()), check_id: observation, mode: "observe", counted: 100 });
  await race(count, count);
  const counted = await state();
  assert.equal(counted.expected_cash, 150);
  assert.equal(counted.active_observation.original_gap, -50);
  const acknowledge = (s) => save({ ...snapshot(s), check_id: match, mode: "match", observation_id: observation });
  const backdatedExpense = `SELECT wallet_record_form_entry('${purchase}',jsonb_build_object(
    'amount',40,'date',current_date - 1,'account_id','${cash}','category_id','${food}'),false);`;
  // The second phone saw $150 and taps Matches as the remembered $40 is posting.
  await race(backdatedExpense, acknowledge(counted));
  await query(auth + backdatedExpense);
  const afterPurchase = await state();
  assert.equal(afterPurchase.expected_cash, 110);
  assert.equal(afterPurchase.active_observation.counted, 100);
  assert.equal(afterPurchase.active_observation.original_gap, -50);
  assert.equal(afterPurchase.active_observation.remaining, -10);
  await race(acknowledge(afterPurchase), acknowledge(afterPurchase));
  const closed = await state();
  assert.equal(closed.active_observation, null);
  assert.equal(closed.expected_cash, 110);
  assert.equal(closed.last_count.counted, 100);
  await query(`DO $$ BEGIN
    ASSERT (SELECT count(*) FROM wallet_observations WHERE account_id='${cash}')=2;
    ASSERT (SELECT count(*) FROM account_balance_history WHERE transaction_id='${purchase}')=1;
    ASSERT (SELECT balance FROM account_balances WHERE account_id='${cash}')=110;
  END $$;`);
  console.log("PostgreSQL 17: concurrent count retries, a stale Matches racing a $40 expense, purchase replay and repeated Matches preserved the $100 count and the $110 ledger.");
} finally {
  await docker(["rm", "-f", container]);
}
