// DLV-193. Merge after the owner's sign-off, in two steps.
//  Prepare (automatic and private): a detached worktree at main receives the tested candidate
//    by `git merge --squash`; the run's own agent resolves what Git cannot; the PM receipt is
//    written; the repository's pre-commit hook verifies the exact tree that will land, with one
//    agent fix turn. The owner's uncommitted edits to the same files are merged three-way in
//    advance, the agent resolving overlaps. Nothing in the owner's checkout is written.
//  Land (the owner's Merge, seconds): main moves to that one commit by compare-and-swap, the
//    index follows under Git's own index lock, and the working tree gets the commit's files with
//    the owner's edits kept. A journal lets an interrupted landing finish.
import { createHash, randomUUID } from "node:crypto";
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, rmdirSync,
  unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseWorkItems } from "./work-ref.mjs";
import { alignResolution, composeResolution, conflictKey, parseConflicts, pickText as pickTextOf } from "./merge-conflicts.mjs";
import { commitMessage, contents, receiptChanges, safeRunPath } from "./local-publication.mjs";

const PM = "ERA Notes/10 - Project Management";
export const HANDOVER_FILE = ".delivery-handover.json";
const digest = data => createHash("sha256").update(data).digest("hex");
const fingerprint = data => data === null ? null : digest(data);
const splitZ = text => String(text).split("\0").filter(Boolean);
const at = () => new Date().toISOString();
const sleep = ms => new Promise(done => setTimeout(done, ms));
const same = (left, right) => relative(resolve(left), resolve(right)) === "";
const lf = text => text.replaceAll("\r\n", "\n");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Start, base and end markers; a bare ======= is ordinary Markdown. */
const MARKER = /^(?:<{7}|>{7}|\|{7})(?: |$)/mu;
export const hasConflictMarkers = text => MARKER.test(String(text));
const OPERATIONS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"];
const SHOWN = 6000;
const shown = text => text === null ? null : text.length > SHOWN ? text.slice(0, SHOWN) + "\n…" : text;

/** DLV-195: the owner's confirmed text for every conflict of one file, or null while any is open. */
export function chosenTexts(choices, side, path, marked, count) {
  const texts = [];
  for (let n = 1; n <= count; n++) {
    const pick = choices?.[conflictKey(side, path, n)];
    if (!pick || pick.marked !== marked || typeof pick.text !== "string") return null;
    texts.push(pick.text);
  }
  return texts;
}

/** DLV-195: what the owner sees of one file's conflicts, with the agent's combination when it can be read back. */
function conflictRecord({ side, path, marked, resolved = null, parsed, labels, by, w = null, note = "" }) {
  const merged = resolved === null ? null : alignResolution(parsed, resolved);
  return { side, path, marked: digest(marked), resolved: resolved === null ? null : digest(resolved), labels, by, w, note,
    hunks: parsed.hunks.map((hunk, i) => ({ n: i + 1, line: hunk.line, left: shown(hunk.left), base: shown(hunk.base), right: shown(hunk.right),
      merged: merged ? shown(merged[i]) : null })) };
}
const SUFFIX = /^[A-Z]{1,5}-?\d+[A-Z]?(?:\.\d+[A-Z]?)*(?:-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})?$/u;

/** The private merge worktree: beside the run worktrees, never one of the two run slots. */
export function mergeWorkspacePath(root, workspace) {
  const suffix = basename(String(workspace || ""));
  if (!SUFFIX.test(suffix)) throw new Error("unowned-worktree");
  return join(dirname(root), basename(root) + "-merge", suffix);
}

const RULES = "Work only in this folder. Never push, merge, commit, read the main checkout's secrets or write any database.";

/** The agent's brief when Git stopped at overlaps between main and the signed-off item. */
export function integrationInstruction({ work, branch, files, log = "", extra = "" }) {
  return [RULES + (extra ? " " + extra : ""),
    `The owner tested and signed off ${work.id} (${work.title}). Main changed while it was built. Git combined both and stopped at overlaps in the files below. Each holds conflict markers: HEAD is main, ${branch} is the item, and the ||||||| part is where both started.`,
    "", ...files.map(file => `- ${file.path}${file.note ? " · " + file.note : ""}`), "",
    ...(log ? ["Main's commits touching them since the item started:", log, ""] : []),
    "Resolve every overlap:",
    "1. Keep main's change and the item's change. Drop a side only where the other replaces it outright.",
    "2. Edit only the files listed and remove every conflict marker. Do not reformat or touch other lines.",
    "3. A file one side deleted and the other changed: keep it with the change, unless deleting it was the point of the item.",
    "4. Lists and indexes: keep both entries.",
    "Finish with one line per file: the path and what you kept.",
    "", "The item, for its intent:", String(work.brief ?? "").slice(0, 4000)].join("\n");
}

/** The agent's brief for the owner's uncommitted edits that overlap what is about to land. */
export function carryInstruction({ work, files }) {
  return [RULES,
    `${work.id} (${work.title}) is about to land on main. The owner also has unsaved edits in the files below. Each holds conflict markers: "your edit" is the owner's work in progress, "${work.id} merged" is main after the item lands, and "main now" is where both started.`,
    "", ...files.map(path => `- ${path}`), "",
    "Combine them: keep the owner's edit and the item's change. Edit only these files and remove every conflict marker. Do not reformat or touch other lines.",
    "Lists and logs: keep both entries. Text between pm:generated markers is regenerated by PM: keep the owner's version of it.",
    "Finish with one line per file: the path and what you kept."].join("\n");
}

/** One fix turn when the repository's pre-commit check refuses the merged tree. */
export function checkFixInstruction({ work, stage, detail, extra = "" }) {
  return [RULES + (extra ? " " + extra : ""),
    `This folder holds main with ${work.id} (${work.title}) merged in. The repository's pre-commit check refused it at ${stage || "the commit hook"}:`,
    String(detail ?? "").slice(0, 6000), "",
    "Fix only what combining the two changes broke, with the smallest edit. If main fails this check without the item, change nothing and say so in one line. The supervisor commits and runs the check again."].join("\n");
}

/** One file three-way, diff3 style. Line endings follow `ours`; a missing side is an empty file. */
export async function mergeThree({ run, env, scratch, ours, base, theirs, labels }) {
  if ([ours, base, theirs].some(bytes => bytes && bytes.includes(0))) return { binary: true, conflicts: 1, bytes: null };
  const texts = [ours, base, theirs].map(bytes => bytes === null ? "" : bytes.toString("utf8"));
  mkdirSync(scratch, { recursive: true });
  const files = texts.map(text => { const file = join(scratch, randomUUID()); writeFileSync(file, lf(text)); return file; });
  try {
    const out = await run("git", ["--no-optional-locks", "merge-file", "--diff3", "-p", "-L", labels[0], "-L", labels[1], "-L", labels[2], ...files],
      { cwd: scratch, env: env(), timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
    if (out.error || !Number.isInteger(out.status) || out.status < 0 || out.status > 127) throw new Error("Three-way merge failed");
    const text = texts[0].includes("\r\n") ? out.stdout.replaceAll("\n", "\r\n") : out.stdout;
    return { binary: false, conflicts: out.status, bytes: Buffer.from(text, "utf8") };
  } finally { for (const file of files) rmSync(file, { force: true }); }
}

/**
 * @param {{root:string, baseBranch:string, run:Function, env:()=>NodeJS.ProcessEnv,
 *   git:(cwd:string, ...args:string[])=>Promise<string>,
 *   buildGit:(id:string, cwd:string, args:string[], timeout:number, onLine?:(line:string)=>void, signal?:AbortSignal|null, extraEnv?:object|null)=>Promise<void>,
 *   dataOf:(id:string)=>any, agent:(input:{id:string, d:any, workspace:string, instruction:string, signal:AbortSignal, job:string})=>Promise<unknown>,
 *   installDeps:(id:string, d:any, workspace:string)=>Promise<void>, seed:(id:string, workspace:string)=>Promise<void>,
 *   keep:(workspace:string)=>void, hookMs:number, hookStages:Map<string,string>,
 *   sealRefusal:(text:string)=>{stage:string|null, detail:string}, extra:(d:any)=>string}} deps
 */
export function createIntegration({ root, baseBranch, run, env, git, buildGit, dataOf, agent, installDeps, seed, keep, hookMs, hookStages,
  sealRefusal, extra }) {
  const long = process.platform === "win32" ? ["-c", "core.longpaths=true"] : [];
  const privateDir = (id, ...parts) => join(root, ".delivery/local", id, ...parts);
  // The agent's copy of the owner's overlapping edits sits beside the merge worktree, outside the
  // owner's checkout: no project settings or hooks of the checkout apply there.
  const carryPath = d => mergeWorkspacePath(root, d.workspace) + ".carry";
  const text = async (cwd, args) => {
    const out = await run("git", ["--no-optional-locks", ...args], { cwd, env: env(), timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
    if (out.status !== 0 || out.error) throw new Error(`git ${args[0]}: ${out.stderr || out.error?.message || out.status}`);
    return out.stdout;
  };
  const treeEntry = async (rev, path) => {
    const out = await git(root, "--literal-pathspecs", "ls-tree", "-z", rev, "--", path);
    const line = splitZ(out).find(entry => entry.slice(entry.indexOf("\t") + 1) === path);
    if (!line) return null;
    const [mode, , sha] = line.slice(0, line.indexOf("\t")).split(" ");
    return { mode, sha };
  };
  const hashOf = async (path, bytes) => {
    const out = await run("git", ["--no-optional-locks", "hash-object", "--stdin", "--path=" + path], { cwd: root, env: env(), input: bytes, timeout: 30_000 });
    if (out.status !== 0 || out.error) throw new Error("git hash-object: " + (out.stderr || out.error?.message));
    return out.stdout.trim();
  };

  async function dispose(id, d) {
    const ws = mergeWorkspacePath(root, d.workspace);
    // Node removes the dependency link first: Git must never walk into the run's private install.
    const modules = join(ws, "node_modules"), link = lstatSync(modules, { throwIfNoEntry: false });
    if (link?.isSymbolicLink()) { try { unlinkSync(modules); } catch { rmdirSync(modules); } }
    else if (link) rmSync(modules, { recursive: true, force: true, maxRetries: 3 });
    const listed = splitZ(await git(root, "worktree", "list", "--porcelain", "-z"));
    if (listed.some(field => field.startsWith("worktree ") && same(field.slice(9), ws))) await git(root, ...long, "worktree", "remove", "--force", ws);
    if (existsSync(ws)) rmSync(ws, { recursive: true, force: true, maxRetries: 3 });
    await git(root, "worktree", "prune").catch(() => "");
    rmSync(carryPath(d), { recursive: true, force: true, maxRetries: 3 });
  }

  /** Every path the landing changes, with what the owner's checkout gets. Conflicts with the
   * owner's edits use the agent's result for those exact bytes, or are returned to resolve. */
  async function planLanding(id, { target, commit, ws, carry = {}, work }) {
    const entries = [], conflicts = [], blocked = [];
    const scratch = privateDir(id, "merge-scratch");
    for (const path of splitZ(await git(root, "diff", "--no-renames", "--name-only", "-z", target, commit))) {
      const before = await treeEntry(target, path), after = await treeEntry(commit, path);
      if (after && !["100644", "100755"].includes(after.mode)) { blocked.push(path); continue; }
      let w;
      try { w = contents(root, path); } catch { blocked.push(path); continue; }
      const staged = splitZ(await git(root, "--literal-pathspecs", "ls-files", "-s", "-z", "--", path));
      if (staged.some(line => line.slice(line.indexOf("\t") + 1) !== path || !/^\d+ [0-9a-f]+ 0\t/u.test(line))) { blocked.push(path); continue; }
      const indexSha = staged[0]?.split(" ")[1] ?? null, baseSha = before?.sha ?? null;
      const index = after ? { mode: after.mode, sha: after.sha } : null;
      const desiredOf = () => after ? contents(ws, path) : null;
      const wSha = w === null ? null : await hashOf(path, w);
      if (wSha === baseSha && indexSha === baseSha) { entries.push({ path, kind: "write", w: fingerprint(w), desired: desiredOf(), index, mode: after?.mode ?? null }); continue; }
      // The owner's own deletion, or a file the merge deletes but the owner edited: theirs stays as it is.
      if ((w === null && before) || (!after && w !== null)) { entries.push({ path, kind: "keep", w: fingerprint(w), index, mode: after?.mode ?? null }); continue; }
      const base = before ? Buffer.from(await text(root, ["cat-file", "blob", before.sha]), "utf8") : null;
      const merged = await mergeThree({ run, env, scratch, ours: w, base, theirs: desiredOf(), labels: ["your edit", "main now", `${work.id} merged`] });
      if (merged.binary) { blocked.push(path); continue; }
      // DLV-195: `ours` is the owner's version before Merge, kept so it can be restored.
      if (merged.conflicts === 0) { entries.push({ path, kind: "carry", w: fingerprint(w), ours: w, desired: merged.bytes, index, mode: after.mode }); continue; }
      const resolved = carry[path];
      if (resolved?.w === fingerprint(w) && existsSync(privateDir(id, "carry", resolved.result))) {
        entries.push({ path, kind: "carry", w: fingerprint(w), ours: w, desired: readFileSync(privateDir(id, "carry", resolved.result)), index, mode: after.mode, ai: true });
        continue;
      }
      conflicts.push({ path, w: fingerprint(w), bytes: merged.bytes });
    }
    rmSync(scratch, { recursive: true, force: true });
    return { entries, conflicts, blocked };
  }

  /** The agent resolves the owner's overlapping edits in a scratch copy; results are kept by digest. */
  async function resolveCarry(id, d, conflicts, signal) {
    const scratch = carryPath(d);
    rmSync(scratch, { recursive: true, force: true });
    const results = {}, records = [], toAgent = [];
    const labels = { left: "your edit", right: `${d.work.id} merged` };
    mkdirSync(privateDir(id, "carry"), { recursive: true });
    const keepResult = (entry, bytes) => {
      const result = digest(bytes);
      writeFileSync(privateDir(id, "carry", result), bytes);
      results[entry.path] = { w: entry.w, result };
    };
    for (const entry of conflicts) {
      const marked = entry.bytes.toString("utf8"), parsed = parseConflicts(marked);
      keepConflict(id, marked);
      // DLV-195: the owner already chose for exactly these conflicts.
      const texts = chosenTexts(d.merge_choices, "yours", entry.path, digest(marked), parsed.hunks.length);
      if (texts) { keepResult(entry, Buffer.from(composeResolution(parsed, texts), "utf8")); records.push(conflictRecord({ side: "yours", path: entry.path, marked, parsed, labels, by: "owner", w: entry.w })); continue; }
      const file = safeRunPath(scratch, entry.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, entry.bytes);
      toAgent.push({ entry, marked, parsed });
    }
    if (toAgent.length) {
      await agent({ id, d, workspace: scratch, signal, job: "carry", instruction: carryInstruction({ work: d.work, files: toAgent.map(item => item.entry.path) }) });
      if (signal.aborted) throw new Error("cancelled");
    }
    for (const { entry, marked, parsed } of toAgent) {
      const bytes = contents(scratch, entry.path);
      if (bytes === null || hasConflictMarkers(bytes.toString("utf8"))) throw new Error("Your edits still conflict in " + entry.path);
      keepResult(entry, bytes);
      keepConflict(id, bytes.toString("utf8"));
      records.push(conflictRecord({ side: "yours", path: entry.path, marked, resolved: bytes.toString("utf8"), parsed, labels, by: "ai", w: entry.w }));
    }
    rmSync(scratch, { recursive: true, force: true });
    return { results, records };
  }

  /** DLV-195: each conflicted version, kept by digest so the owner's choices can be applied to it later. */
  function keepConflict(id, text) {
    mkdirSync(privateDir(id, "conflicts"), { recursive: true });
    const file = privateDir(id, "conflicts", digest(text));
    if (!existsSync(file)) writeFileSync(file, text);
  }

  /** `progress(step, fields)` records the step; it throws when this preparation was cancelled or replaced. */
  async function prepare(id, signal, progress) {
    const d = dataOf(id), ws = mergeWorkspacePath(root, d.workspace);
    const wgit = (...args) => git(ws, ...long, ...args);
    const stop = () => { if (signal.aborted) throw new Error("cancelled"); };
    const target = await git(root, "rev-parse", "--verify", "refs/heads/" + baseBranch);
    progress("Combining with main", { target });
    await dispose(id, d);
    mkdirSync(dirname(ws), { recursive: true });
    await git(root, ...long, "worktree", "add", "--detach", ws, target);
    stop();
    // Git merges what it can. Merging the run's branch by name labels its side of each conflict;
    // the name must still resolve to the tested head.
    if (await wgit("rev-parse", "--verify", "--quiet", d.branch + "^{commit}").catch(() => null) !== d.head) throw new Error("Candidate changed. Review the run.");
    const merged = await run("git", ["--no-optional-locks", ...long, "-c", "merge.conflictStyle=diff3", "merge", "--squash", d.branch],
      { cwd: ws, env: env(), timeout: 5 * 60_000, signal });
    stop();
    const unmerged = splitZ(await wgit("diff", "--name-only", "-z", "--diff-filter=U"));
    if (merged.error || ![0, 1].includes(merged.status) || (merged.status === 1 && !unmerged.length))
      throw new Error("git merge: " + String(merged.stderr || merged.stdout || merged.error?.message).trim().slice(-600));
    // The run's handover file never lands, conflicting or not: main keeps its own copy, or none.
    const inMain = (await run("git", ["--no-optional-locks", "cat-file", "-e", target + ":" + HANDOVER_FILE], { cwd: ws, env: env(), timeout: 30_000 })).status === 0;
    if (inMain) await wgit("checkout", target, "--", HANDOVER_FILE);
    else { await wgit("rm", "-q", "--cached", "--ignore-unmatch", "--", HANDOVER_FILE); rmSync(join(ws, HANDOVER_FILE), { force: true }); }
    const conflicts = unmerged.filter(path => path !== HANDOVER_FILE);
    const ai = [], records = [];
    if (conflicts.length) {
      const binary = conflicts.filter(path => contents(ws, path)?.includes(0));
      if (binary.length) throw new Error("Binary files changed on both sides: " + binary.join(", "));
      const stages = new Map();
      for (const line of splitZ(await wgit("ls-files", "-u", "-z"))) {
        const path = line.slice(line.indexOf("\t") + 1), stage = line.slice(0, line.indexOf("\t")).split(" ")[2];
        stages.set(path, [...(stages.get(path) || []), stage]);
      }
      const labels = { left: "main", right: d.work.id };
      const files = [], parsedOf = new Map();
      for (const path of conflicts) {
        const has = stages.get(path) || [];
        const note = !has.includes("2") ? "main deleted it" : !has.includes("3") ? "the item deleted it" : !has.includes("1") ? "both added it" : "";
        const marked = contents(ws, path)?.toString("utf8") ?? "";
        const parsed = parseConflicts(marked);
        keepConflict(id, marked);
        // DLV-195: the owner already chose for exactly these conflicts: no agent for this file.
        const texts = parsed.hunks.length ? chosenTexts(d.merge_choices, "main", path, digest(marked), parsed.hunks.length) : null;
        if (texts) {
          writeFileSync(safeRunPath(ws, path), composeResolution(parsed, texts));
          await wgit("--literal-pathspecs", "add", "-A", "--", path);
          records.push(conflictRecord({ side: "main", path, marked, parsed, labels, by: "owner", note }));
        } else { files.push({ path, note }); parsedOf.set(path, { marked, parsed, note }); }
      }
      if (files.length) {
        const paths = files.map(file => file.path);
        const log = await git(root, "--literal-pathspecs", "log", "--oneline", "--no-decorate", "-n", "30", d.base + ".." + target, "--", ...paths).catch(() => "");
        progress(`AI merging ${plural(paths.length, "file")}`, { ai: paths });
        await agent({ id, d, workspace: ws, signal, job: "merge", instruction: integrationInstruction({ work: d.work, branch: d.branch, files, log, extra: extra(d) }) });
        stop();
        // Only the overlapping files the agent was given may change; anything else it touched goes back.
        const touched = splitZ(await wgit("diff", "--name-only", "-z")).filter(path => !paths.includes(path));
        if (touched.length) await wgit("--literal-pathspecs", "checkout", "--", ...touched);
        for (const path of splitZ(await wgit("ls-files", "--others", "--exclude-standard", "-z")))
          if (!paths.includes(path)) rmSync(safeRunPath(ws, path), { force: true });
        for (const path of paths) {
          const { marked, parsed, note } = parsedOf.get(path), resolved = contents(ws, path)?.toString("utf8") ?? null;
          if (resolved !== null && !hasConflictMarkers(resolved)) keepConflict(id, resolved);
          records.push(conflictRecord({ side: "main", path, marked, resolved, parsed, labels, by: "ai", note }));
        }
        ai.push(...paths);
      }
      const left = conflicts.filter(path => hasConflictMarkers(contents(ws, path)?.toString("utf8") ?? ""));
      if (left.length) throw new Error("Conflicts left in " + left.join(", "));
      await wgit("--literal-pathspecs", "add", "-A", "--", ...conflicts);
      if (splitZ(await wgit("diff", "--name-only", "-z", "--diff-filter=U")).length) throw new Error("Conflicts left in " + conflicts.join(", "));
    }
    // The PM receipt, on main's own files: the owner's drafts never reach the commit.
    progress("Recording the PM receipt");
    const checklist = PM + "/" + d.work.file.replaceAll("\\", "/");
    const mainRows = parseWorkItems(lf(await text(root, ["show", target + ":" + checklist]).catch(() => "")))
      .filter(row => row.alias === d.work.id && row.state === "open");
    if (mainRows.length !== 1) throw new Error(d.work.id + " is not open on main");
    const receipt = await receiptChanges({ root: ws, d, id, row: mainRows[0].rest, original: path => contents(ws, path),
      pmFiles: async () => splitZ(await wgit("ls-files", "-z", "--", PM)), committed: async path => contents(ws, path)?.toString("utf8") ?? "" });
    for (const [path, bytes] of receipt) {
      const file = safeRunPath(ws, path);
      if (bytes === null) rmSync(file, { force: true });
      else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); }
    }
    if (receipt.size) await wgit("--literal-pathspecs", "add", "-A", "--", ...receipt.keys());
    if (!(await wgit("diff", "--cached", "--name-only"))) throw new Error("Nothing to merge: main already has these changes");
    stop();
    progress("Installing dependencies");
    await installDeps(id, dataOf(id), ws);
    const husky = join(ws, "node_modules/husky/husky.sh");
    if (existsSync(join(ws, ".husky")) && existsSync(husky)) {
      mkdirSync(join(ws, ".husky/_"), { recursive: true });
      writeFileSync(join(ws, ".husky/_/.gitignore"), "*\n");
      copyFileSync(husky, join(ws, ".husky/_/husky.sh"));
    }
    await seed(id, ws);
    stop();
    // The repository's own pre-commit hook verifies the tree that will land (the full suite).
    const commitOnce = async label => {
      progress(label);
      const seen = new Set();
      try {
        await buildGit(id, ws, [...long, "commit", "-m", commitMessage(d)], hookMs, line => {
          const stage = hookStages.get(line.trim());
          if (stage && !seen.has(stage)) { seen.add(stage); progress(`${label} · ${stage}`); }
        }, signal);
      } finally { keep(ws); }
    };
    let fix = null;
    try { await commitOnce("Running checks"); }
    catch (error) {
      stop();
      if (String(error.message).startsWith("git commit: timed out")) throw new Error(`Checks timed out after ${Math.round(hookMs / 60_000)} min`);
      const refused = sealRefusal(error.message);
      fix = { stage: refused.stage, detail: refused.detail };
      progress(`AI fixing ${refused.stage || "the checks"}`, { failure: { step: "Merge", ...fix } });
      await agent({ id, d, workspace: ws, signal, job: "merge-fix", instruction: checkFixInstruction({ work: d.work, ...fix, extra: extra(d) }) });
      stop();
      await wgit("add", "--all");
      try { await commitOnce("Running checks again"); }
      catch (again) {
        stop();
        const second = sealRefusal(again.message);
        throw Object.assign(new Error(`Checks failed at ${second.stage || "the commit hook"} on the merged code`),
          { failure: { step: "Merge", stage: second.stage, detail: second.detail } });
      }
    }
    const commit = await wgit("rev-parse", "HEAD");
    if (await wgit("rev-parse", "HEAD^") !== target) throw new Error("The merge commit has an unexpected parent");
    if (await wgit("status", "--porcelain", "--untracked-files=no")) throw new Error("The merge worktree changed after its commit");
    const named = splitZ(await git(root, "diff", "--no-renames", "--name-status", "-z", target, commit));
    const files = [];
    for (let i = 0; i + 1 < named.length; i += 2) files.push({ status: named[i][0], path: named[i + 1] });
    // The owner's open edits to the same files: merged now, so Merge itself takes seconds.
    progress("Checking your open edits");
    const plan = await planLanding(id, { target, commit, ws, work: d.work });
    if (plan.blocked.length) throw new Error("In the way in your checkout: " + plan.blocked.join(", "));
    let carry = {};
    if (plan.conflicts.length) {
      progress(`AI merging your edits in ${plural(plan.conflicts.length, "file")}`);
      const resolved = await resolveCarry(id, dataOf(id), plan.conflicts, signal);
      carry = resolved.results;
      records.push(...resolved.records);
    }
    return { target, commit, files, ai, fixed: fix, carry, conflicts: records,
      carried: [...plan.entries.filter(entry => entry.kind !== "write").map(entry => entry.path), ...Object.keys(carry)].sort() };
  }

  /** Git's own index protocol: hold index.lock, write the new index there, rename it over index.
   * With `cas`, main moves from `target` to `commit` in between, or nothing changes. */
  async function swap(admin, rows, { target, commit }, cas, message) {
    const index = join(admin, "index"), lock = index + ".lock", temp = join(admin, "index.delivery-" + randomUUID());
    let held = false;
    for (let attempt = 0; attempt < 50 && !held; attempt++) {
      try { closeSync(openSync(lock, "wx")); held = true; }
      catch (error) { if (error.code !== "EEXIST") throw error; await sleep(100); }
    }
    if (!held) throw new Error("Your repository is busy (index.lock). Merge again in a moment.");
    try {
      if (existsSync(index)) copyFileSync(index, temp);
      const zero = "0".repeat(target.length);
      const input = rows.map(row => row.index ? `${row.index.mode} ${row.index.sha}\t${row.path}` : `0 ${zero}\t${row.path}`).join("\0") + "\0";
      const updated = await run("git", ["--no-optional-locks", "update-index", "-z", "--index-info"], { cwd: root, env: { ...env(), GIT_INDEX_FILE: temp }, input, timeout: 60_000 });
      if (updated.status !== 0 || updated.error) throw new Error("git update-index: " + (updated.stderr || updated.error?.message));
      if (cas) {
        const moved = await run("git", ["--no-optional-locks", "update-ref", "-m", message, "refs/heads/" + baseBranch, commit, target], { cwd: root, env: env(), timeout: 30_000 });
        if (moved.status !== 0 || moved.error) throw Object.assign(new Error("Main moved. Merge again."), { stale: "main" });
      }
      writeFileSync(lock, readFileSync(temp));
      for (let attempt = 0; ; attempt++) {
        try { renameSync(lock, index); held = false; break; }
        catch (error) {
          if (attempt >= 30 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
          await sleep(100);
        }
      }
    } finally {
      rmSync(temp, { force: true });
      if (held) rmSync(lock, { force: true });
    }
  }

  /** The working tree after main moved: each file becomes the landed bytes unless someone changed it since the plan. */
  function writeWorkingTree(id, rows) {
    const dir = privateDir(id, "landing"), moved = [];
    for (const row of rows) {
      if (row.kind === "keep") continue;
      let current;
      try { current = contents(root, row.path); } catch { moved.push(row.path); continue; }
      const now = fingerprint(current);
      if (now === row.after) continue;
      if (now !== row.w) { moved.push(row.path); continue; }
      const dest = safeRunPath(root, row.path);
      if (row.after === null) { unlinkSync(dest); continue; }
      const bytes = readFileSync(join(dir, row.after));
      if (digest(bytes) !== row.after) throw new Error("Merge evidence damaged: " + row.path);
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = dest + ".delivery-" + randomUUID();
      try {
        writeFileSync(tmp, bytes, { flag: "wx", mode: row.mode === "100755" ? 0o755 : 0o644 });
        renameSync(tmp, dest);
      } finally { if (existsSync(tmp)) unlinkSync(tmp); }
    }
    return moved;
  }

  async function ownerCheckout() {
    const branch = await git(root, "symbolic-ref", "--quiet", "--short", "HEAD").catch(() => null);
    if (branch !== baseBranch) throw new Error("Switch your checkout to " + baseBranch);
    const admin = await git(root, "rev-parse", "--absolute-git-dir");
    if (OPERATIONS.some(name => existsSync(join(admin, name)))) throw new Error("Finish the Git operation in your checkout first");
    return admin;
  }

  /** The owner's Merge. `journal(record)` stores the landing before main moves.
   * Returns `{ stale }` when the preparation no longer fits main or the owner's edits. */
  async function land(id, journal) {
    const d = dataOf(id), prepared = d.integration;
    const admin = await ownerCheckout();
    const ws = mergeWorkspacePath(root, d.workspace);
    if (await git(root, "rev-parse", "--verify", "refs/heads/" + baseBranch) !== prepared.target) return { stale: "main" };
    if (!existsSync(ws) || await git(ws, "rev-parse", "HEAD").catch(() => null) !== prepared.commit
      || await git(ws, "status", "--porcelain", "--untracked-files=no").catch(() => "changed")) return { stale: "worktree" };
    const plan = await planLanding(id, { target: prepared.target, commit: prepared.commit, ws, carry: prepared.carry || {}, work: d.work });
    if (plan.blocked.length) throw new Error("In the way in your checkout: " + plan.blocked.join(", "));
    if (plan.conflicts.length) return { stale: "edits", paths: plan.conflicts.map(entry => entry.path) };
    const dir = privateDir(id, "landing");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    // DLV-195: the owner's own version of every file their edits are combined into, before anything moves.
    mkdirSync(privateDir(id, "yours"), { recursive: true });
    const rows = plan.entries.map(entry => {
      const after = entry.kind === "keep" ? undefined : fingerprint(entry.desired);
      if (after) writeFileSync(join(dir, after), entry.desired);
      let yours = null;
      if (entry.kind === "carry" && entry.ours) { yours = digest(entry.ours); writeFileSync(privateDir(id, "yours", yours), entry.ours); }
      return { path: entry.path, kind: entry.kind, w: entry.w, after, index: entry.index, mode: entry.mode, ai: !!entry.ai, yours };
    });
    const record = { target: prepared.target, commit: prepared.commit, rows, at: at() };
    journal(record);
    try { await swap(admin, rows, record, true, `delivery: merge ${d.work.id} (${id})`); }
    catch (error) {
      // Main may have moved before the failure: the journal stays so Merge can finish the landing.
      if (await git(root, "rev-parse", "--verify", "refs/heads/" + baseBranch).catch(() => null) !== record.commit) journal(null);
      throw error;
    }
    return { landed: true, rows, moved: writeWorkingTree(id, rows) };
  }

  /** After a restart between moving main and writing the files. */
  async function finish(id) {
    const d = dataOf(id), record = d.landing;
    const admin = await ownerCheckout();
    const main = await git(root, "rev-parse", "--verify", "refs/heads/" + baseBranch);
    if (main === record.target) return { retry: true };
    if (main !== record.commit) throw new Error("Main moved after an interrupted Merge. Check your checkout, then Discard this run.");
    const entries = new Map(splitZ(await git(root, "--literal-pathspecs", "ls-files", "-s", "-z", "--", ...record.rows.map(row => row.path)))
      .map(line => [line.slice(line.indexOf("\t") + 1), line.split(" ")[1]]));
    if (record.rows.some(row => (entries.get(row.path) ?? null) !== (row.index?.sha ?? null))) await swap(admin, record.rows, record, false, "");
    return { landed: true, rows: record.rows, moved: writeWorkingTree(id, record.rows) };
  }

  /** DLV-195: the owner's choices for the conflicts of a prepared merge. Choices on the owner's
   * edits apply at once; a choice on main's side that differs from the agent's prepares again.
   * @param {Record<string, string>} picks `side:path#n` → choice */
  function decide(id, picks) {
    const d = dataOf(id), prepared = d.integration;
    const choices = { ...(d.merge_choices || {}) };
    let reprepare = false;
    const carry = { ...(prepared.carry || {}) };
    for (const file of prepared.conflicts || []) {
      if (!file.hunks.length) continue;
      const markedPath = privateDir(id, "conflicts", file.marked);
      if (!existsSync(markedPath)) throw new Error("Merge evidence missing for " + file.path + ". Merge prepares again.");
      const parsed = parseConflicts(readFileSync(markedPath, "utf8"));
      const merged = file.resolved && existsSync(privateDir(id, "conflicts", file.resolved))
        ? alignResolution(parsed, readFileSync(privateDir(id, "conflicts", file.resolved), "utf8")) : null;
      for (const hunk of file.hunks) {
        const key = conflictKey(file.side, file.path, hunk.n), choice = picks[key];
        if (!choice) continue;
        if (choice === "merged" && !merged) throw new Error(`No combined version for ${file.path} #${hunk.n}. Choose left or right.`);
        const source = parsed.hunks[hunk.n - 1];
        const text = choice === "merged" ? merged[hunk.n - 1] : pickTextOf(source, choice);
        choices[key] = { choice, text, marked: file.marked, at: at() };
        if (file.side === "main" && (!merged || text !== merged[hunk.n - 1])) reprepare = true;
      }
      if (file.side === "yours") {
        const texts = chosenTexts(choices, "yours", file.path, file.marked, parsed.hunks.length);
        if (texts) {
          const bytes = Buffer.from(composeResolution(parsed, texts), "utf8"), result = digest(bytes);
          mkdirSync(privateDir(id, "carry"), { recursive: true });
          writeFileSync(privateDir(id, "carry", result), bytes);
          carry[file.path] = { w: file.w, result };
        }
      }
    }
    return { choices, carry, reprepare: reprepare || !!prepared.reprepare };
  }

  /** DLV-195: put the owner's own version of a file back after Merge, if nothing changed it since. */
  function restore(id, path) {
    const d = dataOf(id), entry = (d.applied?.yours || []).find(item => item.path === path);
    if (!entry) throw new Error("No kept version of " + path);
    const original = privateDir(id, "yours", entry.original);
    if (!existsSync(original)) throw new Error("Your kept version of " + path + " is gone");
    const bytes = readFileSync(original);
    if (digest(bytes) !== entry.original) throw new Error("Your kept version of " + path + " is damaged");
    let current;
    try { current = contents(root, path); } catch { throw new Error(path + " can't be read in your checkout"); }
    if (fingerprint(current) === entry.original) return { restored: false };
    if (fingerprint(current) !== entry.after) throw new Error(`${path} changed after Merge. Your version is in ${original}`);
    const dest = safeRunPath(root, path), tmp = dest + ".delivery-" + randomUUID();
    try { writeFileSync(tmp, bytes, { flag: "wx" }); renameSync(tmp, dest); }
    finally { if (existsSync(tmp)) unlinkSync(tmp); }
    return { restored: true };
  }

  return { prepare, land, finish, dispose, decide, restore, path: d => mergeWorkspacePath(root, d.workspace) };
}
