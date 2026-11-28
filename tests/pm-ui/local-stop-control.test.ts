// DLV-178 / DLV-182: Stop, Cancel and Discard always shown in both room headers;
// only the exit the run's state allows is enabled.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { LocalStopControl, exitState } from "../../scripts/pm/app/LocalStopControl";
import type { LocalRunView } from "../../scripts/pm/app/LocalDelivery";
import type { LocalLivenessState } from "../../scripts/pm/app/localRunLiveness";

const run = (fields: Partial<LocalRunView>) => ({ run_id: "local-00000000-0000-0000-0000-000000000000", phase: "building",
  interrupted: false, workspace: "C:/repo-delivery/DLV-900", branch: "delivery/DLV-900", ...fields }) as LocalRunView;
const render = (view: LocalRunView, liveness: LocalLivenessState | null = "live", extra: { busy?: boolean; readOnly?: boolean } = {}) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(LocalStopControl, { run: view, busy: false, act: () => {}, liveness, ...extra })));
const enabled = (html: string) => [...html.matchAll(/<button[^>]*data-exit="(\w+)"[^>]*>/gu)]
  .filter(([tag]) => !/\sdisabled=""/u.test(tag)).map(([, id]) => id);

describe("LocalStopControl", () => {
  it("allows Stop while a step runs and Cancel once it is stale, lost or waiting on the owner", () => {
    for (const phase of ["preparing", "building", "checking", "accepting"]) {
      expect(exitState(run({ phase }), "live")).toEqual({ button: "stop", send: "cancel" });
      for (const state of ["stale", "signal-lost", "your-turn"] as const)
        expect(exitState(run({ phase }), state)).toEqual({ button: "cancel", send: "cancel" });
    }
    expect(exitState(run({ phase: "building", interrupted: true }), "live")).toEqual({ button: "cancel", send: "cancel" });
    expect(exitState(run({ phase: "building", parked: true }), "live")).toEqual({ button: "cancel", send: "cancel" });
  });
  it("cancels a paused acceptance check and discards resting candidates that still hold a worktree", () => {
    expect(exitState(run({ phase: "acceptance-paused", canStop: true }))).toEqual({ button: "cancel", send: "stop" });
    expect(exitState(run({ phase: "acceptance-paused", canStop: false }))).toBeNull();
    for (const phase of ["uat-ready", "refresh-conflict", "refresh-failed", "failed", "cancelled", "stopped"])
      expect(exitState(run({ phase }))).toEqual({ button: "discard", send: "discard" });
    expect(exitState(run({ phase: "failed", cleaned_at: "2026-11-28T00:00:00Z" }))).toBeNull();
    expect(exitState(run({ phase: "uat-ready", merge_pending: { main_head: "abc" } }))).toBeNull();
    for (const phase of ["merged", "committed", "pushed", "discarded", "shipped"]) expect(exitState(run({ phase }))).toBeNull();
  });
  it("always renders all three buttons and enables only the allowed one", () => {
    const building = render(run({ phase: "building" }));
    expect(building).toContain('aria-label="Stop"');
    expect(building).toContain('aria-label="Cancel"');
    expect(building).toContain('aria-label="Discard"');
    expect(building).toContain('title="C:/repo-delivery/DLV-900"');
    expect(enabled(building)).toEqual(["stop"]);
    expect(enabled(render(run({ phase: "building" }), "stale"))).toEqual(["cancel"]);
    expect(enabled(render(run({ phase: "acceptance-paused", canStop: true })))).toEqual(["cancel"]);
    expect(enabled(render(run({ phase: "uat-ready" })))).toEqual(["discard"]);
    const merged = render(run({ phase: "merged" }));
    expect(merged.match(/data-exit=/gu)).toHaveLength(3);
    expect(enabled(merged)).toEqual([]);
    expect(enabled(render(run({ phase: "building" }), "live", { busy: true }))).toEqual([]);
    expect(enabled(render(run({ phase: "uat-ready" }), "live", { readOnly: true }))).toEqual([]);
  });
});
