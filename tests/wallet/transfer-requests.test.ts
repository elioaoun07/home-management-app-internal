import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { fixtureSchema } from "./postgres-fixture.mjs";

// BUD-98: requests move nothing; one approval posts one household transfer; Undo reverses it.
it("asks, approves once, undoes and declines transfer requests in PostgreSQL", async () => {
  const db = new PGlite();
  try {
    await db.exec(fixtureSchema());
    for (const migration of ["atomic-wallet-transfers", "transfer-requests"]) {
      await db.exec(
        readFileSync(`migrations/2026-12-10_${migration}.sql`, "utf8"),
      );
    }
    await db.exec(readFileSync("tests/wallet/transfer-requests.sql", "utf8"));
  } catch (error) {
    const failure = error as Error & { where?: string };
    throw new Error(
      [failure.message, failure.where].filter(Boolean).join("\n"),
      { cause: error },
    );
  } finally {
    await db.close();
  }
}, 60_000);
