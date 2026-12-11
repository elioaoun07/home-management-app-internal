// Generate synthetic schema/input for an empty disposable PostgreSQL database.
// No connection strings and no production data. Load the runbooks after this SQL.
import { readFileSync } from "node:fs";

const schema = readFileSync(new URL("../../migrations/schema.sql", import.meta.url), "utf8");
const tables = ["accounts","user_categories","transactions","trips","household_links","account_balances",
  "transfers","account_balance_history","debts","notifications","hub_chat_threads","hub_messages",
  "hub_message_actions","profiles","transfer_acknowledgements","hub_chat_thread_members"];

export function fixtureSchema() {
  const definitions = tables.flatMap(name => {
    const body = schema.match(new RegExp("CREATE TABLE public\\." + name + " \\(([\\s\\S]*?)\\r?\\n\\);"))?.[1];
    if (!body) return [];
    // The context snapshot references unrelated modules, omits enum definitions
    // and lists a duplicate FK. Exercise the real columns, checks and unique keys.
    // Begin before the rollout. Using the final snapshot columns here can hide
    // an out-of-order dependency in an owner-run migration.
    const addedByWallet = /^\s*(wallet_cash_status|wallet_private_source|return_of|last_operation_id|private_source_owner)\s/;
    const lines = body.split(/\r?\n/).filter(line => !/^\s*--|FOREIGN KEY/.test(line) && !addedByWallet.test(line));
    return "CREATE TABLE public." + name + " (" + lines.join("\n").trimEnd()
      .replace(/,$/, "").replaceAll("uuid_generate_v4()", "gen_random_uuid()")
      .replaceAll("hidden_for ARRAY", "hidden_for uuid[]")
      .replace(/slug text DEFAULT lower\(regexp_replace\([^\n]+?\)\),/, "slug text,")
      .replaceAll("USER-DEFINED", "text").replace(/::[a-z_]+_enum/g,"")
      .replaceAll(/'cash_(?:observed|matched|observation_undone)'::text, /g, "") + "\n);";
  });
  return [
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
    "CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);",
    "CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;",
    "GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;",
    ...definitions,
  ].join("\n");
}

if (process.argv[1]?.endsWith("postgres-fixture.mjs")) process.stdout.write(fixtureSchema());
