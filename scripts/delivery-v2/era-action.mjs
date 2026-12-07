// scripts/delivery-v2/era-action.mjs
// DLV-188 / DLV-189: what the owner sends back from UAT, and where it goes.
//
// The delivery workflow, in the owner's terms:
//
//   Ready ──Start──▶ Dev ──checks, AI check──▶ UAT ──sign off──▶ Merge ▶ Commit ▶ Push
//                    ▲                          │
//                    ├──── fix ─────────────────┤  a step failed, a defect, a test step missing
//          Spec ─────┴──── criteria ────────────┤  the criteria are missing or wrong
//   Ready ◀──────────────── restart ────────────┤  this session cannot succeed
//   Inbox ◀──────────────── later ──────────────┘  real, but not this item
//
// ERA Steward writes the decision as a block; the owner pastes it, or builds the
// same action from PM's own form. This module is the whole contract, pure and
// shared by the PM pages and the tests: no fs, no network, no clock.
//
//   ERA ACTION
//   run: local-a03860bb-37c8-48fb-8b23-fd9c2fe2a21a
//   candidate: 0ca019b9
//   do: criteria
//   criteria:
//   - <the complete new list of the item's Acceptance lines>
//   - Picking an event from "Which one?" never changes its time.
//   note: Why the criteria change, for the builder.
//
// Every step is re-checked by the server route that performs it (expected head,
// phase, revision budget, the criteria the run started from). Planning here only
// spares the owner a refused tap.

export const ERA_ACTION_KINDS = Object.freeze(["fix", "criteria", "restart", "later"]);
export const ERA_ACTION_LIMITS = Object.freeze({ points: 8, point: 600, note: 4000, criteria: 12, criterion: 500, later: 3 });

const RUN = /^local-[0-9a-f-]{36}$/u;
const SHA = /^[0-9a-f]{7,64}$/u;
const KIND_WORDS = new Map([
  ["fix", "fix"], ["fix in this session", "fix"], ["change", "fix"], ["send back", "fix"], ["dev", "fix"],
  ["criteria", "criteria"], ["criteria change", "criteria"], ["change criteria", "criteria"], ["spec", "criteria"],
  ["restart", "restart"], ["new session", "restart"], ["new-session", "restart"], ["start over", "restart"],
  ["later", "later"], ["follow-up", "later"], ["follow up", "later"], ["followup", "later"],
]);
const WORKING = new Set(["preparing", "building", "checking", "accepting"]);
const CLOSED = new Set(["failed", "cancelled", "stopped", "discarded", "cleaned", "reverted", "shipped"]);
const PHASE_WORDS = {
  preparing: "is preparing", building: "is building", checking: "is running its checks", accepting: "is in its AI check",
  "uat-ready": "is in UAT", "acceptance-paused": "is paused before UAT", merged: "is merged",
  committed: "is committed", "push-pending": "is pushing", "refresh-conflict": "has a refresh conflict", "refresh-failed": "failed to refresh",
};

/** Straight quotes and plain spaces: chat apps paste typographic ones. */
const plain = (text) => String(text ?? "")
  .replace(/[‘’‛]/gu, "'").replace(/[“”‟]/gu, '"')
  .replace(/[   ]/gu, " ").replace(/\r\n?/gu, "\n");
const oneLine = (text) => String(text ?? "").replace(/\s+/gu, " ").trim();
const bullet = /^\s*(?:[-*•–]|\d{1,2}[.)])\s+(.*)$/u;
const keyLine = /^\s*(run|candidate|do|criteria|note|reason)\s*:\s*(.*)$/iu;
const ACCEPTANCE = /^(-\s+)?\*\*Acceptance:\*\*\s?(.*)$/u;

/**
 * The Acceptance entries of an item section: where each starts and ends (its
 * indented continuation lines included) and its text on one line. Shared by the
 * PM write (mutations.mjs) and the pages, so both read criteria the same way.
 * @param {string[]} rows
 * @returns {{ start: number, end: number, text: string, bulleted: boolean }[]}
 */
export function acceptanceBlocks(rows) {
  const blocks = [];
  for (let i = 0; i < rows.length; i++) {
    const match = ACCEPTANCE.exec(rows[i]);
    if (!match) continue;
    let end = i + 1;
    while (end < rows.length && /^\s+\S/u.test(rows[end])) end++;
    blocks.push({ start: i, end, text: oneLine([match[2], ...rows.slice(i + 1, end)].join(" ")), bulleted: !!match[1] });
    i = end - 1;
  }
  return blocks;
}

/** An item brief's Acceptance lines, in order. */
export const acceptanceOf = (brief) => acceptanceBlocks(String(brief ?? "").replace(/\r\n/gu, "\n").split("\n")).map((block) => block.text);

/** What a new list of criteria adds and drops, compared as single lines. */
export function criteriaChanges(before, after) {
  const was = new Set(before.map(oneLine)), now = new Set(after.map(oneLine));
  return { added: after.map(oneLine).filter((line) => !was.has(line)), removed: before.map(oneLine).filter((line) => !now.has(line)) };
}

/**
 * Parse one pasted block. Text before `ERA ACTION`, Markdown fences and bold
 * markers are ignored; the block ends at its closing fence. One block per paste.
 * @param {string} text
 * @returns {{ ok: true, action: EraAction } | { ok: false, error: string }}
 */
export function parseEraAction(text) {
  const lines = plain(text).split("\n").map((line) => line.replace(/^\s*>\s?/u, "").replace(/\*\*/gu, ""));
  const fence = /^\s*`{3,}/u;
  const starts = lines.map((line, i) => (/^\s*(?:`{3,}\w*\s*)?ERA ACTION\b/iu.test(line) ? i : -1)).filter((i) => i >= 0);
  if (!starts.length) return { ok: false, error: "No ERA ACTION block found. Copy the whole block from ERA." };
  if (starts.length > 1) return { ok: false, error: "Paste one ERA ACTION block at a time." };
  const after = lines.slice(starts[0] + 1);
  const close = after.findIndex((line) => fence.test(line));
  /** @type {Record<string, string>} */
  const keys = {};
  /** @type {string[]} */
  const points = [];
  /** @type {string[]} */
  const criteria = [];
  let section = "points";
  for (const raw of close >= 0 ? after.slice(0, close) : after) {
    const line = raw.trim();
    if (!line) continue;
    const key = keyLine.exec(line);
    if (key) {
      const name = key[1].toLowerCase(), value = key[2].trim();
      if (name === "criteria") { section = "criteria"; if (value) criteria.push(value); continue; }
      if (name === "note" || name === "reason") { section = "points"; if (value) points.push(value); continue; }
      if (keys[name] !== undefined) return { ok: false, error: `The block names "${name}" twice.` };
      keys[name] = value;
      section = "points";
      continue;
    }
    const item = bullet.exec(line);
    const value = (item ? item[1] : line).trim();
    if (!value) continue;
    const list = section === "criteria" ? criteria : points;
    if (!item && list.length) list[list.length - 1] += " " + value;
    else list.push(value);
  }
  // DLV-195: merge picks are confirmed one by one at the Merge station.
  if ((keys.do || "").toLowerCase().replace(/[.!]$/u, "").trim() === "merge")
    return { ok: false, error: "This block is for the Merge station: open Merge and use Paste from ERA there." };
  const action = {
    run: (keys.run || "").toLowerCase(),
    candidate: keys.candidate ? keys.candidate.toLowerCase() : null,
    kind: KIND_WORDS.get((keys.do || "").toLowerCase().replace(/[.!]$/u, "").trim()) || "",
    points, criteria,
  };
  const problem = checkAction(action);
  return problem ? { ok: false, error: problem } : { ok: true, action: /** @type {EraAction} */ (action) };
}

/**
 * @typedef {{ run: string, candidate: string | null, kind: "fix" | "criteria" | "restart" | "later", points: string[], criteria: string[] }} EraAction
 */

/** Shape rules for an action, whether pasted or built from PM's own form. Null when it is sound. */
export function checkAction(action) {
  const L = ERA_ACTION_LIMITS;
  if (!RUN.test(action.run)) return "The block has no valid run (local-…).";
  if (!ERA_ACTION_KINDS.includes(action.kind)) return `"do:" must be fix, criteria, restart or later.`;
  if (action.candidate && !SHA.test(action.candidate)) return "The candidate must be a commit id.";
  if (action.points.length > L.points) return `At most ${L.points} points per block.`;
  if (action.points.some((point) => point.length > L.point)) return `Each point is at most ${L.point} characters.`;
  if (action.criteria.length > L.criteria) return `At most ${L.criteria} criteria.`;
  if (action.criteria.some((line) => !oneLine(line) || line.length > L.criterion)) return `Each criterion is one line of at most ${L.criterion} characters.`;
  if (action.criteria.length && action.kind !== "criteria" && action.kind !== "restart") return "Criteria lines need do: criteria or do: restart.";
  if (action.kind === "criteria" && !action.criteria.length) return "List the item's complete new criteria under criteria:.";
  if ((action.kind === "fix" || action.kind === "later") && !action.points.length) return "List at least one point.";
  if (action.kind === "later" && action.points.length > L.later) return `At most ${L.later} follow-ups per block.`;
  if (notesOf(action.points).length > L.note) return `The points are longer than ${L.note} characters together.`;
  return null;
}

/** The owner's notes as the builder receives them. */
export const notesOf = (points) => points.map((point) => "- " + point).join("\n");

const sameCommit = (prefix, head) => !!prefix && !!head && String(head).toLowerCase().startsWith(prefix);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const changeWords = ({ added, removed }) =>
  [added.length ? `${added.length} added` : null, removed.length ? `${removed.length} removed` : null].filter(Boolean).join(", ");

/**
 * Where an action sends this run, as steps PM performs in order, or why it can't.
 * @param {EraAction} action
 * @param {{ run_id: string, phase: string, head?: string | null, work: { id: string, campaign?: string, brief?: string }, canMessage?: boolean,
 *   revisions_used?: number, revision_limit?: number, activeCommand?: string | null, interrupted?: boolean, parked?: boolean }} run
 */
export function planEraAction(action, run) {
  const refuse = (reason) => ({ ok: false, reason });
  if (action.run !== run.run_id) return refuse("This block is for another run. Open that run and paste it there.");
  if (run.activeCommand) return refuse("PM is busy with this run. Try again in a moment.");
  const id = run.work.id, phase = run.phase, state = PHASE_WORDS[phase] || `is ${phase}`;
  const head = run.head ?? null;
  const stale = () => refuse(`This was written for candidate ${action.candidate}, but the run is now at ${String(head).slice(0, 8)}. Ask ERA to check again.`);
  const inUat = phase === "uat-ready" || phase === "acceptance-paused";
  const budget = () => {
    const limit = run.revision_limit ?? 2, used = run.revisions_used ?? 0;
    return used >= limit ? { left: false, text: `No revision left (${used} of ${limit} used). Start over instead.` } : { left: true, text: `revision ${used + 1} of ${limit}` };
  };

  if (action.kind === "later") {
    const tag = ` _(ERA, ${id}, run ${run.run_id.slice(6, 14)})_`;
    const lines = action.points.map((point) => `- [ ] ${id} follow-up: ${oneLine(point)}${tag}`);
    return { ok: true, kind: "later", stage: "Inbox", steps: lines.map((line) => ({ type: "inbox", line })),
      sentence: `Adds ${plural(lines.length, "follow-up")} to the PM Inbox. This run stays where it is.` };
  }

  if (action.kind === "fix") {
    const note = notesOf(action.points);
    if (WORKING.has(phase) && run.canMessage) {
      if (action.candidate && head && !sameCommit(action.candidate, head)) return stale();
      return { ok: true, kind: "fix", stage: "Dev", steps: [{ type: "message", text: "From my review (requirements):\n" + note }],
        sentence: `Tells the builder ${plural(action.points.length, "point")} while it works.` };
    }
    if (inUat) {
      if (!action.candidate) return refuse("The block has no candidate. Ask ERA for the block again.");
      if (!sameCommit(action.candidate, head)) return stale();
      const left = budget();
      if (!left.left) return refuse(left.text);
      return { ok: true, kind: "fix", stage: "Dev", steps: [{ type: "request-changes", note, expected_head: head, criteria: false }],
        sentence: `Back to Dev with ${plural(action.points.length, "point")}: ${left.text}, together with any Fail results. You test the next candidate.` };
    }
    if (WORKING.has(phase)) return refuse(`The session ${state} and can't take a message now. Try again when it reaches UAT.`);
    return refuse(`The session ${state}; it can't go back to Dev now.`);
  }

  const before = acceptanceOf(run.work.brief);
  const changes = action.criteria.length ? criteriaChanges(before, action.criteria) : { added: [], removed: [] };
  const changed = changes.added.length + changes.removed.length > 0 || (action.criteria.length > 0 && action.criteria.length !== before.length);
  const setCriteria = () => ({ type: "set-acceptance", campaign: run.work.campaign, id, expected: before, lines: action.criteria.map(oneLine) });

  if (action.kind === "criteria") {
    if (!inUat) return refuse(`The session ${state}. Criteria change from UAT; ask ERA again when it gets there.`);
    if (!action.candidate) return refuse("The block has no candidate. Ask ERA for the block again.");
    if (!sameCommit(action.candidate, head)) return stale();
    if (!before.length) return refuse(`PM can't read ${id}'s criteria from this run. Edit them in the Master Book, then start over.`);
    if (!run.work.campaign) return refuse("PM doesn't know this item's campaign, so it can't change its criteria.");
    if (!changed) return refuse("These are the current criteria; nothing changes.");
    const left = budget();
    if (!left.left) return refuse(left.text);
    return { ok: true, kind: "criteria", stage: "Spec", changes,
      steps: [setCriteria(), { type: "request-changes", note: notesOf(action.points), expected_head: head, criteria: true }],
      sentence: `Back to Spec: ${id}'s criteria change (${changeWords(changes)}). Then back to Dev to meet them: ${left.text}. You test the next candidate.` };
  }

  // restart
  if (WORKING.has(phase) && !run.interrupted && !run.parked) return refuse(`The session ${state}. Stop it first, then try again.`);
  const open = !CLOSED.has(phase);
  if (open && action.candidate && head && !sameCommit(action.candidate, head)) return stale();
  const steps = [];
  if (changed) {
    if (!before.length || !run.work.campaign) return refuse(`PM can't change ${id}'s criteria from this run. Edit them in the Master Book, then start over.`);
    steps.push(setCriteria());
  }
  if (open) steps.push({ type: "discard" });
  steps.push({ type: "start" });
  const parts = [
    changed ? `${id}'s criteria change (${changeWords(changes)})` : null,
    open ? "this run is discarded (its patch is kept)" : null,
    "Start opens for a new session",
  ].filter(Boolean);
  return { ok: true, kind: "restart", stage: "Ready", changes, steps, sentence: `Back to Ready: ${parts.join(", ")}.` };
}
