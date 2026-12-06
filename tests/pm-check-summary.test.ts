// DLV-186: what a supervisor may learn from a recorded host check, parsed from its output.
import { describe, expect, it } from "vitest";

import { gymSummary, summarizeCheck } from "../scripts/pm/check-summary.mjs";

const vitestFailed = [
  "\u001b[31m FAIL \u001b[39m tests/delivery-v2/process.test.ts > runProcess > kills a child",
  " FAIL  tests/delivery-v2/process.test.ts > runProcess > kills a child",
  " Test Files  1 failed | 387 passed | 3 skipped (391)",
  "      Tests  1 failed | 5861 passed | 30 skipped (5892)",
].join("\n");

describe("summarizeCheck", () => {
  it("counts files and tests, names each failure once, and marks a Seal-reused related run", () => {
    expect(summarizeCheck({ name: "test", exit: 1, stdout: vitestFailed, started_at: "2026-12-03T10:00:00Z", finished_at: "2026-12-03T10:01:05Z" })).toMatchObject({
      scope: "full", reused: null, duration_s: 65,
      files: { failed: 1, passed: 387, skipped: 3, total: 391 }, tests: { failed: 1, passed: 5861, skipped: 30, total: 5892 },
      failed: ["tests/delivery-v2/process.test.ts > runProcess > kills a child"], gym: null,
    });
    const related = summarizeCheck({ name: "test", exit: 0, reused: "seal-hook-related", stdout: "Passed in the Seal commit hook\nRelated tests: none (no code files staged)." });
    expect(related).toMatchObject({ scope: "related", reused: "seal-hook-related", none_related: true, files: null, failed: [] });
  });

  it("reads lint and TypeScript counts without echoing other output", () => {
    expect(summarizeCheck({ name: "lint", exit: 0, stdout: "src/a.ts\n  1:1 warning x\n\n✖ 972 problems (0 errors, 972 warnings)\n" }).lint).toEqual({ errors: 0, warnings: 972 });
    expect(summarizeCheck({ name: "lint", exit: 0, stdout: "" }).lint).toEqual({ errors: 0, warnings: 0 });
    expect(summarizeCheck({ name: "lint", exit: 1, stdout: "crashed" }).lint).toBeNull();
    const ts = summarizeCheck({ name: "typecheck", exit: 2, stdout: "src/a.ts(3,5): error TS2322: Type 'x'.\nsrc/b.ts(1,1): error TS2304: Cannot find name 'y'.\nprivate noise" });
    expect(ts).toMatchObject({ typescript_errors: 2, first_errors: ["src/a.ts(3,5): error TS2322: Type 'x'.", "src/b.ts(1,1): error TS2304: Cannot find name 'y'."] });
    expect(JSON.stringify(ts)).not.toContain("private noise");
  });
});

describe("gymSummary", () => {
  it("lists fast-path misses and knows the list is whole only when the report shows", () => {
    const report = "**Decision (plan §7): keep-miss-only**\n- model responses not recorded (A: 12, C: 3 unrecorded)\n\n  B ✗ budget-011 \"show my expenses\" → no_action {}\n  B ✗ franco-052 \"دفعت ٢٠ دولار بنزين\" → no_action {}\n";
    expect(gymSummary(report)).toEqual({ complete: true, decision: "keep-miss-only", unrecorded: "A: 12, C: 3 unrecorded",
      misses: [{ id: "budget-011", turn: "show my expenses", outcome: "no_action" }, { id: "franco-052", turn: "دفعت ٢٠ دولار بنزين", outcome: "no_action" }] });
    expect(gymSummary("  B ✗ voice-080 \"spent twelve\" → no_action {}")).toMatchObject({ complete: false, misses: [{ id: "voice-080" }] });
    expect(gymSummary("Test Files  3 passed (3)")).toBeNull();
  });
});
