import { describe, expect, it } from "vitest";
import { currentDeliveryStep } from "../../scripts/pm/app/deliveryStep";
import { buildTimeline, sceneAt } from "../../scripts/pm/app/localRunScene";
import { currentAiZone } from "../../scripts/pm/app/stage/zoneModel";
import { boardRun, epoch, handover, row } from "./local-board-fixtures";

describe("Delivery step across rooms", () => {
  it("identifies AI work even if a revision or refresh has previous owner evidence", () => {
    for (const [phase, zone, label, number] of [
      ["building", "build", "Build", 5],
      ["checking", "verify", "Verify", 8],
      ["accepting", "verify", "Verify", 8],
      ["refreshing", "verify", "Verify", 8],
    ] as const) {
      const run = boardRun({ phase, handover: handover(true), canMerge: true });
      expect(currentDeliveryStep(run, zone, false)).toEqual({ room: "ai", id: zone, label, number, total: 11 });
    }
  });

  it("shows the exact owner station once delivery reaches the owner", () => {
    const ready = boardRun({ phase: "uat-ready", head: "candidate", handover: handover() });
    expect(currentDeliveryStep(ready, "test", false)).toMatchObject({ room: "owner", id: "test", number: 1 });
    expect(currentDeliveryStep({ ...ready, handover: handover(true), risk: { required: true, flagged: [] } }, "test", false))
      .toMatchObject({ room: "owner", id: "review", number: 2 });
    expect(currentDeliveryStep({ ...ready, canMerge: true }, "ship", false))
      .toEqual({ room: "owner", id: "merge", label: "Merge", number: 3, total: 6 });
    const applied = { at: "now", files: ["a.ts"], main_head: "base", pm_error: null };
    expect(currentDeliveryStep({ phase: "merged", applied }, "ship", false)).toMatchObject({ id: "commit", number: 4 });
    expect(currentDeliveryStep({ phase: "committed", applied, committed: { sha: "main", at: "now" } }, "ship", false))
      .toMatchObject({ id: "push", number: 5 });
    expect(currentDeliveryStep({ phase: "acceptance-paused" }, "verify", false)).toMatchObject({ room: "owner", id: "test" });
    expect(currentDeliveryStep({ phase: "refresh-conflict" }, "ship", false)).toMatchObject({ room: "owner", id: "merge" });
  });

  it("uses only the recorded frame when replaying a run that later reaches Merge", () => {
    const timeline = buildTimeline(boardRun({
      phase: "uat-ready", head: "candidate", canMerge: true, handover: handover(true),
      activity: [
        row(1, "edit", "src/example.ts"), row(2, "status", "Host checks started"),
        row(3, "status", "Ready for owner UAT"), row(4, "status", "Owner opened diff review"),
      ],
    }));
    const steps = timeline.events.map(event => {
      const scene = sceneAt(timeline, Date.parse(event.at), event.id);
      return currentDeliveryStep(scene.run, currentAiZone(scene), false);
    });
    expect(steps.map(step => [step?.room, step?.id])).toEqual([
      ["ai", "build"], ["ai", "verify"], ["owner", "test"], ["owner", "merge"],
    ]);
    const missing = sceneAt(timeline, epoch - 1);
    expect(currentDeliveryStep(missing.run, currentAiZone(missing), true)).toBeNull();
    expect(currentDeliveryStep(timeline.run, null, true)).toBeNull();
  });

  it("has no current step when the run is interrupted or already cleaned", () => {
    for (const run of [boardRun({ interrupted: true }), boardRun({ phase: "cleaned", cleaned_at: "now" })]) {
      const scene = sceneAt(buildTimeline(run), epoch + 10_000);
      expect(currentDeliveryStep(scene.run, currentAiZone(scene), false)).toBeNull();
    }
  });
});
