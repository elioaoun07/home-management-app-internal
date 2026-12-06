// scripts/pm/mutations.mjs
// Pure, unit-testable helpers for mutating PM markdown + filenames.
// `scanCheckboxes` is the SINGLE canonical checkbox parser — its source is also
// injected verbatim into the browser client (see ui.mjs) so client ordinals and
// server ordinals can never drift. Keep it import-free and `.toString()`-safe.

import { isAbsolute, relative, resolve } from "node:path";
import { scanCheckboxes } from "./shared/md-scan.mjs";
import { acceptanceBlocks } from "../delivery-v2/era-action.mjs";

// The implementation now lives in shared/md-scan.mjs; ui.mjs inlines that
// complete module for the temporary legacy surface instead of using toString().
export { scanCheckboxes } from "./shared/md-scan.mjs";

/**
 * Canonical, fence- and frontmatter-aware scan of real checkboxes (`[ ]`/`[x]`).
 * Skip-tag rows (`` `[tag]` ``) are intentionally NOT included — they aren't toggleable.
 * Returns [{ line, state }] in document order with ABSOLUTE 0-based line indices.
 * IMPORTANT: must stay byte-identical in behavior to the renderer's list parser.
 */
/**
 * Flip the cbidx-th checkbox between `[ ]` and `[x]`.
 * @returns {{ok:true, raw, line, state}} | {{ok:false, reason}}
 */
export function toggleCheckbox(raw, cbidx, expectState) {
  var boxes = scanCheckboxes(raw);
  if (cbidx == null || cbidx < 0 || cbidx >= boxes.length) {
    return { ok: false, reason: "out-of-range" };
  }
  var target = boxes[cbidx];
  if (expectState && target.state !== expectState) {
    return { ok: false, reason: "drift" };
  }
  var lines = String(raw).split("\n");
  var m = lines[target.line].match(/^(\s*(?:[-*]|\d+\.)\s+\[)([ xX])(\].*)$/);
  if (!m) return { ok: false, reason: "not-a-checkbox" };
  var cur = /x/i.test(m[2]) ? "done" : "open";
  var nextChar = cur === "done" ? " " : "x";
  lines[target.line] = m[1] + nextChar + m[3];
  return {
    ok: true,
    raw: lines.join("\n"),
    line: target.line,
    state: cur === "done" ? "open" : "done",
  };
}

/** Strip a leading `N - ` numeric prefix from a basename/stem. */
export function stripNumPrefix(name) {
  return String(name).replace(/^(\d+)\s*-+\s*/, "");
}

/** True when a basename starts with a `N - ` numeric prefix. */
export function isNumbered(name) {
  return /^(\d+)\s*-+\s*/.test(String(name));
}

/** Next free integer prefix for a numbered folder, given its current basenames. */
export function nextPrefix(existingBasenames) {
  var max = 0;
  (existingBasenames || []).forEach(function (b) {
    var m = String(b).match(/^(\d+)\s*-+\s*/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return max + 1;
}

/**
 * Given the desired order of numbered .md basenames, compute the rename ops
 * needed to renumber their prefixes to 1..N. Returns [{from, to}] (changed only).
 */
export function computeRenumber(orderedBasenames) {
  var ops = [];
  (orderedBasenames || []).forEach(function (from, idx) {
    var stem = String(from).replace(/\.md$/i, "");
    var title = stripNumPrefix(stem);
    var to = idx + 1 + " - " + title + ".md";
    if (to !== from) ops.push({ from: from, to: to });
  });
  return ops;
}

/** Remove characters illegal in filenames; trim leading dots / trailing dots+spaces. */
export function sanitizeBaseName(name) {
  var n = String(name == null ? "" : name)
    .replace(/[\/\\]/g, "")
    .replace(/[\x00-\x1f<>:"|?*]/g, "")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "");
  return n;
}

/**
 * Resolve `relPath` against `rootDir` and guarantee it stays inside it.
 * Throws on path traversal. Returns the absolute path.
 */
export function resolveInside(rootDir, relPath) {
  var clean = String(relPath == null ? "" : relPath).replace(/\\/g, "/");
  var abs = resolve(rootDir, clean);
  var rel = relative(rootDir, abs);
  if (rel !== "" && (rel.startsWith("..") || isAbsolute(rel))) {
    throw new Error("Path escapes PM directory: " + relPath);
  }
  return abs;
}

/** Markdown stub for a freshly created note. */
export function fileStub(title) {
  var today = new Date().toISOString().slice(0, 10);
  return (
    "---\ncreated: " +
    today +
    "\nupdated: " +
    today +
    "\ntype: note\nstatus: active\n---\n\n# " +
    title +
    "\n\n"
  );
}

/**
 * Insert `line` at the end of the first section whose heading matches `headingRe`.
 * Falls back to appending at end-of-file. Returns the new raw text.
 */
export function appendUnderHeading(raw, headingRe, line) {
  var lines = String(raw).split("\n");
  var hIdx = -1,
    hLevel = 0;
  for (var i = 0; i < lines.length; i++) {
    var hm = lines[i].match(/^(#{1,6})\s+/);
    if (hm && headingRe.test(lines[i])) {
      hIdx = i;
      hLevel = hm[1].length;
      break;
    }
  }
  if (hIdx === -1) {
    var trimmed = String(raw).replace(/\s*$/, "");
    return trimmed + "\n" + line + "\n";
  }
  var end = lines.length;
  for (var j = hIdx + 1; j < lines.length; j++) {
    var hm2 = lines[j].match(/^(#{1,6})\s+/);
    if (hm2 && hm2[1].length <= hLevel) {
      end = j;
      break;
    }
  }
  var insertAt = end;
  while (insertAt > hIdx + 1 && /^\s*$/.test(lines[insertAt - 1])) insertAt--;
  lines.splice(insertAt, 0, line);
  return lines.join("\n");
}

/**
 * Move one Markdown checkbox line into another heading in the same file.
 *
 * `expectedLine` is the optimistic-concurrency token used by the live PM
 * server: if an external edit changed the selected row after the UI loaded,
 * the operation returns a conflict instead of moving the wrong task.
 */
export function moveCheckboxUnderHeading(raw, cbidx, heading, expectedLine) {
  var source = String(raw);
  var boxes = scanCheckboxes(source);
  var target = boxes[cbidx];
  if (!target) return { ok: false, reason: "out-of-range" };

  var lines = source.split("\n");
  var line = lines[target.line];
  if (expectedLine != null && line !== expectedLine) {
    return { ok: false, reason: "stale-line" };
  }

  var fromHeading = "Other";
  for (var i = target.line - 1; i >= 0; i--) {
    var match = lines[i].match(/^#{1,6}\s+(.+?)\s*$/);
    if (match) {
      fromHeading = match[1];
      break;
    }
  }

  lines.splice(target.line, 1);
  var without = lines.join("\n");
  var escaped = String(heading).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var headingRe = new RegExp("^#{1,6}\\s+" + escaped + "\\s*$", "im");
  if (!headingRe.test(without)) return { ok: false, reason: "heading-not-found" };

  return {
    ok: true,
    raw: appendUnderHeading(without, headingRe, line),
    line,
    fromHeading,
    toHeading: String(heading),
  };
}

/**
 * DLV-189: set one item's Acceptance lines in its `### <ID>` section, from UAT.
 * `expected` is the list the run started from: when the file no longer has it,
 * someone else changed the criteria and nothing is written. The new lines take
 * the place of the first Acceptance line; Outcome, Comment and every other line
 * stay. Keeps the file's line endings.
 * @param {string} raw @param {string} id @param {string[]} expected @param {string[]} lines
 * @returns {{ ok: true, raw: string } | { ok: false, reason: string }}
 */
export function setAcceptance(raw, id, expected, lines) {
  if (!/^[A-Z][A-Z0-9]*-\d+$/u.test(String(id))) return { ok: false, reason: "invalid item id" };
  const clean = (Array.isArray(lines) ? lines : []).map((line) => String(line ?? "").replace(/\s+/gu, " ").trim());
  if (!clean.length || clean.length > 12 || clean.some((line) => !line || line.length > 500 || /^#/u.test(line)))
    return { ok: false, reason: "one to twelve single-line criteria" };
  const crlf = String(raw).includes("\r\n");
  const rows = String(raw).replace(/\r\n/gu, "\n").split("\n");
  const heading = new RegExp(String.raw`^###\s+${id}\s*$`, "u");
  const start = rows.findIndex((row) => heading.test(row));
  if (start < 0) return { ok: false, reason: `no ### ${id} section` };
  let end = rows.length;
  for (let i = start + 1; i < rows.length; i++) if (/^#{1,3}\s/u.test(rows[i])) { end = i; break; }
  const blocks = acceptanceBlocks(rows.slice(start + 1, end)).map((block) => ({ ...block, start: block.start + start + 1, end: block.end + start + 1 }));
  if (!blocks.length) return { ok: false, reason: `${id} has no Acceptance line` };
  const was = (Array.isArray(expected) ? expected : []).map((line) => String(line ?? "").replace(/\s+/gu, " ").trim());
  if (was.length !== blocks.length || was.some((line, i) => line !== blocks[i].text))
    return { ok: false, reason: `${id}'s criteria changed since this run started. Reload and try again.` };
  const prefix = blocks[0].bulleted ? "- " : "";
  for (const block of [...blocks].reverse()) rows.splice(block.start, block.end - block.start);
  rows.splice(blocks[0].start, 0, ...clean.map((line) => `${prefix}**Acceptance:** ${line}`));
  const out = rows.join("\n");
  return { ok: true, raw: crlf ? out.replace(/\n/gu, "\r\n") : out };
}
