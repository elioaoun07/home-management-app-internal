import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocalActions, type LocalRunView } from "../../scripts/pm/app/LocalDelivery";
import {
  localBoardActionAllowed,
  attentionActionAllowed,
} from "../../scripts/pm/app/localBoardActions";
import { localRunAttention } from "../../scripts/pm/app/localRunAttention";
import { boardRun, epoch, handover } from "./local-board-fixtures";

describe("R123 attention command admission", () => {
  it("matches canonical buttons across phase, busy and recovery capability combinations", () => {
    for (const phase of [
      "preparing",
      "building",
      "checking",
      "uat-ready",
      "push-pending",
      "revert-push-pending",
      "failed",
      "shipped",
    ]) {
      for (let mask = 0; mask < 32; mask++) {
        const busy = !!(mask & 1),
          run = boardRun({
            phase,
            head: mask & 2 ? "candidate" : null,
            canShip: !!(mask & 4),
            canMerge: !!(mask & 4),
            canUndo: !!(mask & 8),
            interrupted: !!(mask & 16),
          });
        const html = renderToStaticMarkup(
          createElement(LocalActions, { run, busy, act: () => {} }),
        );
        expect(html).not.toMatch(/>(Ship|Undo|Retry push)<\/button>/);
        for (const [action, label] of [
          ["merge", "Merge"],
          ["cancel", "Cancel"],
        ] as const) {
          const button = html.match(
            new RegExp(`<button([^>]*)>${label}</button>`),
          );
          expect(
            localBoardActionAllowed(run, busy, action),
            `${phase}/${mask}/${action}`,
          ).toBe(!!button && !button[1].includes("disabled"));
        }
      }
    }
  });
  it("DLV-193 shows where the merge stands and one button for it", () => {
    const integration: NonNullable<LocalRunView["integration"]> = { state: "ready", step: null, requested: false, target: "main", commit: "landed",
      files: [{ status: "M", path: "src/a.ts" }, { status: "M", path: "b.md" }], ai: ["src/a.ts"], carried: ["b.md"], fixed: null,
      error: null, failure: null, started_at: "", finished_at: null };
    const render = (changes: Partial<LocalRunView>) => renderToStaticMarkup(createElement(LocalActions, { busy: false, act: () => {}, run: boardRun({
      phase: "uat-ready", head: "candidate", handover: handover(true), canMerge: true,
      mergePlan: { files: [{ status: "M", path: "src/a.ts" }], conflicts: [], overlaps: [{ path: "src/a.ts", committed: true, uncommitted: true }],
        branch: "main", expected: "main" },
      ...changes,
    }) }));
    // Files main or your open edits also changed never block: Merge combines both sides.
    const waiting = render({ mergeState: "waiting" });
    expect(waiting).not.toContain('role="alert"');
    expect(waiting).toContain('<button class="primary">Merge</button>');
    const preparing = render({ mergeState: "preparing", canMerge: false, integration: { ...integration, state: "preparing", step: "Running checks · Typecheck" } });
    expect(preparing).toContain("Preparing merge · Running checks · Typecheck");
    expect(preparing).not.toContain(">Merge</button>");
    expect(preparing).not.toContain(">Recheck</button>");
    expect(preparing).not.toContain("<summary>Discard</summary>");
    expect(render({ mergeState: "preparing", canMerge: false, integration: { ...integration, state: "preparing", requested: true, step: "AI merging 1 file" } }))
      .toContain("Merging · AI merging 1 file");
    expect(render({ mergeState: "ready", integration })).toContain("Ready · 2 files · AI merged 1 · 1 open edit kept");
    expect(render({ mergeState: "stale", integration })).toContain("Main moved · Merge prepares again");
    const failed = render({ mergeState: "failed", integration: { ...integration, state: "failed", error: "Checks failed at Typecheck on the merged code",
      failure: { step: "Merge", stage: "Typecheck", detail: "error TS2322" } } });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Checks failed at Typecheck on the merged code");
    expect(failed).toContain("<pre>error TS2322</pre>");
    expect(failed).toContain('<button class="primary">Try again</button>');
    expect(render({ mergeState: "landing", landing: { target: "main", commit: "landed", at: "now" } })).toContain('<button class="primary">Finish merge</button>');
    const merged = renderToStaticMarkup(createElement(LocalActions, { busy: false, act: () => {}, run: boardRun({
      phase: "committed", head: "candidate", committed: { sha: "abcdef1234567890", at: "now", via: "merge" },
      applied: { at: "now", files: ["src/a.ts"], main_head: "main", pm_error: null, landed: "abcdef1234567890", moved: ["src/a.ts"] },
    }) }));
    expect(merged).toContain(">Merged</h3>");
    expect(merged).toContain("Changed during Merge: <code>src/a.ts</code>");
    expect(merged).not.toContain(">Merge</button>");
    expect(merged).not.toContain(">Undo</button>");
  });
  it("DLV-195 shows each conflict with both sides, the agent's pick and one Yes each, and restores your version after Merge", () => {
    const integration: NonNullable<LocalRunView["integration"]> = { state: "ready", step: null, requested: false, target: "main", commit: "prepared",
      files: [{ status: "M", path: "src/a.ts" }], ai: ["src/a.ts"], carried: [], fixed: null, error: null, failure: null, started_at: "", finished_at: null,
      conflicts: [{ side: "main", path: "src/a.ts", marked: "m1", labels: { left: "main", right: "DLV-900" }, by: "ai",
        hunks: [{ n: 1, line: 12, left: "const a = 1;\n", base: "const a = 0;\n", right: "const a = 2;\n", merged: "const a = 2;\n" }] }] };
    const html = renderToStaticMarkup(createElement(LocalActions, { busy: false, act: () => {}, station: "merge", run: boardRun({
      phase: "uat-ready", head: "candidate", handover: handover(true), canMerge: false, mergeState: "ready", conflictsPending: 1, integration }) }));
    expect(html).toContain("Ready · 1 file · AI merged 1 · 1 to choose");
    expect(html).toContain("1 conflict");
    expect(html).toContain("Left · main");
    expect(html).toContain("Right · DLV-900");
    expect(html).toContain("#1 · line 12");
    expect(html).toMatch(/aria-checked="true"[^>]*>Combined<small> · (?:<!-- -->)?AI<\/small>/u);
    expect(html).toContain(">Yes</button>");
    expect(html).toContain('<button class="primary" type="button" disabled="">Apply</button>');
    expect(html).toContain(">Paste from ERA</button>");
    const merged = renderToStaticMarkup(createElement(LocalActions, { busy: false, act: () => {}, station: "merge", run: boardRun({
      phase: "committed", head: "candidate", committed: { sha: "abc", at: "now", via: "merge" },
      applied: { at: "now", files: ["src/a.ts"], main_head: "main", pm_error: null, yours: [{ path: "src/a.ts", original: "o", after: "a", ai: true, restored_at: null }] } }) }));
    expect(merged).toContain("Your edits, combined");
    expect(merged).toContain(">Restore yours</button>");
  });
  it("DLV-194 offers Flag beside Mark reviewed only after Sign off", () => {
    const render = (changes: Partial<LocalRunView>) => renderToStaticMarkup(createElement(LocalActions, { busy: false, act: () => {}, station: "review",
      reviewAvailable: true, run: boardRun({ phase: "uat-ready", head: "candidate", handover: handover(true), canMerge: false,
        risk: { required: true, flagged: [{ path: "src/app/api/items/[id]/route.ts", domains: ["auth-household"] }] }, ...changes }) }));
    const signed = render({});
    expect(signed).toContain(">Mark reviewed</button>");
    expect(signed).toContain('<button class="secondary">Flag</button>');
    expect(render({ handover: handover(false) })).not.toContain(">Flag</button>");
    const flagged = render({ reviewed_head: "candidate", canMerge: true, flags: [{ at: "now", head: "candidate", note: "Alerts reset", thread_id: "fb-1" }] });
    expect(flagged).not.toContain(">Flag</button>");
    expect(flagged).toContain("Flagged · follow-up after Merge");
  });
  it("keeps local opens available while blocking a busy retry command", () => {
    const run = boardRun({
      phase: "push-pending",
      work: { id: "R123", title: "Fixture", brief: "Recorded brief" },
    });
    const items = localRunAttention(run, new Set(), epoch);
    expect(items.some(item => item.kind === "retry")).toBe(false);
    expect(
      attentionActionAllowed(
        run,
        true,
        items.find((item) => item.kind === "plan")!,
      ),
    ).toBe(true);
  });
  it("does not offer an inert Test action without recorded handover data", () => {
    const run = boardRun({ phase: "uat-ready" });
    const item = localRunAttention(run, new Set(), epoch).find(
      (item) => item.kind === "test",
    )!;
    expect(item.action.href).toBeUndefined();
    expect(attentionActionAllowed(run, false, item)).toBe(false);
  });

  it("keeps a legacy merge discardable and a merged run pushable", () => {
    const render = (changes: Partial<LocalRunView>) => renderToStaticMarkup(
      createElement(LocalActions, { run: boardRun({ head: "candidate", ...changes }), busy: false, act: () => {} }));
    const legacy = render({ phase: "merged", mergePlan: null, applied: { at: "now", main_head: "base", files: ["a"], pm_error: null } });
    expect(legacy).toContain("<summary>Discard worktree</summary>");
    const committed = render({ phase: "committed", publication: { action: "push", recover: true, commands: [["git", "ls-remote", "internal"]],
      files: [], reason: null, token: "bound" } });
    expect(committed).toContain("<summary>Discard worktree</summary>");
    expect(committed).toContain(">Verify push</button>");
  });

});
