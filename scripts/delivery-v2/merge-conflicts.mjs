// scripts/delivery-v2/merge-conflicts.mjs
// DLV-195: the lines both sides changed, one decision each.
//
// When Merge combines a signed-off run with main (or with the owner's uncommitted edits), Git
// keeps every line only one side changed. Where both sides changed the same lines it writes a
// diff3 conflict: left (main, or "your edit"), base (where both started) and right (the run).
// The run's agent proposes a combination; the owner confirms one choice per conflict, usually
// the one ERA Steward recommends:
//
//   ERA ACTION
//   run: local-a03860bb-37c8-48fb-8b23-fd9c2fe2a21a
//   candidate: 6d0993ef
//   do: merge
//   - src/app/api/items/[id]/route.ts #1: left then right
//   - ERA Notes/…/_index.md #2: merged
//
// Pure: no fs, no clock. Shared by the supervisor, the PM page and the tests.

/** left: main or your edit · right: the run · both orders · merged: as the agent combined them. */
export const MERGE_CHOICES = Object.freeze(["left", "right", "left-right", "right-left", "merged"]);
const CHOICE_WORDS = new Map([
  ["left", "left"], ["keep left", "left"], ["yours", "left"], ["your edit", "left"], ["main", "left"],
  ["right", "right"], ["keep right", "right"], ["the run", "right"], ["run", "right"], ["theirs", "right"],
  ["left then right", "left-right"], ["left-right", "left-right"], ["left+right", "left-right"], ["left to right", "left-right"], ["both", "left-right"],
  ["right then left", "right-left"], ["right-left", "right-left"], ["right+left", "right-left"], ["right to left", "right-left"],
  ["merged", "merged"], ["as merged", "merged"], ["keep merged", "merged"], ["ai", "merged"], ["as combined", "merged"],
]);

const START = /^<{7}(?: |\r?\n|$)/u, BASE = /^\|{7}(?: |\r?\n|$)/u, SPLIT = /^={7}\r?\n?$/u, END = /^>{7}(?: |\r?\n|$)/u;

/**
 * A diff3 file → the text around the conflicts and the conflicts themselves, in order:
 * fixed[0] hunk[0] fixed[1] … hunk[n-1] fixed[n]. `line` is where the hunk starts in the left file.
 * @param {string} text
 * @returns {{ fixed: string[], hunks: { left: string, base: string, right: string, line: number }[] }}
 */
export function parseConflicts(text) {
  const lines = String(text).split(/(?<=\n)/u);
  const fixed = [""], hunks = [];
  let line = 1;
  for (let i = 0; i < lines.length; i++) {
    if (!START.test(lines[i])) { fixed[fixed.length - 1] += lines[i]; line++; continue; }
    const hunk = { left: "", base: "", right: "", line };
    let mode = "left";
    for (i++; i < lines.length; i++) {
      const row = lines[i];
      if (mode === "left" && BASE.test(row)) { mode = "base"; continue; }
      if (mode === "base" && SPLIT.test(row)) { mode = "right"; continue; }
      if (mode === "right" && END.test(row)) break;
      hunk[mode] += row;
    }
    if (i >= lines.length || mode !== "right") throw new Error("An unterminated conflict");
    line += hunk.left.split(/(?<=\n)/u).filter(Boolean).length;
    hunks.push(hunk);
    fixed.push("");
  }
  return { fixed, hunks };
}

/**
 * What the agent put in place of each conflict, read back from its whole-file result. The text
 * around the conflicts must be unchanged and in order; otherwise null (the agent's version is
 * then only offered for the whole file).
 * @param {{ fixed: string[] }} parsed @param {string} resolved
 * @returns {string[] | null}
 */
export function alignResolution(parsed, resolved) {
  const { fixed, hunks = [] } = parsed;
  if (fixed.length < 2 || !resolved.startsWith(fixed[0])) return null;
  // Every way the unchanged text can sit in the result (bounded). Short repeated text such as "}"
  // can sit in more than one place; the reading closest to each conflict's own lines wins.
  let budget = 20_000;
  const found = [];
  const from = (k, cursor, taken) => {
    if (found.length >= 64 || budget-- <= 0) return;
    const segment = fixed[k];
    if (k === fixed.length - 1) {
      const at = resolved.length - segment.length;
      if (at >= cursor && resolved.endsWith(segment)) found.push([...taken, resolved.slice(cursor, at)]);
      return;
    }
    if (!segment) return;
    for (let at = resolved.indexOf(segment, cursor); at >= 0 && found.length < 64 && budget > 0; at = resolved.indexOf(segment, at + 1))
      from(k + 1, at + segment.length, [...taken, resolved.slice(cursor, at)]);
  };
  from(1, fixed[0].length, []);
  if (found.length <= 1) return found[0] ?? null;
  const linesOf = text => String(text).split("\n").map(line => line.trim()).filter(Boolean);
  const score = texts => texts.reduce((sum, text, i) => {
    const own = new Set([...linesOf(hunks[i]?.left ?? ""), ...linesOf(hunks[i]?.right ?? "")]);
    return sum + linesOf(text).filter(line => own.has(line)).length - linesOf(text).filter(line => !own.has(line)).length;
  }, 0);
  const ranked = found.map(texts => ({ texts, score: score(texts) })).sort((a, b) => b.score - a.score);
  return ranked[0].score === ranked[1].score ? null : ranked[0].texts;
}

/** The text one choice gives a conflict. */
export function pickText(hunk, choice, merged = null) {
  if (choice === "left") return hunk.left;
  if (choice === "right") return hunk.right;
  if (choice === "left-right") return hunk.left + hunk.right;
  if (choice === "right-left") return hunk.right + hunk.left;
  if (choice === "merged" && typeof merged === "string") return merged;
  throw new Error("No combined version for this conflict");
}

/** The whole file from one text per conflict. */
export function composeResolution(parsed, texts) {
  if (texts.length !== parsed.hunks.length) throw new Error("One choice per conflict");
  return parsed.fixed[0] + texts.map((text, i) => text + parsed.fixed[i + 1]).join("");
}

/** `main:path#1` — one conflict of one file on one side. */
export const conflictKey = (side, path, n) => `${side}:${path}#${n}`;

/**
 * The picks of a pasted `do: merge` block: `- <path> #<n>: <choice>` per line.
 * @param {string} text
 * @returns {{ ok: true, run: string, candidate: string | null, picks: { path: string, n: number, choice: string }[] } | { ok: false, error: string }}
 */
export function parseMergePicks(text) {
  const lines = String(text ?? "").replace(/\r\n?/gu, "\n").split("\n").map(line => line.replace(/^\s*>\s?/u, "").replace(/\*\*/gu, "").trim());
  const start = lines.findIndex(line => /^(?:`{3,}\w*\s*)?ERA ACTION\b/iu.test(line));
  if (start < 0) return { ok: false, error: "No ERA ACTION block found. Copy the whole block from ERA." };
  let run = "", candidate = null, kind = "";
  const picks = [];
  for (const line of lines.slice(start + 1)) {
    if (/^`{3,}/u.test(line)) break;
    const key = /^(run|candidate|do)\s*:\s*(.*)$/iu.exec(line);
    if (key) {
      const name = key[1].toLowerCase(), value = key[2].trim().toLowerCase();
      if (name === "run") run = value; else if (name === "candidate") candidate = value || null; else kind = value;
      continue;
    }
    const item = /^(?:[-*•–]|\d{1,2}[.)])\s+(.+?)\s*#\s*(\d{1,4})\s*[:=—–-]\s*(.+)$/u.exec(line);
    if (!item) continue;
    const choice = CHOICE_WORDS.get(item[3].toLowerCase().replace(/[.!"]/gu, "").replace(/\s+/gu, " ").trim());
    if (!choice) return { ok: false, error: `Unknown choice "${item[3]}". Use left, right, left then right, right then left or merged.` };
    picks.push({ path: item[1].replace(/^`|`$/gu, "").trim(), n: Number(item[2]), choice });
  }
  if (kind !== "merge") return { ok: false, error: "This block is not do: merge." };
  if (!/^local-[0-9a-f-]{36}$/u.test(run)) return { ok: false, error: "The block has no valid run (local-…)." };
  if (!picks.length) return { ok: false, error: "List one line per conflict: path #n: choice." };
  return { ok: true, run, candidate, picks };
}
