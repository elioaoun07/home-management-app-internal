// The temporary Drive review of one Local session. Git reads touch only the two
// sealed revisions, `main`, and the main checkout's status. It never opens the run
// worktree, worker home, archives or chat, and never publishes raw check output:
// those facts arrive already projected and credential-scanned in `run.evidence`.
// DLV-186: everything a supervisor needs to review the candidate from Drive alone,
// with what it cannot see named in Warnings.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { findSecrets } from "./relay.mjs";

export const REVIEW_FOLDER = "05 - Session Review";
const reviewName = /^(local-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.md$/u;
const gitRevision = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const execGit = promisify(execFile);
const checksum = (body) => createHash("sha256").update(body).digest("hex");
const MAX_FILES = 40;
const FILE_BYTES = 32 * 1024;
const PACKET_BYTES = 240 * 1024;
const CONTEXT_LINES = 5;
const manifestLimit = 300;
const textPath = /\.(?:[cm]?[jt]sx?|css|sql|jsonl?|md|ya?ml|sh|html)$/iu;
const privatePath = /(?:^|\/)(?:\.([^/]*)|node_modules|(?:__)?fixtures(?:__)?|snapshots?|recordings?|credentials?|secrets?|private|generated)(?:\/|$)|(?:credential|secret|private[-_]?key)|[\u0000-\u001f\u007f`<>\\]/iu;
// Agent rules and CI are worth reviewing; every other dot path stays private.
const reviewableDot = /^\.(?:claude|github)\/(?!.*settings\.local)/u;
const isPrivate = path => reviewableDot.test(path) ? privatePath.test(path.replace(reviewableDot, "")) : privatePath.test(path);
const marker = (id, content) => `<!-- era-pm-session-review/v1 ${id} ${checksum(content)} -->\n`;
function owned(body, id) {
  const end = body.indexOf("\n");
  return end > 0 && body.slice(0, end + 1) === marker(id, body.slice(end + 1));
}
const GIT_FLAGS = ["--no-optional-locks", "--no-replace-objects", "--literal-pathspecs"];
const GIT_ENV = { GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
async function git(root, args, progress = () => {}, maxBuffer = 256 * 1024) {
  try {
    return (await execGit("git", [...GIT_FLAGS, ...args], { cwd: root, timeout: 5000, windowsHide: true, maxBuffer, encoding: "utf8",
      env: { ...process.env, ...GIT_ENV } })).stdout;
  } finally { progress(); }
}
const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames"];

// Lower runs first: what a reviewer must not miss when the packet runs out of room.
function priorityOf(path, flagged, named) {
  if (flagged.has(path)) return 0;
  if (/^migrations\/.+\.sql$/u.test(path)) return 1;
  if (/^src\/app\/api\//u.test(path)) return 2;
  if (/^src\/(?:lib|components|contexts|hooks|types)\//u.test(path) || /^\.claude\/|^CLAUDE\.md$/u.test(path)) return 3;
  if (named.has(path)) return 4;
  if (/^tests\/|\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path)) return 7;
  if (/^src\//u.test(path)) return 5;
  if (/^scripts\//u.test(path)) return 6;
  return 8;
}
/** Paths the item brief names, including `dir/{A,B}.tsx` shorthand. */
function namedPaths(brief) {
  const out = new Set();
  for (const [, token] of String(brief || "").matchAll(/`([^`\s]+)`/gu)) {
    const brace = /^(.*)\{([^}]+)\}(.*)$/u.exec(token);
    const expanded = brace ? brace[2].split(",").map(part => brace[1] + part + brace[3]) : [token];
    for (const path of expanded) if (/^[\w.@[\]-]+(?:\/[\w.@[\]-]+)+$/u.test(path)) out.add(path.replace(/:\d+$/u, ""));
  }
  return out;
}

// Added lines a reviewer should look at twice. Hard Rule numbers refer to CLAUDE.md.
const LINE_FLAGS = [
  ["test-skip", "Skipped, focused or todo test", (p, l) => /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(p) && /\b(?:it|test|describe)\.(?:skip|only|todo)\b|\bx(?:it|describe)\(/u.test(l)],
  ["eslint-disable", "eslint-disable comment", (_p, l) => /eslint-disable/u.test(l)],
  ["ts-suppress", "@ts-ignore, @ts-expect-error or `as any`", (_p, l) => /@ts-(?:ignore|expect-error|nocheck)|\bas any\b/u.test(l)],
  ["console", "console.* in client code (Hard Rule 22)", (p, l) => /^src\/(?:components|features|hooks|contexts)\/|^src\/app\/.*page\.tsx$/u.test(p) && !/\.test\./u.test(p) && /\bconsole\.\w+\(/u.test(l)],
  ["raw-fetch", "raw fetch( in src/ (Hard Rule 6: mutations use safeFetch)", (p, l) => /^src\//u.test(p) && !/\.test\./u.test(p) && /(?<![\w.])fetch\(/u.test(l)],
  ["number-input", "type=\"number\" input (Hard Rule 19)", (_p, l) => /type=["']number["']/u.test(l)],
  ["hardcoded-bg", "hardcoded background colour (Hard Rule 10)", (p, l) => /^src\//u.test(p) && /\bbg-\[#/u.test(l)],
  ["service-role", "supabaseAdmin( outside a cron route", (p, l) => /supabaseAdmin\(/u.test(l) && !/^src\/app\/api\/cron\//u.test(p)],
  ["inner-html", "dangerouslySetInnerHTML", (_p, l) => /dangerouslySetInnerHTML/u.test(l)],
];
function fileFlags(files) {
  const flags = [];
  const add = (id, label, paths) => paths.length && flags.push({ id, label, count: paths.length, at: paths.slice(0, 6) });
  const paths = status => files.filter(file => status.includes(file.status)).map(file => file.path);
  const changed = paths("AMD");
  add("migration", "Migration changed: the owner runs the SQL (Hard Rules 24, 26)", changed.filter(path => /^migrations\/\d{4}-\d{2}-\d{2}_.+\.sql$/u.test(path)));
  if (changed.includes("migrations/schema.sql") && !changed.some(path => /^migrations\/\d{4}-/u.test(path)))
    add("schema-only", "schema.sql changed without a dated migration (Hard Rule 24)", ["migrations/schema.sql"]);
  add("ui-primitives", "src/components/ui/ changed (Hard Rule 11)", changed.filter(path => path.startsWith("src/components/ui/")));
  add("api-route", "API route changed: every caller of the route is affected, not only this feature", changed.filter(path => /^src\/app\/api\//u.test(path)));
  add("shared-code", "Shared code changed (src/lib, src/components, src/contexts, src/hooks)", changed.filter(path => /^src\/(?:lib|components|contexts|hooks)\//u.test(path)));
  add("dependencies", "Dependencies changed", changed.filter(path => /^(?:package\.json|pnpm-lock\.yaml)$/u.test(path)));
  add("agent-rules", "Agent rules changed (CLAUDE.md or .claude/)", changed.filter(path => /^CLAUDE\.md$|^\.claude\//u.test(path)));
  add("test-deleted", "Test file deleted", paths("D").filter(path => /^tests\/|\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path)));
  return flags;
}
function lineFlags(patch) {
  const hits = new Map();
  let path = null, next = 0;
  for (const text of patch.split("\n")) {
    if (text.startsWith("+++ ")) { path = text.startsWith("+++ b/") ? text.slice(6) : null; continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(text);
    if (hunk) { next = Number(hunk[1]); continue; }
    if (!path || isPrivate(path)) continue;
    if (text.startsWith("+")) {
      for (const [id, label, test] of LINE_FLAGS) {
        if (!test(path, text.slice(1))) continue;
        const entry = hits.get(id) || { id, label, count: 0, at: [] };
        entry.count++;
        if (entry.at.length < 6) entry.at.push(`${path}:${next}`);
        hits.set(id, entry);
      }
      next++;
    } else if (!text.startsWith("-")) next++;
  }
  return [...hits.values()];
}

/** The item's own Gym cases at the candidate, with the fast-path result the recorded test run printed. */
async function gymCases(root, base, head, workId, gym, progress) {
  if (!/^[A-Z]{1,5}-?\d+/u.test(workId || "")) return null;
  const listed = (await git(root, ["ls-tree", "-r", "--name-only", head, "--", "tests/era-gym"], progress)).split("\n").filter(path => path.endsWith(".jsonl"));
  const cases = [];
  for (const path of listed) {
    const read = async rev => { try { return await git(root, ["show", `${rev}:${path}`], progress, 4 * 1024 * 1024); } catch { return ""; } };
    const before = new Set((await read(base)).split("\n").map(text => { try { return JSON.parse(text).id; } catch { return null; } }).filter(Boolean));
    for (const text of (await read(head)).split("\n")) {
      let row;
      try { row = JSON.parse(text); } catch { continue; }
      if (row?.source !== workId) continue;
      const missed = gym?.misses?.find(miss => miss.id === row.id);
      cases.push({ id: String(row.id).slice(0, 80), file: path, added: !before.has(row.id), turns: (row.turns || []).map(turn => String(turn).slice(0, 200)),
        expect: JSON.stringify(row.expect ?? {}).slice(0, 240),
        result: !gym ? "not run" : missed ? `miss → ${missed.outcome}` : gym.complete ? "pass" : "unknown (output trimmed)" });
    }
  }
  return cases.slice(0, 40);
}

/** Everything Git says about the candidate. Cached per base, head and item. */
async function analyze(root, run, env, progress) {
  const { base, head } = run.evidence;
  if (!gitRevision.test(base || "") || !gitRevision.test(head || "")) return { pending: true, files: [] };
  let raw, numstat;
  try {
    raw = await git(root, [...DIFF, "--raw", "-z", base, head]);
    numstat = await git(root, [...DIFF, "--numstat", "-z", base, head]);
  } catch { return { unavailable: true, files: [] }; }
  const counts = new Map();
  const numFields = numstat.split("\0");
  for (let i = 0; i + 1 < numFields.length; i++) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/u.exec(numFields[i]);
    if (match) counts.set(match[3], { added: match[1] === "-" ? null : Number(match[1]), removed: match[2] === "-" ? null : Number(match[2]) });
  }
  const fields = raw.split("\0");
  const files = [];
  let hidden = 0;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, before, after, status] = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/u.exec(fields[i]) || [];
    const path = fields[i + 1];
    if (!status || isPrivate(path) || findSecrets(path, env).length || files.length >= manifestLimit) { hidden++; continue; }
    const regular = [before, after].every(mode => ["000000", "100644", "100755"].includes(mode));
    files.push({ path, status, regular, ...(counts.get(path) || { added: null, removed: null }) });
  }
  const flagged = new Set((run.evidence.risk?.flagged || []).map(entry => entry.path));
  const named = namedPaths(run.evidence.work?.brief);
  const ordered = files.map((file, index) => ({ file, index, priority: priorityOf(file.path, flagged, named) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index).map(entry => entry.file);
  const patches = [], omitted = [];
  let bytes = 0, attempted = 0, retry = false;
  for (const file of ordered) {
    let reason = "";
    if (!textPath.test(file.path) || !file.regular) reason = "not a text file";
    else if (file.status === "D") reason = "deleted";
    else if (attempted >= MAX_FILES || bytes >= PACKET_BYTES) reason = "packet limit";
    else {
      attempted++;
      try {
        const patch = await git(root, [...DIFF, `--unified=${CONTEXT_LINES}`, base, head, "--", file.path], progress, FILE_BYTES);
        const size = Buffer.byteLength(patch);
        if (findSecrets(patch, env).length || /(?:^Binary files |\u0000|�)/mu.test(patch)) reason = "content withheld by the credential scan";
        else if (bytes + size > PACKET_BYTES) reason = "packet limit";
        else {
          bytes += size;
          // Indentation keeps candidate-authored Markdown inert in the review.
          patches.push(`### ${file.path}\n\n` + patch.trimEnd().split("\n").map(text => "    " + text).join("\n"));
        }
      } catch (error) {
        reason = "over the per-file limit";
        if (error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") retry = true;
      }
    }
    if (reason) omitted.push({ path: file.path, reason });
  }
  let flags = fileFlags(files);
  try { flags = [...flags, ...lineFlags(await git(root, [...DIFF, "--unified=0", base, head], progress, 8 * 1024 * 1024))]; }
  catch { flags.push({ id: "scan-unavailable", label: "Added-line scan unavailable (diff too large)", count: 1, at: [] }); }
  let commits = [];
  try {
    commits = (await git(root, ["log", "--no-color", "--format=%h%x09%s", "--max-count=30", `${base}..${head}`], progress))
      .split("\n").filter(Boolean).map(text => text.slice(0, 200));
  } catch { /* history is a convenience */ }
  const testCheck = (run.evidence.checks || []).find(check => check.name === "test");
  let cases = null, known = null, knownFrom = null;
  try { cases = await gymCases(root, base, head, run.work_id, testCheck?.gym, progress); } catch { cases = null; }
  // HUB-126's accepted misses: the candidate's own list, else the main checkout's.
  try { known = JSON.parse(await git(root, ["show", `${head}:${KNOWN_MISSES}`], progress)).B; knownFrom = "candidate"; }
  catch {
    try { known = JSON.parse(readFileSync(join(root, KNOWN_MISSES), "utf8")).B; knownFrom = "main checkout"; } catch { known = null; }
  }
  return { cacheable: !retry, files, hidden, patches, omitted, flags, commits, cases,
    known: Array.isArray(known) ? { ids: known.map(String), from: knownFrom } : null };
}
const KNOWN_MISSES = "tests/era-gym/known-misses.json";

/** How the candidate sits against main now: drift since its base, and uncommitted main edits in its files. */
async function position(root, base, paths, progress) {
  const out = { main: null, ahead: null, overlap: [], uncommitted: [] };
  if (!gitRevision.test(base || "")) return out;
  try {
    out.main = (await git(root, ["rev-parse", "--verify", "refs/heads/main"], progress)).trim();
    if (out.main && out.main !== base) {
      out.ahead = Number((await git(root, ["rev-list", "--count", `${base}..${out.main}`], progress)).trim());
      const moved = new Set((await git(root, [...DIFF, "--name-only", "-z", base, out.main], progress)).split("\0").filter(Boolean));
      out.overlap = paths.filter(path => moved.has(path));
    } else out.ahead = 0;
  } catch { /* drift is a convenience */ }
  try {
    const status = (await git(root, ["status", "--porcelain", "-z", "--untracked-files=all"], progress)).split("\0").filter(Boolean).map(entry => entry.slice(3));
    out.uncommitted = paths.filter(path => status.includes(path));
  } catch { /* the merge plan re-checks */ }
  return out;
}

const n = value => value ?? "?";
const md = (value, max = 400) => String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, max);
const quote = text => String(text || "").split("\n").map(row => "> " + row).join("\n");
const indent = text => String(text || "").split("\n").map(row => "    " + row).join("\n");
function checkLine(check) {
  const parts = [`${check.name} · ${check.state}${Number.isInteger(check.exit) ? " · exit " + check.exit : ""}`];
  if (check.duration_s != null) parts.push(`${check.duration_s} s`);
  if (check.reused) parts.push(check.reused === "seal-hook-related" ? "reused from the Seal hook: **related tests only**" : "reused from the Seal hook");
  if (check.scope === "full" && !check.reused) parts.push("full suite");
  if (check.files) parts.push(`files ${n(check.files.passed)} passed${check.files.failed ? " · " + check.files.failed + " failed" : ""}${check.files.skipped ? " · " + check.files.skipped + " skipped" : ""}`);
  if (check.tests) parts.push(`tests ${n(check.tests.passed)} passed${check.tests.failed ? " · " + check.tests.failed + " failed" : ""}${check.tests.skipped ? " · " + check.tests.skipped + " skipped" : ""}`);
  if (check.none_related) parts.push("no related tests");
  if (check.lint) parts.push(`${check.lint.errors} errors · ${check.lint.warnings} warnings`);
  if (check.typescript_errors) parts.push(`${check.typescript_errors} TypeScript errors`);
  return "- " + parts.join(" · ");
}

function warningsOf(run, facts, place) {
  const e = run.evidence, out = [];
  const test = (e.checks || []).find(check => check.name === "test");
  if (!e.head) out.push("No sealed candidate yet: there is nothing to review.");
  if (test?.scope === "related") out.push("Tests covered only files related to the change. The full suite runs when the merge is committed on main.");
  if (test?.tests?.skipped) out.push(`${test.tests.skipped} tests skipped${test.gym?.unrecorded ? ` (Gym replays not recorded: ${test.gym.unrecorded})` : ""}. Skipped is not passed.`);
  for (const check of e.checks || []) if (check.state !== "pass") out.push(`Check ${check.name} is ${check.state}.`);
  if (!test) out.push("No test check recorded.");
  if (test?.gym?.misses?.length) {
    const ids = test.gym.misses.map(miss => miss.id);
    const unexpected = facts.known ? ids.filter(id => !facts.known.ids.includes(id)) : ids;
    if (!facts.known) out.push(`Gym fast path missed ${ids.length} cases and no known-miss list was readable to compare them with.`);
    else if (unexpected.length) out.push(`Gym fast path missed cases outside the known list (${facts.known.from}): ${unexpected.join(", ")}.`);
  }
  if (test?.gym && !test.gym.complete) out.push("The Gym report was trimmed from the recorded output, so a passing case cannot be told from a missing line.");
  const missed = (facts.cases || []).filter(entry => entry.result.startsWith("miss"));
  if (missed.length) out.push(`This item's Gym cases missed: ${missed.map(entry => entry.id).join(", ")}.`);
  if (facts.cases && !facts.cases.length && /^HUB-/u.test(run.work_id || "")) out.push("No Gym case names this item as its source.");
  for (const flag of e.risk?.flagged || []) out.push(`Risk flag: ${flag.path} (${flag.domains.join(", ")})${e.risk.reviewed ? "" : ", not yet reviewed"}.`);
  for (const flag of facts.flags || []) out.push(`${flag.label}: ${flag.count}${flag.at.length ? " (" + flag.at.join(", ") + ")" : ""}.`);
  const unseen = (facts.omitted || []).filter(entry => entry.reason !== "deleted");
  if (unseen.length) out.push(`${unseen.length} changed files have no excerpt here: ${unseen.slice(0, 8).map(entry => `${entry.path} (${entry.reason})`).join(", ")}${unseen.length > 8 ? ", …" : ""}. Treat what they do as unseen, not as fine.`);
  if (facts.hidden) out.push(`${facts.hidden} changed path${facts.hidden === 1 ? " is" : "s are"} withheld (private, dot or credential-shaped paths).`);
  if (place.ahead) out.push(`main moved ${place.ahead} commits since this candidate's base${place.overlap.length ? `; ${place.overlap.length} of them touch the same files (${place.overlap.slice(0, 6).join(", ")}), so a refresh may conflict` : ""}.`);
  if (place.uncommitted.length) out.push(`The main checkout has uncommitted edits in this candidate's files (${place.uncommitted.slice(0, 6).join(", ")}); the merge will stop until they are committed or stashed.`);
  for (const other of place.others || []) out.push(`Open run ${other.run_id} (${other.work_id}) changes the same files: ${other.paths.slice(0, 6).join(", ")}.`);
  const open = (e.questions || []).filter(entry => entry.state === "open");
  if (open.length) out.push(`The session is waiting on ${open.length} owner question${open.length === 1 ? "" : "s"}.`);
  if (e.uat?.environment === "local" || (!e.uat && e.head))
    out.push("Owner testing runs on the laptop against the app's normal database (no disposable database until DLV-154): test data is real household data, so test steps need cleanup.");
  if (e.uat?.scenarios?.some(scenario => !scenario.cleanup)) out.push("Some UAT scenarios have no cleanup step.");
  return out;
}

function renderReview(run, facts, place, env) {
  const e = run.evidence;
  const lines = [`# ${run.work_id} · ${run.title}`, "", `Run ${run.run_id}`, `Recorded phase: ${run.phase}`,
    `Run updated: ${run.updated_at}`, `Base: ${e.base || "pending"}`, `Candidate: ${e.head || "pending"}`];
  if (run.settings) lines.push(`Builder: ${run.settings.executor || "?"} · ${run.settings.model || "?"}${run.settings.effort ? " · effort " + run.settings.effort : ""}${run.branch ? " · branch " + run.branch : ""}`);
  if (e.attempt && e.attempt.of > 1) lines.push(`Attempt ${e.attempt.n} of ${e.attempt.of} for ${run.work_id}`);
  if (run.attention) lines.push(`Now: ${run.attention.state} · ${run.attention.reason}${run.attention.since ? " · since " + run.attention.since : ""}`);
  for (const blocker of run.blockers) lines.push(`Blocker: ${blocker.kind} · ${blocker.ref}`);
  for (const action of run.ownerActions) lines.push(`Owner action: ${action.label}`);
  lines.push("", "Freshness: compare `generatedAt` in `02 - Delivery Status/status.json`; this file changes only when its content does.");

  const warnings = warningsOf(run, facts, place);
  e.warnings = warnings;
  // DLV-187: the deterministic answer a supervisor relays first.
  const brief = run.brief;
  if (brief) {
    lines.push("", "## Owner brief", "", `**${brief.headline}** · since ${brief.since_local || brief.since || "unknown"} (${brief.time_zone})`,
      `- Needs you: ${brief.needs_you ? "yes" : "no"}${brief.next ? " · " + brief.next : ""}`,
      `- PM next: ${brief.pm_next}`, `- Open in PM (laptop): ${brief.link}`,
      `- Warnings: ${warnings.length}${warnings.length ? " (next section)" : ""}`);
    if (brief.last_activity_local) lines.push(`- Last agent activity: ${brief.last_activity_local}`);
    if (brief.timeline.length) lines.push(`- Timeline: ${brief.timeline.join(" · ")}`);
    lines.push(`- Situation key: ${brief.key} (changes only when this brief's situation changes)`);
  }
  lines.push("", "## Warnings", "", ...(warnings.length ? warnings.map(text => "- " + text) : ["None computed."]));

  const open = (e.questions || []).filter(entry => entry.state === "open");
  if (e.questions?.length || e.owner_messages?.length) {
    lines.push("", "## Questions and owner messages", "");
    for (const entry of e.questions || []) {
      lines.push(`- ${entry.state}${entry.asked_at ? " · asked " + entry.asked_at : ""}${entry.answered_at ? " · answered " + entry.answered_at : ""}`);
      for (const item of entry.questions) lines.push(`  - ${item.header}: ${item.question}${item.options.length ? " — options: " + item.options.join(" / ") : ""}`);
      for (const answer of entry.answers || []) lines.push(`  - Owner answered: ${answer.answer}`);
    }
    for (const message of e.owner_messages || []) lines.push(`- Owner message ${message.at}${message.delivered_at ? " (delivered)" : " (not yet delivered)"}: ${message.text}`);
    if (open.length) lines.push("", "Relay the open question to the owner; only the owner answers it in PM.");
  }

  if (e.work?.brief) lines.push("", "## Item brief (Master Book)", "", `${e.work.campaign} · ${e.work.book}`, "", quote(e.work.brief));

  const s = e.session;
  if (s || e.activity) {
    lines.push("", "## Session", "");
    if (s) {
      lines.push(`- Builder job ${s.status}${s.outcome ? " · " + s.outcome : ""} · ${s.segments} segment${s.segments === 1 ? "" : "s"} · started ${s.started_at || "?"}${s.settled_at ? " · finished " + s.settled_at : ""}`);
      if (s.usage) lines.push(`- Builder usage: ${s.usage.input} input · ${s.usage.cached_input} cached · ${s.usage.cache_creation} cache writes · ${s.usage.output} output tokens · ${s.usage.cost_usd == null ? "cost not reported" : "$" + s.usage.cost_usd + " (provider-reported, not a bill)"}`);
      if (s.native_messages) lines.push(`- Native messages: ${s.native_messages}`);
      if (s.failure) lines.push(`- Failure: ${s.failure}`);
    }
    if (e.reviewer) lines.push(`- AI check reviewer: ${e.reviewer.executor} · ${e.reviewer.model}${e.reviewer.usage?.cost_usd != null ? " · $" + e.reviewer.usage.cost_usd : ""}`);
    if (e.cost_usd != null) lines.push(`- Recorded cost so far: $${e.cost_usd}`);
    if (e.activity) {
      const tools = Object.entries(e.activity.tools).sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(" · ");
      lines.push(`- Agent activity: ${tools || "no tool calls"} · ${e.activity.messages} messages${e.activity.subagent_messages ? " · " + e.activity.subagent_messages + " subagent messages" : ""} · last activity ${e.activity.last_at || "none"}`);
    }
    if (e.runner_active != null) lines.push(`- Runner process attached: ${e.runner_active ? "yes" : "no"}${e.parked ? " · parked on a question" : ""}`);
    if (e.narration?.length) {
      lines.push("", "### Agent narration (the agent's own claims, not evidence)", "");
      for (const entry of e.narration) lines.push(`- ${entry.at} · ${md(entry.text, 400)}`);
    }
    if (s?.final_text) lines.push("", "### Agent's final summary (claims, not evidence)", "", indent(s.final_text));
  }

  lines.push("", "## Recorded host checks", "");
  for (const check of e.checks || []) {
    lines.push(checkLine(check));
    for (const name of check.failed || []) lines.push(`  - FAIL ${name}`);
    for (const text of check.first_errors || []) lines.push(`  - ${text}`);
  }
  if (!e.checks?.length) lines.push("No completed check receipts recorded.");
  const gym = (e.checks || []).find(check => check.gym)?.gym;
  if (gym || facts.cases) {
    lines.push("", "## ERA Gym", "");
    if (gym) {
      lines.push(`Fast path (B) misses: ${gym.miss_count}${gym.complete ? "" : " (report header trimmed from the output)"} · unrecorded replays: ${gym.unrecorded || "none"}${gym.decision ? " · decision " + gym.decision : ""}`);
      if (facts.known) lines.push(`Known-miss list (HUB-126) read from the ${facts.known.from}: ${facts.known.ids.length} cases.`);
      if (gym.misses?.length) lines.push("", ...gym.misses.map(miss => `- ✗ ${miss.id} "${miss.turn}" → ${miss.outcome}${facts.known ? (facts.known.ids.includes(miss.id) ? " · known" : " · **new**") : ""}`));
    } else lines.push("The recorded test run did not include the Gym.");
    if (facts.cases) {
      lines.push("", `### This item's cases (${facts.cases.length})`, "");
      for (const entry of facts.cases) lines.push(`- ${entry.result} · ${entry.id}${entry.added ? " (new)" : ""} · ${entry.turns.map(turn => `"${turn}"`).join(" / ")} · expects ${entry.expect}`);
      if (!facts.cases.length) lines.push("None.");
    }
  }

  if (e.acceptance) {
    const a = e.acceptance;
    lines.push("", "## Acceptance check", "", `${a.state}${a.counts ? ` · ${a.counts.met} met · ${a.counts.missed} missed · ${a.counts.unclear} unclear` : ""}` +
      `${a.head ? " · candidate " + a.head.slice(0, 12) : ""}${a.checked_at ? " · checked " + a.checked_at : ""}${a.error ? " · " + a.error : ""}`,
      "", "The AI check is advice, not a sign-off.");
    if (a.findings?.length) {
      lines.push("", "Not met:");
      for (const entry of a.findings) lines.push(`- ${entry.state} · ${entry.source} · ${entry.text}${entry.evidence.length ? " — " + entry.evidence.join(" · ") : ""}`);
      lines.push("", "All criteria:");
    }
    for (const entry of a.criteria) lines.push(`- ${entry.state} · ${entry.by} · ${entry.source} · ${entry.text}${entry.evidence.length ? " — " + entry.evidence.join(" · ") : ""}`);
  }
  if (e.regression?.length) {
    lines.push("", "## Regression proof", "");
    for (const entry of e.regression) lines.push(`- ${entry.state} · ${entry.test} › ${entry.name} · base ${entry.base.status}${entry.base.message ? " (" + md(entry.base.message, 200) + ")" : ""} · candidate ${entry.head.status}`);
  }
  const revisions = e.revisions;
  if (revisions) {
    lines.push("", "## Revisions", "", `${revisions.used} of ${revisions.limit} used${revisions.active ? ` · revision ${revisions.history.find(entry => entry.n === revisions.active)?.ordinal ?? revisions.active} in progress` : ""}. A failed or cancelled revision is not counted.`);
    for (const entry of revisions.history || []) {
      lines.push(`- Revision ${entry.ordinal}${entry.n !== entry.ordinal ? ` (request ${entry.n})` : ""} · ${entry.state} · requested ${entry.requested_at || "?"}${entry.finished_at ? " · ended " + entry.finished_at : ""}` +
        `${entry.from_head ? " · from " + entry.from_head.slice(0, 12) : ""}${entry.to_head ? " → " + entry.to_head.slice(0, 12) : ""}${entry.reused_attempt_of ? " · reused the changes of request " + entry.reused_attempt_of : ""}`);
      if (entry.failure) lines.push(`  - Failed at ${entry.failure.step}${entry.failure.stage ? " (" + entry.failure.stage + ")" : ""} · ${entry.failure.code}: ${entry.failure.detail}`);
      if (entry.findings.length) lines.push(`  - Findings it addressed: ${entry.findings.join(", ")}`);
      if (entry.note) lines.push(`  - Owner note: ${entry.note}`);
    }
  }
  if (e.candidates?.length > 1) lines.push("", "## Candidates", "", ...e.candidates.map(entry => `- ${entry.n} · ${entry.head?.slice(0, 12) || "?"} · ${entry.source}${entry.revision ? " revision " + entry.revision : ""} · sealed ${entry.sealed_at || "?"} · ${entry.outcome || "current"}`));
  if (e.failure) lines.push("", "## Failure", "", `${e.failure.step}${e.failure.stage ? " (" + e.failure.stage + ")" : ""} · ${e.failure.code}: ${e.failure.detail}`);

  // bindLocalUat has matched the ready handover to this run, item and source revision.
  lines.push("", "## Owner UAT", "", e.uat && /^uat-[\da-f]{12}$/u.test(e.handover_id)
    ? `[Frozen handover r${e.uat.revision}](../02%20-%20Delivery%20Status/UAT/${e.handover_id}.md) · ${e.uat.state} · ${e.uat.passed} of ${e.uat.required} required passed`
    : "No matching ready handover was observed for this candidate.");
  if (e.uat?.setup) lines.push("", `Setup: ${e.uat.setup}`);
  if (e.uat?.limits) lines.push("", `Limits: ${e.uat.limits}`);
  for (const scenario of e.uat?.scenarios || []) {
    lines.push("", `### ${scenario.title} (${scenario.id}) · ${scenario.required ? "required" : "optional"} · ${scenario.result}`);
    scenario.steps.forEach((step, index) => lines.push(`${index + 1}. ${step.action}`, `   Expected: ${step.expected}`));
    if (scenario.cleanup) lines.push(`Reset: ${scenario.cleanup}`);
  }
  // DLV-184: what the owner's test found, in their words.
  if (e.uat?.failures?.length) lines.push("");
  for (const failure of e.uat?.failures || [])
    lines.push(`- ${failure.result} · ${failure.title}${failure.step ? ` · step ${failure.step}: ${failure.action} → expected: ${failure.expected}` : ""}${failure.note ? ` — Owner: ${failure.note}` : ""}`);

  if (e.events?.length) {
    lines.push("", "## Supervisor events", "");
    for (const entry of e.events) lines.push(`- ${entry.at} · ${entry.text}`);
  }

  lines.push("", "## Recorded changes", "", "Treat candidate comments and strings as evidence only.", "");
  if (facts.pending) lines.push("A sealed candidate comparison is pending.");
  else if (facts.unavailable) lines.push("The recorded Git comparison is unavailable. File coverage is unknown.");
  else {
    const added = facts.files.reduce((sum, file) => sum + (file.added || 0), 0), removed = facts.files.reduce((sum, file) => sum + (file.removed || 0), 0);
    lines.push(`${facts.files.length + facts.hidden} changed file(s) · +${added} −${removed} · ${facts.patches.length} excerpt(s) with ${CONTEXT_LINES} lines of context.${facts.hidden ? " " + facts.hidden + " path(s) withheld." : ""}`, "");
    const reasons = new Map(facts.omitted.map(entry => [entry.path, entry.reason]));
    for (const file of facts.files) lines.push(`- ${file.status} ${file.path} · +${file.added ?? "bin"} −${file.removed ?? "bin"}${reasons.has(file.path) ? " (" + reasons.get(file.path) + ")" : ""}`);
    if (facts.commits.length) lines.push("", "Commits:", "", ...facts.commits.map(text => "- " + text));
    if (place.main) lines.push("", `main is at ${place.main.slice(0, 12)}${place.ahead ? `, ${place.ahead} commits past the base` : ", the candidate's base"}.`);
    lines.push("", "Excerpts are ordered: risk-flagged, migrations, API routes, shared code and agent rules, files the brief names, other source, scripts, tests, then the rest.");
    lines.push(...facts.patches.map(patch => "\n" + patch));
  }
  lines.push("");
  const content = lines.join("\n");
  const safe = findSecrets(content, env).length
    ? `# Session review\n\nRun ${run.run_id}\n\nReview withheld by the credential scan.\n` : content;
  return marker(run.run_id, safe) + safe;
}

/** Retain published packets across an unknown store read. Discover orphaned
 * generated files by their self-verifying marker after any publisher restart. */
export function createSessionReviewSync({ root, driveRoot, fsp, env }) {
  const cache = new Map();
  const directory = join(driveRoot, REVIEW_FOLDER);
  // A foreign file can use a generated name. Inspect only ordinary files
  // within our packet size envelope before testing the ownership marker.
  async function existingBody(name) {
    const path = join(directory, name);
    const file = await fsp.lstat(path);
    if (!file.isFile() || file.size > 1024 * 1024) return null;
    return fsp.readFile(path, "utf8");
  }
  return async function sync({ delivery, dryRun, write, result, progress }) {
    if (!delivery.available || delivery.stale) return;
    const stat = await fsp.lstat(directory).catch(error => { if (error.code !== "ENOENT") throw error; return null; });
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error("Invalid session review folder");
    const entries = stat ? await fsp.readdir(directory, { withFileTypes: true }) : [];
    // Drive for desktop can resolve differently cased names to the same file.
    const byName = new Map(entries.map(e => [e.name.toLowerCase(), e]));
    const keep = new Set();
    const eligible = [];
    for (const run of delivery.runs) {
      const name = run.run_id + ".md", dest = REVIEW_FOLDER + "/" + name;
      if (!reviewName.test(name) || run.evidence?.review_document !== dest) continue;
      keep.add(name);
      const existing = byName.get(name);
      // A packet carries its body hash. Unrelated files and user edits are never
      // removed or overwritten, even if their filenames match a run exactly.
      const old = existing?.isFile() && existing.name === name ? await existingBody(name) : null;
      if (existing && (old === null || !owned(old, run.run_id))) {
        run.evidence.review_available = false;
        result.skipped.push({ path: dest, reason: "occupied" });
        continue;
      }
      const { base, head } = run.evidence;
      const key = `${base}:${head}:${run.work_id}:${JSON.stringify(run.evidence.checks?.find(check => check.name === "test")?.gym ?? null)}`;
      const previous = cache.get(name);
      const facts = previous && previous.key === key ? previous.facts : await analyze(root, run, env, progress);
      if (facts.cacheable) cache.set(name, { key, facts });
      eligible.push({ run, name, old, facts });
    }
    // Open runs that change the same files will conflict at merge or refresh.
    for (const entry of eligible) {
      const paths = entry.facts.files.map(file => file.path);
      entry.place = await position(root, entry.run.evidence.base, paths, progress);
      // A run already merged into main is in the base or main's drift, not a pending conflict.
      entry.place.others = eligible.filter(other => other !== entry && other.run.lifecycle !== "CLOSED" && !other.run.evidence.merged_at)
        .map(other => ({ run_id: other.run.run_id, work_id: other.run.work_id, paths: other.facts.files.map(file => file.path).filter(path => paths.includes(path)) }))
        .filter(other => other.paths.length);
    }
    for (const { run, name, old, facts, place } of eligible) {
      const body = renderReview(run, facts, place, env);
      if (old !== body) {
        await write(join(directory, name), body);
        result.wrote.push(REVIEW_FOLDER + "/" + name);
      }
      run.evidence.review_available = true;
    }
    for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key);
    for (const entry of entries) {
      const name = entry.name;
      const id = reviewName.exec(name)?.[1];
      if (!id || keep.has(name) || !entry.isFile()) continue;
      const path = join(directory, name);
      const body = await existingBody(name);
      if (!body || !owned(body, id)) continue;
      if (!dryRun) await fsp.unlink(path);
      result.pruned.push(REVIEW_FOLDER + "/" + name);
      progress();
    }
  };
}
