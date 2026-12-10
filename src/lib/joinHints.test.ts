// A PostgREST embed hint (`category:user_categories!some_fk(name)`) that
// names a constraint the database doesn't have fails the whole read. GET
// /api/transactions/[id] did that for every transaction (it named
// `transactions_category_id_fkey`; the constraint is `transactions_category_fk`),
// so opening one expense always answered 404.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const constraints = new Set(
  [...readFileSync(join(root, "migrations", "schema.sql"), "utf8").matchAll(/CONSTRAINT\s+([a-z0-9_]+)/g)].map(
    (m) => m[1],
  ),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(dir, f));
}

describe("Supabase embed hints", () => {
  it("every constraint-named hint exists in schema.sql", () => {
    const missing: string[] = [];
    for (const file of sourceFiles(join(root, "src"))) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/![a-z0-9_]+?_(?:fkey|fk)\b/g)) {
        const name = m[0].slice(1);
        if (!constraints.has(name)) missing.push(`${file.slice(root.length + 1)}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
