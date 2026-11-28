// DLV-179: the small file local-tests-mcp.test.ts runs through the real era_checks server.
import { expect, it } from "vitest";

it("runs inside the era_checks server", () => {
  expect(1 + 1).toBe(2);
});
