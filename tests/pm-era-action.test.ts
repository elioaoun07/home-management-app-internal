// DLV-188 / DLV-189: ERA Steward's pastable action block, PM's own Send back form,
// and where each sends the run (Dev, Spec then Dev, Ready, Inbox).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EraAction } from "../scripts/pm/app/EraAction";
import { setTransport } from "../scripts/pm/app/transport";
import type { LocalRunView } from "../scripts/pm/app/LocalDelivery";
import { acceptanceOf, checkAction, criteriaChanges, notesOf, parseEraAction, planEraAction } from "../scripts/delivery-v2/era-action.mjs";
import { setAcceptance } from "../scripts/pm/mutations.mjs";

const RUN = "local-a03860bb-37c8-48fb-8b23-fd9c2fe2a21a";
const HEAD = "0ca019b9ddc0e9ca3362d90a6ad87ea588df6a3d";
const BRIEF = "### HUB-117\n**Outcome:** ERA sets places.\n- **Acceptance:** ERA sets an event's location.\n- **Comment:** Locations.";
const ready = { run_id: RUN, phase: "uat-ready", head: HEAD, work: { id: "HUB-117", campaign: "Hub & ERA", brief: BRIEF }, revisions_used: 0, revision_limit: 2 };

const block = (body: string) => `ERA ACTION\nrun: ${RUN}\ncandidate: 0ca019b9\n${body}`;
const parse = (text: string) => {
  const parsed = parseEraAction(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.action;
};

describe("parseEraAction", () => {
  it("reads a block pasted from a chat, with fences, bold, typographic quotes and wrapped bullets", () => {
    const text = "Here is the action:\n```text\n**ERA ACTION**\nRun: " + RUN + "\nCandidate: 0CA019B9\nDo: Fix\n" +
      "- “Which one?”: picking an event after it moved restores its old time.\n  Only the place may change.\n" +
      "2. Gym case report-hub-117 replays the whole transcript.\n```\nThat's all.";
    expect(parse(text)).toEqual({ run: RUN, candidate: "0ca019b9", kind: "fix", criteria: [], points: [
      "\"Which one?\": picking an event after it moved restores its old time. Only the place may change.",
      "Gym case report-hub-117 replays the whole transcript.",
    ] });
  });

  it("takes a criteria list with its note, restart criteria and later points", () => {
    expect(parse(block("do: criteria\ncriteria:\n- ERA sets an event's location.\n- Picking from \"Which one?\" never changes the time.\nnote: Stale time found in review."))).toEqual({
      run: RUN, candidate: "0ca019b9", kind: "criteria", points: ["Stale time found in review."],
      criteria: ["ERA sets an event's location.", "Picking from \"Which one?\" never changes the time."] });
    expect(parse(block("do: restart\nreason: The approach can't meet the item.\ncriteria:\n- Undo never changes the event's time."))).toMatchObject({
      kind: "restart", points: ["The approach can't meet the item."], criteria: ["Undo never changes the event's time."] });
    expect(parse(block("do: follow-up\n- Show the place on the event card."))).toMatchObject({ kind: "later", points: ["Show the place on the event card."] });
  });

  it.each([
    ["no block", "Please fix the time bug.", "No ERA ACTION block"],
    ["two blocks", block("do: fix\n- a") + "\n" + block("do: later\n- b"), "one ERA ACTION block at a time"],
    ["no run", "ERA ACTION\ndo: fix\n- a", "no valid run"],
    ["unknown kind", block("do: merge\n- a"), "fix, criteria, restart or later"],
    ["fix without points", block("do: fix"), "at least one point"],
    ["criteria without a list", block("do: criteria\nnote: why"), "complete new criteria"],
    ["criteria on a fix", block("do: fix\n- a\ncriteria:\n- b"), "need do: criteria or do: restart"],
    ["bad candidate", `ERA ACTION\nrun: ${RUN}\ncandidate: HEAD~1\ndo: fix\n- a`, "commit id"],
    ["a run named twice", block(`run: ${RUN}\ndo: fix\n- a`), "names \"run\" twice"],
  ])("refuses %s", (_name, text, error) => {
    const parsed = parseEraAction(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain(error);
  });
});

describe("criteria helpers", () => {
  it("reads Acceptance lines with their continuation, and compares lists", () => {
    expect(acceptanceOf("- **Acceptance:** One\n  more.\n**Acceptance:** Two.\n- **Comment:** x")).toEqual(["One more.", "Two."]);
    expect(criteriaChanges(["A.", "B."], ["A.", "C."])).toEqual({ added: ["C."], removed: ["B."] });
  });
});

describe("planEraAction", () => {
  it("fix in UAT: back to Dev with the points as the owner's notes", () => {
    const plan = planEraAction(parse(block("do: fix\n- Keep the time.\n- Replay the whole transcript.")), ready);
    expect(plan).toEqual({ ok: true, kind: "fix", stage: "Dev",
      sentence: "Back to Dev with 2 points: revision 1 of 2, together with any Fail results. You test the next candidate.",
      steps: [{ type: "request-changes", expected_head: HEAD, note: "- Keep the time.\n- Replay the whole transcript.", criteria: false }] });
    expect(notesOf(["a", "b"])).toBe("- a\n- b");
  });

  it("fix while building: a message to the builder", () => {
    const plan = planEraAction(parse(block("do: fix\n- Stay inside the item.")), { ...ready, phase: "building", head: null, canMessage: true });
    expect(plan).toMatchObject({ ok: true, stage: "Dev", steps: [{ type: "message", text: "From my review (requirements):\n- Stay inside the item." }],
      sentence: "Tells the builder 1 point while it works." });
  });

  it("criteria in UAT: back to Spec (set the list against the run's own), then Dev", () => {
    const next = ["ERA sets an event's location.", "Picking from \"Which one?\" never changes the time."];
    const plan = planEraAction(parse(block(`do: criteria\ncriteria:\n- ${next[0]}\n- ${next[1]}\nnote: Stale time.`)), ready);
    expect(plan).toEqual({ ok: true, kind: "criteria", stage: "Spec", changes: { added: [next[1]], removed: [] },
      sentence: "Back to Spec: HUB-117's criteria change (1 added). Then back to Dev to meet them: revision 1 of 2. You test the next candidate.",
      steps: [
        { type: "set-acceptance", campaign: "Hub & ERA", id: "HUB-117", expected: ["ERA sets an event's location."], lines: next },
        { type: "request-changes", note: "- Stale time.", expected_head: HEAD, criteria: true },
      ] });
  });

  it("criteria refuses an unchanged list, a run outside UAT, an unreadable item and a spent budget", () => {
    const same = parse(block("do: criteria\ncriteria:\n- ERA sets an event's location."));
    const other = parse(block("do: criteria\ncriteria:\n- New."));
    expect(planEraAction(same, ready)).toEqual({ ok: false, reason: "These are the current criteria; nothing changes." });
    expect(planEraAction(other, { ...ready, phase: "building" })).toMatchObject({ ok: false, reason: expect.stringContaining("Criteria change from UAT") });
    expect(planEraAction(other, { ...ready, work: { ...ready.work, brief: "" } })).toMatchObject({ ok: false, reason: expect.stringContaining("can't read HUB-117's criteria") });
    expect(planEraAction(other, { ...ready, revisions_used: 2 })).toMatchObject({ ok: false, reason: expect.stringContaining("Start over instead") });
  });

  it("refuses another run, an older candidate, a spent budget and states that can't take it", () => {
    const fix = parse(block("do: fix\n- a"));
    expect(planEraAction(fix, { ...ready, run_id: "local-00000000-0000-0000-0000-000000000000" })).toMatchObject({ ok: false, reason: expect.stringContaining("another run") });
    expect(planEraAction(fix, { ...ready, head: "1a2b3c4d" + "0".repeat(32) })).toMatchObject({ ok: false, reason: expect.stringContaining("now at 1a2b3c4d") });
    expect(planEraAction(fix, { ...ready, revisions_used: 2 })).toMatchObject({ ok: false, reason: expect.stringContaining("No revision left") });
    expect(planEraAction(fix, { ...ready, phase: "checking" })).toMatchObject({ ok: false, reason: expect.stringContaining("running its checks") });
    expect(planEraAction(fix, { ...ready, phase: "merged" })).toMatchObject({ ok: false, reason: "The session is merged; it can't go back to Dev now." });
    expect(planEraAction(fix, { ...ready, activeCommand: "merge" })).toMatchObject({ ok: false, reason: expect.stringContaining("busy") });
  });

  it("restart: back to Ready, criteria first, then discard, then Start; a closed run is not discarded again", () => {
    const restart = parse(block("do: restart\ncriteria:\n- ERA sets an event's location.\n- Undo never changes the event's time."));
    expect(planEraAction(restart, ready)).toEqual({ ok: true, kind: "restart", stage: "Ready",
      changes: { added: ["Undo never changes the event's time."], removed: [] },
      sentence: "Back to Ready: HUB-117's criteria change (1 added), this run is discarded (its patch is kept), Start opens for a new session.",
      steps: [
        { type: "set-acceptance", campaign: "Hub & ERA", id: "HUB-117", expected: ["ERA sets an event's location."],
          lines: ["ERA sets an event's location.", "Undo never changes the event's time."] },
        { type: "discard" }, { type: "start" }] });
    expect(planEraAction(parse(block("do: restart")), { ...ready, phase: "failed" })).toMatchObject({ ok: true,
      sentence: "Back to Ready: Start opens for a new session.", steps: [{ type: "start" }] });
    expect(planEraAction(restart, { ...ready, phase: "building" })).toMatchObject({ ok: false, reason: expect.stringContaining("Stop it first") });
  });

  it("later: files the points in the Inbox without touching the run", () => {
    const plan = planEraAction(parse(block("do: later\n- Show the place on the event card.")), ready);
    expect(plan).toEqual({ ok: true, kind: "later", stage: "Inbox", sentence: "Adds 1 follow-up to the PM Inbox. This run stays where it is.",
      steps: [{ type: "inbox", line: "- [ ] HUB-117 follow-up: Show the place on the event card. _(ERA, HUB-117, run a03860bb)_" }] });
  });

  it("PM's own form builds the same actions without a pasted block", () => {
    const base = { run: RUN, candidate: "0ca019b9", points: [] as string[], criteria: [] as string[] };
    expect(checkAction({ ...base, kind: "criteria", criteria: ["A.", "B."] })).toBeNull();
    expect(checkAction({ ...base, kind: "criteria" })).toContain("complete new criteria");
    expect(planEraAction({ ...base, kind: "fix", points: ["The test steps don't cover: undo. Add a test step and a test for it."] }, ready))
      .toMatchObject({ ok: true, stage: "Dev" });
  });
});

describe("setAcceptance", () => {
  const book = [
    "## Acceptance Criteria Index", "", "### HUB-117", "", "**Outcome:** ERA sets places.",
    "- **Acceptance:** One", "  continued.", "- **Comment:** Places.", "- **Acceptance:** Two.", "", "### HUB-116", "- **Acceptance:** Other.", "",
  ].join("\n");

  it("replaces the item's Acceptance lines in place and touches nothing else", () => {
    expect(setAcceptance(book, "HUB-117", ["One continued.", "Two."], ["One continued.", "Three  spaced."])).toEqual({ ok: true, raw: [
      "## Acceptance Criteria Index", "", "### HUB-117", "", "**Outcome:** ERA sets places.",
      "- **Acceptance:** One continued.", "- **Acceptance:** Three spaced.", "- **Comment:** Places.", "", "### HUB-116", "- **Acceptance:** Other.", "",
    ].join("\n") });
  });

  it("keeps CRLF line endings", () => {
    const result = setAcceptance(book.replace(/\n/g, "\r\n"), "HUB-117", ["One continued.", "Two."], ["Two."]);
    expect(result.ok && result.raw.split("\r\n").includes("- **Acceptance:** Two.")).toBe(true);
    expect(result.ok && /[^\r]\n/.test(result.raw)).toBe(false);
  });

  it("refuses criteria that changed since the run read them, a missing section and bad lines", () => {
    expect(setAcceptance(book, "HUB-117", ["One continued."], ["x"])).toEqual({ ok: false, reason: "HUB-117's criteria changed since this run started. Reload and try again." });
    expect(setAcceptance(book, "HUB-999", [], ["x"])).toEqual({ ok: false, reason: "no ### HUB-999 section" });
    expect(setAcceptance("### HUB-1\n**Outcome:** x\n", "HUB-1", [], ["x"])).toEqual({ ok: false, reason: "HUB-1 has no Acceptance line" });
    expect(setAcceptance(book, "HUB-117", ["One continued.", "Two."], [])).toMatchObject({ ok: false });
    expect(setAcceptance(book, "HUB-117", ["One continued.", "Two."], ["# heading"])).toMatchObject({ ok: false });
    expect(setAcceptance(book, "../x", [], ["a"])).toMatchObject({ ok: false, reason: "invalid item id" });
  });
});

describe("Send back on the run and UAT pages", () => {
  afterEach(() => vi.unstubAllGlobals());
  const render = () => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(EraAction, { run: ready as unknown as LocalRunView })));

  it("offers Paste from ERA and Criteria aren't right on the laptop's own browser only", () => {
    setTransport({ capabilities: { kind: "local" } } as never);
    vi.stubGlobal("location", { origin: "http://127.0.0.1:4317" });
    const html = render();
    expect(html).toContain(">Paste from ERA</button>");
    expect(html).toContain(">Criteria aren&#x27;t right</button>");
    vi.stubGlobal("location", { origin: "http://pm.tailnet.ts.net" });
    expect(render()).toBe("");
  });
});
