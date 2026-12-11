import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { fixtureSchema } from "./postgres-fixture.mjs";

for (const fixture of ["expenses", "counts", "observations", "transfers", "capture"]) {
  it(`commits and replays the ${fixture} flows in PostgreSQL`, async () => {
    const db = new PGlite();
    try {
      await db.exec(fixtureSchema());
      for (const migration of [
        "atomic-wallet-transfers",
        "wallet-expenses",
        "wallet-counts",
        "wallet-statement",
        "wallet-chat",
      ]) {
        await db.exec(
          readFileSync(`migrations/2026-12-10_${migration}.sql`, "utf8"),
        );
      }
      if (fixture === "observations") {
        await db.exec(readFileSync("tests/wallet/observation-upgrade-setup.sql", "utf8"));
      }
      // counts.sql verifies the previously shipped correcting behavior on the actual
      // old functions. The upgrade fixture exercises the transition with populated receipts.
      if (fixture !== "counts") {
        const upgrade = readFileSync("migrations/2026-12-10_wallet-observations.sql", "utf8");
        await db.exec(upgrade);
        if (fixture === "observations") await db.exec(upgrade);
      }
      await db.exec(readFileSync(`tests/wallet/${fixture}.sql`, "utf8"));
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
}
