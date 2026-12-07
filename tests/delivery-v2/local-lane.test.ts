// Replay-only: real temporary Git worktrees/remotes, synthetic subscription and
// native session; all UAT receipts below are fixture-owner actions.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openStore } from "../../scripts/delivery-v2/store.mjs";
import { createLocalLane } from "../../scripts/delivery-v2/local-lane.mjs";
import { classifyLocalDiff, localEnvironment, localSubscription, localWorkerSubscription, assertNoLocalSecrets } from "../../scripts/delivery-v2/local-guardrails.mjs";
import { installedDependencies } from "../../scripts/delivery-v2/local-process.mjs";
import { LOCAL_LAUNCH_GATES, LAUNCH_GATES } from "../../scripts/delivery-v2/readiness-contract.mjs";
import { loopbackBrowserSession, authenticateLocal, sessionView } from "../../scripts/delivery-v2/local-auth.mjs";
import { recordAvailability, recordResult, signOff, retractSignOff } from "../../scripts/delivery-v2/uat.mjs";
import { createJourney } from "../../scripts/delivery-v2/journey.mjs";
import { routeLocal } from "../../scripts/delivery-v2/local-routes.mjs";
import { listStewardRequests } from "../../scripts/delivery-v2/steward-requests.mjs";
import { buildSessionOptions } from "../../scripts/delivery-v2/adapters/claude.mjs";
import { runProcess } from "../../scripts/delivery-v2/process.mjs";
import { createPreviews } from "../../scripts/delivery-v2/local-preview.mjs";
import { mergeWorkspacePath } from "../../scripts/delivery-v2/local-integration.mjs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { LocalRunView } from "../../scripts/pm/app/LocalDelivery";

const roots: string[] = [];
const stores: ReturnType<typeof openStore>[] = [];
afterEach(() => { vi.unstubAllEnvs(); stores.splice(0).forEach(s => s.close()); roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })); });
function temp() { const root = mkdtempSync(join(tmpdir(), "era-local-")); roots.push(root); return root; }
// Git hooks export GIT_INDEX_FILE; a fixture worktree must use its own index,
// just like the production Local supervisor's scrubbed Git environment.
const git = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, env: { ...localEnvironment(), NODE_ENV: "test" }, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (root: string, path: string, value: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), value); };
const PM = "ERA Notes/10 - Project Management";
// DLV-175: replay reviewers. They read the criteria ids from the instruction and never call a provider.
type ReviewRequest = { request: { instruction: string; purpose: string; workspace: { root: string; access: string } } };
const criterionIds = (instruction: string) => [...instruction.matchAll(/^\[([\w:-]+)\] /gmu)].map(match => match[1]);
const verdictReview = (states: Record<string, "met" | "missed" | "unclear"> = {}, seen: ReviewRequest["request"][] = []) =>
  async ({ request }: ReviewRequest) => {
    seen.push(request);
    const criteria = criterionIds(request.instruction).map(id => ({ id, state: states[id] ?? "met", evidence: [`fixture evidence for ${id}`] }));
    return { status: "finished", observations: { nativeOutcome: "succeeded", finalText: "Reviewed.\n" + JSON.stringify({ criteria }) } };
  };
const passingReview = verdictReview();
/** The fixture's dependency install: the lockfile copy a real offline install leaves. */
const fixtureDependencies = async (workspace: string) => {
  put(workspace, "node_modules/.pnpm/lock.yaml", readFileSync(join(workspace, "pnpm-lock.yaml"), "utf8"));
  return { status: 0 };
};
async function fixture(risk = false, red = false, failFirst = false, executor = "claude",
  options: Pick<Parameters<typeof createLocalLane>[0], "run" | "limits" | "checks" | "session" | "prepareDependencies" | "reviewSession" | "lintStaged"> = {}) {
  const parent = temp(), root = join(parent, "repo"), remote = join(parent, "origin.git");
  mkdirSync(root); git(root, "init", "-b", "main"); git(root, "config", "user.email", "fixture@example.invalid"); git(root, "config", "user.name", "Fixture");
  git(parent, "init", "--bare", remote); git(root, "remote", "add", "origin", remote);
  put(root, ".gitignore", "node_modules/\n.delivery/\n");
  put(root, "CLAUDE.md", "Fixture instructions\n");
  put(root, ".claude/skills/start-task/SKILL.md", "Fixture skill\n");
  put(root, `${PM}/Delivery/4 - Checklist.md`, "# Checklist\n\n## Next\n\n- [ ] **DLV-899** Preserve this other item _(friction - S)_\n- [ ] **DLV-900** Change the greeting — [criteria](<Delivery — Master Book.md#dlv-900>) _(friction - S)_\n");
  put(root, `${PM}/Delivery/Delivery — Master Book.md`, "# Delivery\n\n## Acceptance Criteria Index\n\n### DLV-900\n\n**Outcome:** greeting changes\n\n- **Acceptance:** changed greeting\n- **UAT:** pending\n\n## Shipped Log\n");
  put(root, "package.json", JSON.stringify({ scripts: Object.fromEntries(["typecheck", "lint", "test", "pm:lint"].map(name => [name, `node check.cjs ${name}`])) }));
  put(root, "check.cjs", `process.stdout.write(process.argv[2] + ': host output\\n'); ${red ? "if(process.argv[2]==='lint') process.exitCode=1;" : ""}`);
  put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\nimporters:\n  .:\n");
  put(root, "node_modules/.pnpm/lock.yaml", readFileSync(join(root, "pnpm-lock.yaml"), "utf8"));
  put(root, "greeting.txt", "before\n");
  git(root, "add", "."); git(root, "commit", "-m", "fixture base"); git(root, "push", "origin", "main");
  const store = openStore({ path: join(root, ".delivery/v2/supervisor.sqlite") }); stores.push(store);
  const credential = join(parent, "subscription"); mkdirSync(credential); put(credential, ".credentials.json", JSON.stringify({ fixture: true }));
  put(credential, "auth.json", JSON.stringify({ fixture: true }));
  let launches = 0;
  let releaseFirst: () => void = () => {};
  let requestedSettings: unknown = null;
  const lane = createLocalLane({ root, store, authenticate: () => ({ ok: true, method: "fixture", directory: credential }),
    catalog: () => ({ revision: 1, models: { claude: [{ id: "fixture-claude", efforts: ["medium"] }, { id: "disabled-claude", disabled: true }], codex: [{ id: "fixture-codex", efforts: ["medium"] }] } }),
    prepareDependencies: fixtureDependencies,
    session: async ({ request, env }: { request: { workspace: { root: string }; instruction: string }; env: Record<string, string> }) => {
      launches++;
      if (failFirst && launches === 1) {
        await new Promise<void>(resolve => { releaseFirst = resolve; });
        throw new Error("synthetic native startup failure");
      }
      requestedSettings = (request as typeof request & { settings: unknown }).settings;
      const workspace = request.workspace.root;
      expect(readFileSync(join(workspace, "CLAUDE.md"), "utf8")).toContain("Fixture instructions");
      expect(existsSync(join(workspace, ".claude/skills/start-task/SKILL.md"))).toBe(true);
      expect(env).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY"); expect(env).not.toHaveProperty("CRON_SECRET"); expect(env).not.toHaveProperty("OPENAI_API_KEY");
      expect(request.instruction).toContain("DLV-900");
      expect(request.instruction).toContain("Do not commit; the supervisor commits your work.");
      expect(request.instruction).not.toMatch(/Commit the change|commit it/);
      if (executor === "codex") {
        const config = readFileSync(join(env.CODEX_HOME, "config.toml"), "utf8");
        expect(config).toContain('forced_login_method = "chatgpt"');
        expect(config).toContain('cli_auth_credentials_store = "file"');
        if (process.platform === "win32") expect(config).toContain('[windows]\nsandbox = "unelevated"');
        else expect(config).not.toContain("[windows]");
      }
      if (executor === "claude" && process.platform === "win32") {
        expect(request.instruction).toContain("You have no shell. Before you finish, run every test file you added or changed with the era_checks run_tests tool and fix what fails.");
        expect(request.instruction).not.toContain("Finish with checks");
      } else expect(request.instruction).not.toContain("You have no shell");
      put(workspace, risk ? "src/features/accounts/change.ts" : "greeting.txt", "after\n");
      put(workspace, ".delivery-handover.json", JSON.stringify({ summary: "Changed greeting", scenarios: [{ id: "greeting", title: "Greeting", required: true, steps: [{ action: "Read greeting", expected: "after" }] }] }));
      return { status: "finished", observations: { nativeOutcome: "succeeded", usage: { input: 1, output: 1 } } };
    }, reviewSession: passingReview as never, ...options });
  const input = { file: "Delivery/4 - Checklist.md", id: "DLV-900", executor };
  return { parent, root, remote, store, lane, input, launches: () => launches, releaseFirst: () => releaseFirst(), requestedSettings: () => requestedSettings };
}
async function built(risk = false, red = false) {
  const f = await fixture(risk, red);
  const launched = await f.lane.start(f.input);
  expect(launched.ok).toBe(true);
  const id = launched.run_id!;
  await f.lane.wait(id);
  const view: LocalRunView = await f.lane.detail(id);
  return { ...f, id, view };
}
function accept(root: string, handover: { handover_id: string; revision: number }) {
  const args = { root, handover_id: handover.handover_id, revision: handover.revision, actor: "fixture-owner", now: new Date().toISOString() };
  expect(recordAvailability({ ...args, available: true, command_id: randomUUID() }).ok).toBe(true);
  expect(recordResult({ ...args, scenario_id: "greeting", result: "pass", command_id: randomUUID() }).ok).toBe(true);
  expect(signOff({ ...args, command_id: randomUUID() }).ok).toBe(true);
}
type Lane = ReturnType<typeof createLocalLane>;
/** DLV-193: until the merge preparation, and the landing it may start, have finished. */
async function settle(lane: Lane, id: string) {
  for (let round = 0; round < 10; round++) {
    await lane.wait(id);
    if (!lane.isWorking()) return;
  }
  throw new Error("Merge preparation did not settle");
}
/** DLV-193: the signed candidate's merge, prepared in the background, then the owner's Merge. */
async function mergeSigned(lane: Lane, id: string): Promise<LocalRunView> {
  await lane.prepareSigned();
  await settle(lane, id);
  await lane.merge(id);
  await settle(lane, id);
  return lane.detail(id);
}
/** DLV-195: prepare the signed candidate's merge, then the owner's choice for every conflict. */
async function prepareAndChoose(lane: Lane, id: string, choose: (key: string) => string = () => "merged"): Promise<LocalRunView> {
  await lane.prepareSigned();
  await settle(lane, id);
  const view: LocalRunView = await lane.detail(id);
  const keys = (view.integration?.conflicts ?? []).flatMap(file => file.hunks.map(hunk => `${file.side}:${file.path}#${hunk.n}`));
  if (!keys.length) return view;
  expect(view).toMatchObject({ mergeState: "ready", conflictsPending: keys.length, canMerge: false });
  await expect(lane.merge(id)).rejects.toThrow(`Choose for ${keys.length} conflict`);
  return lane.resolveConflicts(id, view.head!, Object.fromEntries(keys.map(key => [key, choose(key)])));
}
const handoverJson = (expected: string) => JSON.stringify({ summary: "Greeting",
  scenarios: [{ id: "greeting", title: "Greeting", required: true, steps: [{ action: "Read", expected }] }] });
const summaries = (view: LocalRunView) => view.activity.map((row: { summary: string | null }) => row.summary);

it("continues bulk cleanup after a selection fails its preview check", async () => {
  const f = await built();
  const record = JSON.parse(f.store.getRun(f.id).base_manifest_json);
  f.store.updateRun(f.id, { base_manifest_json: { ...record, phase: "failed" } });
  const preview = (await f.lane.storage()).runs.find(run => run.run_id === f.id)!;
  const missing = "local-" + randomUUID();
  const result = await f.lane.cleanup([
    { run_id: missing, witness: preview.witness },
    { run_id: f.id, witness: preview.witness },
  ]);
  expect(result.failed).toEqual([{ run_id: missing, reason: "unknown-local-run" }]);
  expect(result.cleaned).toMatchObject([{ run_id: f.id }]);
  expect(existsSync(record.workspace)).toBe(false);
}, 60_000);

it("records Local narration beside supervisor events and deduplicates repeated native ordinals", async () => {
  const text = "The recorded message. ".repeat(30);
  const f = await fixture(false, false, false, "claude", { session: async ({ onActivity }) => {
    const row = { seq: 0, at: "2026-11-22T12:00:00Z", kind: "message", summary: text.slice(0, 240), message_text: text };
    onActivity?.(row);
    onActivity?.(row);
    return { status: "finished", observations: { nativeOutcome: "failed", error: "Fixture stopped" } };
  } });
  const id = (await f.lane.start(f.input)).run_id!;
  await f.lane.wait(id);
  const rows = (await f.lane.detail(id)).activity;
  expect(rows.some((row: {summary: string}) => row.summary === "Native session started")).toBe(true);
  expect(rows.filter((row: {kind: string}) => row.kind === "message")).toMatchObject([
    { summary: text.slice(0, 240), message_text: text, message_excerpt: false },
  ]);
  expect(f.store.listActivity(id).find((row: { kind: string }) => row.kind === "message")?.summary).toBe(text.slice(0, 240));
  f.store.appendActivity(id, id, Array.from({ length: 245 }, (_, index) => ({ kind: "status", summary: String(index) })));
  const window = await f.lane.detail(id);
  expect(window.activity).toHaveLength(200);
  expect(window.earlier_activity).toBe(true);
  const collected = [...window.activity];
  let older = window.earlier_activity;
  while (older) {
    const page = f.lane.earlierActivity(id, collected[0].seq);
    expect(page.activity.length).toBeGreaterThan(0);
    expect(page.activity.length).toBeLessThanOrEqual(30);
    collected.unshift(...page.activity);
    older = page.more;
  }
  expect(collected.map(row => row.seq)).toEqual(f.store.listActivity(id, 1000).map((row: { seq: number }) => row.seq));
}, 60_000);

describe("Owner station comparison", () => {
  it("reads only candidate paths against either revision without accepting review", async () => {
    const f = await fixture(false, false, false, "claude", { checks: async () => [
      { name: "fixture", exit: 0, stdout: "", stderr: "", error: null, started_at: "", finished_at: "" },
    ] });
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    const view = await f.lane.detail(id);
    const request = (fields: Record<string, string>, peer = true) => routeLocal({
      method: "GET", path: "/api/delivery/v2/local/comparison", query: new URLSearchParams({ id, head: view.head, ...fields }),
      loopbackPeer: peer,
    }, { kind: "browser" }, { local: f.lane });
    expect((await request({}, false))?.status).toBe(403);
    expect((await request({}))?.json).toMatchObject({ base: view.base, head: view.head,
      files: expect.arrayContaining([{ status: "M", path: "greeting.txt" }]) });
    expect((await request({ path: "greeting.txt" }))?.json).toMatchObject({ patch: expect.stringContaining("-before\n+after") });
    put(f.root, "greeting.txt", "new owner version\n");
    put(f.root, "unrelated.txt", "other work\n");
    git(f.root, "add", "."); git(f.root, "commit", "-m", "owner changes");
    const source = git(f.root, "rev-parse", "HEAD");
    expect((await request({ against: "repo" }))?.json).toMatchObject({ base: source });
    expect((await request({ against: "repo", source, path: "greeting.txt" }))?.json).toMatchObject({ patch: expect.stringContaining("-new owner version\n+after") });
    expect((await request({ against: "repo", source: view.base, path: "greeting.txt" }))?.status).toBe(409);
    expect((await request({ against: "repo", path: "unrelated.txt" }))?.status).toBe(409);
    expect((await request({ path: "." }))?.status).toBe(409);
    expect((await request({ head: view.base }))?.status).toBe(409);
    await expect(f.lane.review(id, view.base)).rejects.toThrow("Candidate changed");
    expect((await f.lane.detail(id)).reviewed_head).toBeFalsy();
  }, 30_000);
});

describe("DLV-193 retired Refresh and Merge by hand", () => {
  it("refuses both commands at the command boundary", async () => {
    const ctx = { local: { refresh: () => { throw new Error("must not execute"); }, mergeByHand: () => { throw new Error("must not execute"); } } };
    const run_id = "local-" + randomUUID();
    for (const body of [{ action: "refresh", run_id, expected_base: "a".repeat(40), expected_head: "b".repeat(40) }, { action: "merge-by-hand", run_id }])
      expect(await routeLocal({ method: "POST", path: "/api/delivery/v2/local", body, loopbackPeer: true }, { kind: "browser" }, ctx))
        .toMatchObject({ status: 400, json: { error: "invalid-local-command" } });
  });
});

describe("DLV-159 supervisor Git limits", () => {
  const stages = ["Checking AI guidance docs...", "Checking generated agent setup...", "Checking PWA manifests...",
    "Running TypeScript check...", "Running unit tests...", "Running ESLint on staged files..."];
  function hook(root: string, source: string) {
    const script = join(root, ".git", "hook.cjs");
    put(root, ".git/hook.cjs", source);
    const quote = (value: string) => `'${value.replace(/\\/gu, "/").replace(/'/gu, `'"'"'`)}'`;
    put(root, ".git/hooks/pre-commit", `#!/bin/sh\n${quote(process.execPath)} ${quote(script)}\n`);
    git(root, "config", "core.fileMode", "false");
    // Git requires executable hooks on POSIX; Windows Git runs the shebang.
    if (process.platform !== "win32") chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  }
  it.each([2000, 31_000])("lets a successful %i ms hook reach host checks", async delay => {
    const f = await fixture(false, false, false, "claude", { limits: { hookMs: delay + 10_000 } });
    hook(f.root, `setTimeout(() => {}, ${delay});`);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view.phase).toBe("uat-ready");
    expect(view.activity.some((row: { summary: string }) => row.summary === "Host checks started")).toBe(true);
  }, 60_000);
  it("kills the timed-out hook and its child, keeps HEAD at base and names the limit", async () => {
    const f = await fixture(false, false, false, "claude", { limits: { hookMs: 1000 } });
    const pidFile = join(f.parent, "hook-pids.json");
    hook(f.root, `const {spawn}=require('node:child_process'); const fs=require('node:fs');
      const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{windowsHide:true});
      fs.writeFileSync(${JSON.stringify(pidFile)},JSON.stringify([process.pid,child.pid]));
      process.stderr.write('Running unit tests...\\n');setInterval(()=>{},1000);`);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view).toMatchObject({ phase: "failed", error: "git commit: timed out after 1 s" });
    expect(view.failure).toEqual({ code: "commit-timeout", step: "Seal", detail: "timed out after 1 s" });
    expect(JSON.parse(readFileSync(join(f.root, ".delivery/local-archive", started.run_id!, "archive.json"), "utf8")).head).toBe(view.base);
    const pids: number[] = JSON.parse(readFileSync(pidFile, "utf8"));
    expect(pids).toHaveLength(2);
    for (const pid of pids) await expect.poll(() => {
      try { process.kill(pid, 0); return true; } catch { return false; }
    }, { timeout: 5000 }).toBe(false);
  }, 60_000);
  it("records each real hook stage once in order before host checks", async () => {
    const f = await fixture();
    hook(f.root, `for(const line of ${JSON.stringify(stages)}) process.stdout.write(line+'\\n'+line+'\\n');`);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view.phase).toBe("uat-ready");
    const rows = view.activity.map((row: { summary: string }) => row.summary);
    expect(rows.slice(rows.indexOf("Committing candidate") + 1, rows.indexOf("Host checks started")).filter((row: string) => row.startsWith("Hook:")))
      .toEqual(["Hook: docs", "Hook: mirrors", "Hook: manifests", "Hook: typecheck", "Hook: tests", "Hook: lint"]);
  }, 60_000);
  it("preserves the hook's nonzero-exit error text", async () => {
    const f = await fixture();
    hook(f.root, "process.stderr.write('fixture hook rejected\\n');process.exitCode=2;");
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    expect(await f.lane.detail(started.run_id!)).toMatchObject({ phase: "failed", error: "git commit: fixture hook rejected\n",
      failure: { code: "commit-hook", step: "Seal", detail: "fixture hook rejected" } });
  }, 60_000);
  // DLV-175 (HUB-93 live run): the hook ran ESLint with zero warnings allowed on a file the
  // builder touched; the recorded detail had shown the test totals instead of the warning.
  const LINT_REFUSAL = String.raw`const fs=require('node:fs');
    if(fs.existsSync('lint-fixed.txt')) process.exit(0);
    process.stderr.write('Running unit tests...\n Test Files  3 passed (3)\n      Tests  9 passed (9)\nRunning ESLint on staged files...\n');
    process.stderr.write('C:\\fixture\\src\\WebCatalogue.tsx\n  354:9  warning  \'handleToggleFavorite\' is assigned a value but never used  no-unused-vars\n\n');
    process.stderr.write('\u2716 1 problem (0 errors, 1 warning)\n\nESLint found too many warnings (maximum: 0).\nESLint errors \u2014 fix before committing.\n');
    process.exitCode=2;`;
  /** The first call builds; the Seal fix turn (a fresh session, never a resume) runs `fix`. */
  const resumable = (fix: (workspace: string) => void, seen: { instruction: string; resume?: unknown }[] = []) =>
    async ({ request }: { request: { instruction: string; workspace: { root: string }; resume?: unknown } }) => {
      seen.push({ instruction: request.instruction, resume: request.resume });
      if (request.instruction.includes("refused by the repository pre-commit hook")) fix(request.workspace.root);
      else {
        put(request.workspace.root, "greeting.txt", "after\n");
        put(request.workspace.root, ".delivery-handover.json", JSON.stringify({ summary: "Changed greeting", scenarios: [{ id: "greeting", title: "Greeting", required: true, steps: [{ action: "Read greeting", expected: "after" }] }] }));
      }
      return { status: "finished", observations: { nativeOutcome: "succeeded" }, executionRef: { native_ref: "fixture-session" } };
    };
  it("gives the builder one fix turn when the hook refuses the commit, then seals", async () => {
    const seen: { instruction: string; resume?: unknown }[] = [];
    const f = await fixture(false, false, false, "claude", { session: resumable(workspace => put(workspace, "lint-fixed.txt", "fixed\n"), seen) as never });
    hook(f.root, LINT_REFUSAL);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view.phase).toBe("uat-ready");
    expect(seen).toHaveLength(2);
    expect(seen[0].instruction).toContain("ESLint with zero warnings allowed on every file you change");
    // A finished session's home is gone, so the fix turn starts fresh on the same worktree.
    expect(seen[1].resume).toBeUndefined();
    expect(seen[1].instruction).toContain("This worktree holds the finished candidate for DLV-900");
    expect(seen[1].instruction).toContain("refused by the repository pre-commit hook at lint");
    expect(seen[1].instruction).toContain("354:9  warning  'handleToggleFavorite'");
    const rows = view.activity.map((row: { summary: string }) => row.summary.split("\n")[0]);
    expect(rows).toEqual(expect.arrayContaining(["Seal refused at lint", "Seal fix turn finished"]));
    expect(git(view.workspace, "show", "--name-only", "--format=", "HEAD")).toContain("lint-fixed.txt");
  }, 60_000);
  it("catches the hook's lint rule before the long hook runs and fixes it first", async () => {
    const seen: { instruction: string; resume?: unknown }[] = [];
    let lints = 0;
    const lintStaged = async (workspace: string) => (lints++, existsSync(join(workspace, "lint-fixed.txt"))
      ? null : { stage: "lint", detail: "src/WebCatalogue.tsx\n  374:9  warning  'handleToggleFavorite' is assigned a value but never used" });
    const f = await fixture(false, false, false, "claude", { lintStaged, session: resumable(workspace => put(workspace, "lint-fixed.txt", "fixed\n"), seen) as never });
    hook(f.root, LINT_REFUSAL);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view.phase).toBe("uat-ready");
    expect(lints).toBe(2);
    expect(seen).toHaveLength(2);
    expect(seen[1].instruction).toContain("374:9  warning  'handleToggleFavorite'");
    const rows = view.activity.map((row: { summary: string }) => row.summary.split("\n")[0]);
    // The fix came before the first commit attempt, so the hook ran once and passed.
    expect(rows.indexOf("Seal refused at lint")).toBeLessThan(rows.indexOf("Committing candidate"));
    expect(rows.filter((row: string) => row === "Committing candidate")).toHaveLength(1);
  }, 60_000);
  it("fails Seal with the lint lines when the fix turn leaves the warning", async () => {
    const lintStaged = async () => ({ stage: "lint", detail: "src/WebCatalogue.tsx\n  374:9  warning  unused" });
    const f = await fixture(false, false, false, "claude", { lintStaged, session: resumable(() => {}) as never });
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view).toMatchObject({ phase: "failed", failure: { code: "commit-hook", step: "Seal", stage: "lint", detail: "src/WebCatalogue.tsx\n  374:9  warning  unused" } });
    expect(view.activity.some((row: { summary: string }) => row.summary === "Committing candidate")).toBe(false);
  }, 60_000);
  it("records the refusing hook step and its own lines when the fix turn does not help", async () => {
    const f = await fixture(false, false, false, "claude", { session: resumable(() => {}) as never });
    hook(f.root, LINT_REFUSAL);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(view.phase).toBe("failed");
    expect(view.failure).toMatchObject({ code: "commit-hook", step: "Seal", stage: "lint" });
    expect(view.failure!.detail).toContain("354:9  warning  'handleToggleFavorite' is assigned a value but never used");
    expect(view.failure!.detail).toContain("ESLint found too many warnings (maximum: 0).");
    expect(view.failure!.detail).not.toContain("Test Files");
  }, 60_000);
  it("keeps archived Ship and Undo unable to change the checkout", async () => {
    const f = await fixture();
    const head = git(f.root, "rev-parse", "HEAD");
    await expect(f.lane.ship()).rejects.toThrow("Ship retired");
    await expect(f.lane.undo()).rejects.toThrow("Undo retired");
    expect(git(f.root, "rev-parse", "HEAD")).toBe(head);
  });
});

describe("DLV-160 recorded failure reasons", () => {
  async function attempt(options: Parameters<typeof fixture>[4]) {
    const f = await fixture(false, false, false, "claude", options);
    const started = await f.lane.start(f.input);
    await f.lane.wait(started.run_id!);
    const view = await f.lane.detail(started.run_id!);
    expect(f.store.getRun(started.run_id!).lifecycle).toBe("CLOSED");
    // The record survives a fresh lane instance, not just the in-memory task.
    const stored = await createLocalLane({ root: f.root, store: f.store }).detail(started.run_id!);
    expect(stored.failure).toEqual(view.failure);
    return view;
  }
  it("keeps the last twenty install stderr lines and the full old-reader log", async () => {
    const stderr = Array.from({ length: 25 }, (_, i) => `install line ${i}`).join("\n") + "\n";
    const view = await attempt({ prepareDependencies: async () => ({ status: 1, stderr }) });
    expect(view.failure).toEqual({ code: "install", step: "Setup", detail: stderr.trimEnd().split("\n").slice(-20).join("\n") });
    expect(view.error).toContain("install line 0");
  }, 60_000);
  it.each(["before", "after"])("records the %s-session secret guard's own reason", async when => {
    const options = when === "before" ? {
      prepareDependencies: async (workspace: string) => {
        put(workspace, "node_modules/.pnpm/lock.yaml", readFileSync(join(workspace, "pnpm-lock.yaml"), "utf8"));
        put(workspace, ".env.local", "fixture only"); return { status: 0 };
      },
    } : {
      session: async ({ request }: { request: { workspace: { root: string } } }) => {
        put(request.workspace.root, ".env.local", "fixture only");
        return { status: "finished", observations: { nativeOutcome: "succeeded" } };
      },
    };
    const view = await attempt(options);
    expect(view.failure).toEqual({ code: "secrets", step: "Setup", detail: "worktree contains an .env file" });
  }, 60_000);
  it.each([
    { status: "failed", observations: { nativeOutcome: "failed", error: "Sandbox required but unavailable: windows is not supported", finalText: "other reason" }, detail: "Sandbox required but unavailable: windows is not supported" },
    { status: "finished", observations: { nativeOutcome: "failed", finalText: "f".repeat(450) }, detail: "f".repeat(400) },
    { status: "finished", observations: {}, detail: "no reason reported" },
  ])("keeps the native reason for $status / $detail", async ({ status, observations, detail }) => {
    const view = await attempt({ session: async () => ({ status, observations }) });
    expect(view.failure).toEqual({ code: "native-error", step: "Build", detail });
    expect(view.error).toBe(`native session failed: ${detail}`);
  }, 60_000);
  it("records a rejected native session without discarding its reason", async () => {
    const view = await attempt({ session: async () => { throw new Error("native session exited 1: fixture crash"); } });
    expect(view.failure).toEqual({ code: "native-error", step: "Build", detail: "native session exited 1: fixture crash" });
  }, 60_000);
  it("keeps the no-change ending's first four hundred characters", async () => {
    const finalText = "the workspace policy is read-only, and command execution was rejected. ".repeat(8);
    const view = await attempt({ session: async () => ({ status: "finished", observations: { nativeOutcome: "succeeded", finalText } }) });
    expect(view.failure).toEqual({ code: "no-change", step: "Build", detail: finalText.slice(0, 400) });
    expect(view.error).toBe(`candidate needs a change: ${finalText.slice(0, 400)}`);
  }, 60_000);
  it("names the failed check with decisive lines while retaining all its output", async () => {
    const raw = "check chatter\n FAIL tests/fixture.test.ts\nAssertionError: fixture mismatch\n Test Files 1 failed\n Tests 1 failed\n";
    const view = await attempt({ checks: async () => ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), exit: name === "test" ? 1 : 0, stdout: name === "test" ? raw : "", stderr: "", error: null })) });
    expect(view.failure).toEqual({ code: "checks", step: "Verify", detail: "test\n FAIL tests/fixture.test.ts\nAssertionError: fixture mismatch\n Test Files 1 failed\n Tests 1 failed" });
    expect(view.error).toContain("check chatter");
  }, 60_000);
  it("names a checker that throws before producing a result", async () => {
    const view = await attempt({ checks: async ({ onStart }) => { onStart?.("lint"); throw new Error("lint runner unavailable"); } });
    expect(view.failure).toEqual({ code: "checks", step: "Verify", detail: "lint\nlint runner unavailable" });
  }, 60_000);
  it("reports missing check results", async () => {
    const view = await attempt({ checks: async () => [] });
    expect(view.failure).toEqual({ code: "checks", step: "Verify", detail: "host checks\nexpected 4 check results, received 0" });
  }, 60_000);
  it("keeps an ordinary Git error out of the commit-hook classification", async () => {
    const view = await attempt({ run: (command, args, options) => {
      if (command === "git" && args[1] === "status" && options?.cwd?.includes("repo-delivery")) return Promise.resolve({ status: 1, stdout: "", stderr: "fixture status unavailable", error: null, signal: null });
      return runProcess(command, args, options);
    } });
    expect(view.error).toBe("git status: fixture status unavailable");
    expect(view.failure).toBeUndefined();
  }, 60_000);
  it("keeps candidate drift distinct from passed host checks", async () => {
    const view = await attempt({ checks: async ({ workspace }) => {
      put(workspace, "unexpected.txt", "changed during checks");
      return ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), exit: 0, stdout: "", stderr: "", error: null }));
    } });
    expect(view.error).toBe("candidate changed during host checks");
    expect(view.checks.every((check: { exit: number }) => check.exit === 0)).toBe(true);
    expect(view.failure).toBeUndefined();
  }, 60_000);
  // DLV-175: an absent or invalid draft is a missed UAT criterion; the run pauses for the owner instead of failing.
  it.each(["missing", "unparsable", "incomplete"])("pauses on a %s handover before Handover", async condition => {
    const f = await fixture(false, false, false, "claude", { session: async ({ request }) => {
      put(request.workspace.root, "greeting.txt", "after\n");
      if (condition !== "missing") put(request.workspace.root, ".delivery-handover.json", condition === "unparsable" ? "{bad json" : JSON.stringify({ summary: "missing scenarios" }));
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    }, checks: async () => ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), exit: 0, stdout: "", stderr: "", error: null })) });
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    const view = await f.lane.detail(id);
    expect(f.store.getRun(id).lifecycle).toBe("ACTIVE");
    expect(view).toMatchObject({ phase: "acceptance-paused", handover: null, canStop: true, canRequestChanges: true, canHandOver: false });
    expect(view.acceptance!.handover_error).toContain(`.delivery-handover.json ${condition}`);
    const uat = view.acceptance!.criteria.find((entry: { id: string }) => entry.id === "uat")!;
    expect(uat).toMatchObject({ state: "missed", by: "supervisor" });
    expect(uat.evidence.join(" ")).toContain(`.delivery-handover.json ${condition}`);
    if (condition === "incomplete") expect(uat.evidence.join(" ")).toContain("no-scenarios");
  }, 60_000);
  it("records cancellation independently of a native rejection", async () => {
    let startedNative: () => void = () => {};
    const started = new Promise<void>(resolve => { startedNative = resolve; });
    const f = await fixture(false, false, false, "claude", { session: async ({ signal }) => {
      startedNative();
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("native process stopped");
    } });
    const launched = await f.lane.start(f.input);
    await started;
    await f.lane.cancel(launched.run_id!);
    await f.lane.wait(launched.run_id!);
    expect(await f.lane.detail(launched.run_id!)).toMatchObject({ phase: "cancelled", error: "cancelled", failure: { code: "cancelled", step: "—", detail: "—" } });
  }, 60_000);
});

describe("DLV-164/165 owner questions and messages", () => {
  const question = { question: "Which greeting should ship?", header: "Greeting", multiSelect: false,
    options: [{ label: "Hello (Recommended)", description: "Matches the brief." }, { label: "Hi", description: "Shorter." }] };
  type Request = { job_id: string; instruction: string; workspace: { root: string }; resume?: { dispatch_key: string; native_ref: string } };
  type Message = { type: string; id: string; text: string };
  type Native = { request: Request; env: Record<string, string>; signal: AbortSignal; onQuestion: (value: unknown) => void;
    onDelivered: (ids: string[]) => void; onChannel: (send: (message: Message) => boolean) => void };
  const auth = { kind: "browser", actor: "fixture-owner" };
  const command = (body: Record<string, unknown>) => ({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true, body });
  const finish = (root: string, greeting: string) => {
    put(root, "greeting.txt", `${greeting}\n`);
    put(root, ".delivery-handover.json", JSON.stringify({ summary: "Changed greeting", scenarios: [{ id: "greeting", title: "Greeting", required: true, steps: [{ action: "Read greeting", expected: greeting }] }] }));
  };
  const succeeded = () => ({ status: "finished", observations: { nativeOutcome: "succeeded", usage: { input: 1, output: 1 } } });
  const parked = () => ({ status: "finished", executionRef: { native_ref: "native-1" }, observations: { nativeOutcome: "parked", parked: { id: "toolu_lane" }, usage: { input: 1, output: 1 } } });
  const told = (instruction: string) => /Answer: (\w+)/u.exec(instruction)?.[1] ?? /owner:\n(\w+)/u.exec(instruction)?.[1] ?? "none";
  /** The first segment asks and parks; a resumed segment writes what it was told. */
  const asking = (calls: Request[]) => async ({ request, onQuestion }: Native) => {
    calls.push(request);
    if (!request.resume) { onQuestion({ id: "toolu_lane", questions: [question] }); return parked(); }
    finish(request.workspace.root, told(request.instruction));
    return succeeded();
  };
  const restart = (f: Awaited<ReturnType<typeof fixture>>, session: unknown) => createLocalLane({ root: f.root, store: f.store, session: session as never, reviewSession: passingReview as never,
    authenticate: () => ({ ok: true, method: "fixture", directory: join(f.parent, "subscription") }) });
  const gate = () => { let open: () => void = () => {}; const opened = new Promise<void>(resolve => { open = resolve; }); return { open, opened }; };

  it("parks on a question with no process, survives a restart and resumes the same session with the answer", async () => {
    const calls: Request[] = [];
    const f = await fixture(false, false, false, "claude", { session: asking(calls) as never });
    const { run_id: id } = await f.lane.start(f.input);
    await f.lane.wait(id!);
    expect(calls[0].instruction).toContain("AskUserQuestion");
    expect(calls[0].instruction).toContain("(Recommended)");
    expect(calls[0].instruction).toContain("The owner may message you while you work");
    expect(await f.lane.detail(id!)).toMatchObject({ phase: "building", parked: true, interrupted: false, canMessage: true, native_ref: "native-1",
      questions: [{ id: "toolu_lane", state: "open", questions: [question] }] });
    expect(f.store.getJob(id!).status).toBe("paused");
    const lane = restart(f, asking(calls));
    expect(lane.list()[0]).toMatchObject({ active: false, ownerAction: "Question", ownerActionKind: "local-question" });
    // DLV-186: the Drive supervisor sees the question itself, activity counts and the agent's narration.
    const drive = lane.list(null, { drive: true })[0];
    expect(drive).toMatchObject({ questions: [{ id: "toolu_lane", state: "open", questions: [question] }], messages: [],
      activity: { tools: expect.any(Object), messages: expect.any(Number) }, narration: expect.any(Array), events: expect.any(Array),
      milestones: expect.arrayContaining([expect.objectContaining({ step: "Asked you a question" })]) });
    expect(lane.list()[0].questions).toBeUndefined();
    expect(await lane.detail(id!)).toMatchObject({ parked: true, interrupted: false, questions: [{ state: "open" }] });
    await expect(lane.answer(id!, "toolu_lane", {})).rejects.toThrow("answer-every-question");
    await expect(lane.answer(id!, "missing", { [question.question]: "Hello" })).rejects.toThrow("unknown-question");
    const routed = await routeLocal(command({ action: "answer", run_id: id, question_id: "toolu_lane", answers: { [question.question]: "Hello" } }), auth, { local: lane });
    expect(routed?.status).toBe(200);
    await lane.wait(id!);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ job_id: `${id}:r1`, resume: { dispatch_key: id, native_ref: "native-1" } });
    expect(calls[1].instruction).toContain(`- ${question.question}\n  Answer: Hello`);
    const view = await lane.detail(id!);
    expect(view).toMatchObject({ phase: "uat-ready", parked: false, segments: 1, canMessage: false,
      questions: [{ state: "answered", answers: { [question.question]: "Hello" }, delivered_at: expect.any(String) }] });
    expect(readFileSync(join(view.workspace, "greeting.txt"), "utf8")).toBe("Hello\n");
    expect(view.usage).toMatchObject({ input: 2, output: 2 });
    expect(f.store.listActivity(id!).map((row: { summary: string }) => row.summary)).toEqual(expect.arrayContaining(["Question: Greeting", "Waiting for owner", "Owner answered", "Session resumed"]));
    expect(lane.list()[0]).toMatchObject({ ownerActionKind: "local-review" });
    expect(await lane.answer(id!, "toolu_lane", { [question.question]: "Hello" })).toMatchObject({ ok: true, replayed: true });
    await expect(lane.answer(id!, "toolu_lane", { [question.question]: "Hi" })).rejects.toThrow("question-already-answered");
  }, 60_000);

  it("resumes a parked session with an owner message instead of an answer", async () => {
    const calls: Request[] = [];
    const f = await fixture(false, false, false, "claude", { session: asking(calls) as never });
    const { run_id: id } = await f.lane.start(f.input);
    await f.lane.wait(id!);
    expect((await routeLocal(command({ action: "message", run_id: id, text: "Howdy" }), auth, { local: f.lane }))?.status).toBe(200);
    await f.lane.wait(id!);
    expect(calls[1].instruction).toContain("Message from the owner:\nHowdy");
    const view = await f.lane.detail(id!);
    expect(view.questions).toMatchObject([{ state: "closed", answers: null, closed_at: expect.any(String) }]);
    expect(view.messages).toMatchObject([{ text: "Howdy", delivered_at: expect.any(String) }]);
    expect(readFileSync(join(view.workspace, "greeting.txt"), "utf8")).toBe("Howdy\n");
    await expect(f.lane.answer(id!, "toolu_lane", { [question.question]: "Hello" })).rejects.toThrow("question-closed");
  }, 60_000);

  it("delivers a message to a running session at its next step, without a resume", async () => {
    const calls: Request[] = [];
    const running = gate(), arrived = gate();
    let received: Message | null = null;
    const session = async ({ request, onChannel, onDelivered }: Native) => {
      calls.push(request);
      onChannel(message => { received = message; arrived.open(); return true; });
      running.open();
      await arrived.opened;
      onDelivered([received!.id]);
      finish(request.workspace.root, received!.text);
      return succeeded();
    };
    const f = await fixture(false, false, false, "claude", { session: session as never });
    const { run_id: id } = await f.lane.start(f.input);
    await running.opened;
    expect((await f.lane.detail(id!)).canMessage).toBe(true);
    await f.lane.message(id!, "Greetings");
    await f.lane.wait(id!);
    expect(calls).toHaveLength(1);
    const view = await f.lane.detail(id!);
    expect(view).toMatchObject({ phase: "uat-ready", messages: [{ text: "Greetings", delivered_at: expect.any(String) }] });
    expect(readFileSync(join(view.workspace, "greeting.txt"), "utf8")).toBe("Greetings\n");
    await expect(f.lane.message(id!, "late")).rejects.toThrow("session-not-taking-messages");
  }, 60_000);

  it("resumes before checks with a message the agent never took", async () => {
    const calls: Request[] = [];
    const running = gate(), arrived = gate();
    const session = async ({ request, onChannel }: Native) => {
      calls.push(request);
      if (request.resume) { finish(request.workspace.root, told(request.instruction)); return succeeded(); }
      onChannel(() => { arrived.open(); return true; });
      running.open();
      await arrived.opened;
      return { ...succeeded(), executionRef: { native_ref: "thread-1" } };
    };
    const f = await fixture(false, false, false, "codex", { session: session as never });
    const { run_id: id } = await f.lane.start(f.input);
    await running.opened;
    await f.lane.message(id!, "Salut");
    await f.lane.wait(id!);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ resume: { native_ref: "thread-1" } });
    expect(calls[1].instruction).toContain("Message from the owner:\nSalut");
    expect(await f.lane.detail(id!)).toMatchObject({ phase: "uat-ready", messages: [{ delivered_at: expect.any(String) }] });
  }, 60_000);

  it("takes an answer given while the session winds down and resumes at once", async () => {
    const calls: Request[] = [];
    const asked = gate(), release = gate();
    const session = async ({ request, onQuestion }: Native) => {
      calls.push(request);
      if (request.resume) { finish(request.workspace.root, told(request.instruction)); return succeeded(); }
      onQuestion({ id: "toolu_lane", questions: [question] });
      asked.open();
      await release.opened;
      return parked();
    };
    const f = await fixture(false, false, false, "claude", { session: session as never });
    const { run_id: id } = await f.lane.start(f.input);
    await asked.opened;
    expect(await f.lane.answer(id!, "toolu_lane", { [question.question]: "Hi" })).toEqual({ ok: true });
    release.open();
    await f.lane.wait(id!);
    expect(calls).toHaveLength(2);
    expect(await f.lane.detail(id!)).toMatchObject({ phase: "uat-ready", parked: false });
    expect(f.store.listActivity(id!).map((row: { summary: string }) => row.summary)).not.toContain("Waiting for owner");
  }, 60_000);

  it("cancels a parked session directly and refuses later answers and messages", async () => {
    const calls: Request[] = [];
    const f = await fixture(false, false, false, "claude", { session: asking(calls) as never });
    const { run_id: id } = await f.lane.start(f.input);
    await f.lane.wait(id!);
    await f.lane.cancel(id!);
    expect(await f.lane.detail(id!)).toMatchObject({ phase: "cancelled", parked: false, questions: [{ state: "closed" }] });
    await expect(f.lane.answer(id!, "toolu_lane", { [question.question]: "Hello" })).rejects.toThrow("question-closed");
    await expect(f.lane.message(id!, "hello?")).rejects.toThrow("session-not-taking-messages");
    expect(calls).toHaveLength(1);
  }, 60_000);

  it("fails a session that parks without a recorded question rather than waiting forever", async () => {
    const f = await fixture(false, false, false, "claude", { session: (async () => parked()) as never });
    const { run_id: id } = await f.lane.start(f.input);
    await f.lane.wait(id!);
    expect(await f.lane.detail(id!)).toMatchObject({ phase: "failed", error: expect.stringContaining("parked without a recorded question") });
  }, 60_000);

  it("gives Local Codex the ask_owner tool through its private config", async () => {
    let config = "", instruction = "";
    const f = await fixture(false, false, false, "codex", { session: (async ({ request, env }: Native) => {
      config = readFileSync(join(env.CODEX_HOME, "config.toml"), "utf8");
      instruction = request.instruction;
      finish(request.workspace.root, "after");
      return succeeded();
    }) as never });
    const { run_id: id } = await f.lane.start(f.input);
    await f.lane.wait(id!);
    expect(config).toContain("[mcp_servers.era_owner]");
    expect(config).toContain(JSON.stringify(process.execPath));
    expect(config).toMatch(/local-ask-mcp\.mjs/u);
    expect(instruction).toContain("call the ask_owner tool");
    expect(instruction).not.toContain("AskUserQuestion");
  }, 60_000);
});

describe("Local history reads", () => {
  function history(head: string | null = null, phase = "failed") {
    const data = { lane: "local", phase, workspace: "missing-history-worktree", base: "base", head, checks: [], risk: { required: false, flagged: [] } };
    const run = vi.fn(async (_command: string, _args: string[], _options?: unknown) => ({ status: 0, stdout: "candidate\n", stderr: "", error: null, signal: null }));
    const store = { getRun: () => ({ base_manifest_json: JSON.stringify(data) }), getJob: () => null, listActivity: () => [{ summary: "Retained failure" }] };
    return { lane: createLocalLane({ root: temp(), store, run }), run };
  }
  it("opens a failed attempt without inspecting its unrelated worktree diff", async () => {
    const f = history();
    expect(await f.lane.detail("history")).toMatchObject({ phase: "failed", canShip: false, activity: [{ summary: "Retained failure" }] });
    expect(f.run).not.toHaveBeenCalled();
  });
  it("polls candidate identity without reading changed blobs", async () => {
    const f = history("candidate");
    await f.lane.detail("history");
    expect(f.run.mock.calls.map(call => call[1][1])).toEqual(["rev-parse", "status"]);
  });
  it("refuses review when fresh inspection fails", async () => {
    const f = history("candidate", "uat-ready");
    f.run.mockImplementation(async (_command, args) => ({ status: args[1] === "diff" ? 1 : 0, stdout: args[1] === "rev-parse" ? "candidate\n" : "", stderr: "", error: null, signal: null }));
    await expect(f.lane.review("history")).rejects.toThrow("candidate-changed");
  });
  it("keeps a failed historical run closed when an old client requests review", async () => {
    const f = history("candidate");
    await expect(f.lane.review("history")).rejects.toThrow("ready to test");
    expect(f.run).not.toHaveBeenCalled();
  });
});

describe("versioned Local guardrails", () => {
  it("authenticates a subscription despite unrelated PM host API configuration, preserving custom credential paths", () => {
    const home = temp();
    const directory = join(home, "custom-claude");
    put(directory, ".credentials.json", JSON.stringify({ claudeAiOauth: { accessToken: "synthetic", subscriptionType: "pro", scopes: ["user:inference"] } }));
    const env = { CLAUDE_CONFIG_DIR: directory, ANTHROPIC_API_KEY: "synthetic-app-key", AZURE_TTS_KEY: "synthetic-speech-key", AZURE_TTS_REGION: "fixture" };
    expect(localWorkerSubscription("claude", { env, home })).toMatchObject({ ok: true, method: "claude.ai", directory });
    expect(() => localSubscription("claude", { env, home })).toThrow("API or alternate-provider");
    expect(env.ANTHROPIC_API_KEY).toBe("synthetic-app-key");
    put(directory, ".credentials.json", JSON.stringify({ apiKey: "synthetic" }));
    expect(() => localWorkerSubscription("claude", { env, home })).toThrow("Claude subscription login required");
  });
  it.each([
    ["src/features/accounts/a.ts", "money", ""], ["src/lib/schedule/a.ts", "recurrence", ""],
    ["src/app/api/notes/route.ts", "auth-household", 'import { supabaseAdmin } from "@/lib/supabase/admin"'],
    ["src/lib/accountAccess.ts", "auth-household", ""], ["migrations/new.sql", "schema", ""], ["CLAUDE.md", "rules", ""],
    [".codex/hooks.json", "rules", ""], ["src/a.ts", "recurrence", 'import { RRule } from "rrule"'],
  ])("flags %s", (path, domain, before) => expect(classifyLocalDiff([{ path, before, after: "" }]).flagged[0].domains).toContain(domain));
  it("allows an ordinary diff and excludes every non-allowlisted variable", () => {
    expect(classifyLocalDiff([{ path: "greeting.txt" }]).required).toBe(false);
    expect(localEnvironment({ PATH: "bin", SUPABASE_SERVICE_ROLE_KEY: "secret", CRON_SECRET: "secret", OPENAI_API_KEY: "secret", NODE_OPTIONS: "--require evil", OTHER_SECRET: "secret" })).toEqual({ PATH: "bin" });
  });
  it("refuses API-key and unknown sign-ins without exposing credentials", () => {
    const home = temp();
    put(home, ".codex/auth.json", JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "synthetic", account_id: "fixture" } }));
    expect(localSubscription("codex", { home, env: {} }).method).toBe("chatgpt");
    expect(() => localSubscription("codex", { home, env: { OPENAI_API_KEY: "bad" } })).toThrow("subscription-only");
    put(home, ".codex/auth.json", JSON.stringify({ OPENAI_API_KEY: "bad" }));
    expect(() => localSubscription("codex", { home, env: {} })).toThrow("subscription-only");
  });
  it("refuses ignored nested env files and mismatched installed locks", () => {
    const root = temp(); put(root, "nested/.env.local", "fixture");
    expect(() => assertNoLocalSecrets(root)).toThrow(".env");
    put(root, "pnpm-lock.yaml", "a"); put(root, "node_modules/.pnpm/lock.yaml", "b");
    expect(installedDependencies(root)).toBe(false);
  });
  it("loads Claude project skills/hooks with a sandbox whenever a shell is available", () => {
    const options = buildSessionOptions({ workspaceRoot: temp(), local: true, env: { PATH: "fixture" } });
    expect(options.settingSources).toEqual(["project"]); expect(options.skills).toBe("all");
    expect(options.sandbox).toEqual(process.platform === "win32" ? { enabled: false } : { enabled: true, failIfUnavailable: true });
    expect(options.tools.includes("Bash")).toBe(options.sandbox.enabled);
    if (!options.sandbox.enabled) expect(options.disallowedTools).toContain("Bash");
    // DLV-179: a shell-less session also raises the CLI's MCP call limit above the test tool's.
    expect(options.env).toEqual(options.sandbox.enabled ? { PATH: "fixture" } : { PATH: "fixture", MCP_TOOL_TIMEOUT: "660000" });
  });
  it("snapshots the real Node environment without attempting to freeze the host object", () => {
    const options = buildSessionOptions({ workspaceRoot: temp(), local: true, env: process.env });
    expect(options.env).not.toBe(process.env);
    expect(Object.isFrozen(options.env)).toBe(true);
    expect(Object.isFrozen(process.env)).toBe(false);
    expect(options.tools.includes("Bash")).toBe(options.sandbox.enabled);
    const custom = { PATH: "fixture" };
    const snapshot = buildSessionOptions({ workspaceRoot: temp(), local: true, env: custom });
    custom.PATH = "changed";
    expect(snapshot.env.PATH).toBe("fixture");
  });
});

describe("loopback bootstrap", () => {
  it("pairs a fresh same-origin loopback browser with cookie and CSRF, never LAN or spoofed origin", () => {
    const root = temp(); const headers = { host: "127.0.0.1:4317", "sec-fetch-site": "same-origin" };
    const boot = loopbackBrowserSession({ root, headers, loopbackPeer: true })!;
    expect(boot.view.paired).toBe(true);
    const cookie = boot.cookie!.split(";")[0];
    expect(authenticateLocal({ root, headers: { ...headers, cookie, "x-era-csrf": boot.view.csrf } }).ok).toBe(true);
    expect(authenticateLocal({ root, headers: { ...headers, cookie } }).ok).toBe(false);
    expect(sessionView({ root, headers: { cookie } }).paired).toBe(true);
    expect(loopbackBrowserSession({ root, headers, loopbackPeer: false })).toBeNull();
    expect(loopbackBrowserSession({ root, headers: { ...headers, host: "192.168.1.2" }, loopbackPeer: true })).toBeNull();
    expect(loopbackBrowserSession({ root, headers: { ...headers, "sec-fetch-site": "cross-site" }, loopbackPeer: true })).toBeNull();
    expect(loopbackBrowserSession({ root, headers: { ...headers, origin: "http://127.0.0.1:9999" }, loopbackPeer: true })).toBeNull();
  });
});

describe("Local worktree to owner merge and revert", () => {
  it("provisions Codex's private sandbox config and lets the supervisor commit and check uncommitted work", async () => {
    const f = await fixture(false, false, false, "codex");
    const launched = await f.lane.start(f.input);
    expect(launched.ok).toBe(true);
    await f.lane.wait(launched.run_id!);
    const view = await f.lane.detail(launched.run_id!);
    expect(view.phase).toBe("uat-ready");
    expect(view.head).not.toBe(view.base);
    expect(view.checks.map((check: { exit: number }) => check.exit)).toEqual([0, 0, 0, 0]);
  }, 60_000);
  it("projects actual execution, terminal failure and interrupted work without inventing owner gates", async () => {
    const f = await fixture(false, false, true);
    const start = await f.lane.start(f.input);
    expect(f.lane.list()[0]).toMatchObject({ lane: "local", active: true, ownerActionKind: "none" });
    await expect.poll(f.launches).toBe(1);
    f.releaseFirst();
    await f.lane.wait(start.run_id!);
    expect(f.lane.list()[0]).toMatchObject({ active: false, lifecycle: "CLOSED", closed_outcome: "failed", ownerActionKind: "none" });
    const old = await f.lane.detail(start.run_id!);
    const retry = await f.lane.start(f.input);
    await f.lane.wait(retry.run_id!);
    const next = await f.lane.detail(retry.run_id!);
    expect(next.workspace).not.toBe(old.workspace);
    expect(next.branch).not.toBe(old.branch);
    expect(existsSync(old.workspace)).toBe(false);
    expect(existsSync(join(f.root, ".delivery/local-archive", start.run_id!, "diff.patch"))).toBe(true);
    expect((await f.lane.detail(start.run_id!)).error).toBe("synthetic native startup failure");
    expect(f.lane.list().find((row: { run_id: string }) => row.run_id === retry.run_id)).toMatchObject({ active: false, ownerActionKind: "local-review" });
    const restarted = createLocalLane({ root: f.root, store: f.store });
    const row = f.store.getRun(start.run_id!);
    const data = JSON.parse(row.base_manifest_json);
    f.store.updateRun(start.run_id!, { lifecycle: "ACTIVE", base_manifest_json: { ...data, phase: "preparing" } });
    expect(restarted.list().find((row: { run_id: string }) => row.run_id === start.run_id)).toMatchObject({ active: false, ownerAction: "Interrupted", ownerActionKind: "inspect-session" });
    expect((await restarted.detail(start.run_id!)).interrupted).toBe(true);
  }, 60_000);
  it("retains refused Local Starts in the existing launch store and replays a UUID once", async () => {
    const f = await fixture();
    put(f.root, "pending.txt", "dirty source\n");
    const request = { method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
      body: { ...f.input, action: "start", command_id: randomUUID() } };
    const ctx = { local: f.lane, store: f.store };
    const auth = { kind: "browser", actor: "fixture-owner" };
    expect((await routeLocal(request, auth, ctx))?.status).toBe(409);
    expect(listStewardRequests(f.store, 180_000)).toMatchObject([{ status: "blocked", workId: "DLV-900", run_id: null }]);
    const again = await routeLocal(request, auth, ctx);
    expect(again?.status).toBe(409);
    expect(listStewardRequests(f.store, 180_000)).toHaveLength(1);
    expect(f.launches()).toBe(0);
    git(f.root, "add", "pending.txt"); git(f.root, "commit", "-m", "fixture source update");
    request.body.command_id = randomUUID();
    const getPlan = await routeLocal({ method: "GET", path: "/api/delivery/v2/local/start-plan", loopbackPeer: true,
      query: new URLSearchParams({ id: f.input.id, file: f.input.file }) }, auth, ctx);
    expect(getPlan?.status).toBe(200);
    const plan = getPlan!.json;
    expect(plan.commands[0]).toContain(git(f.root, "rev-parse", "HEAD"));
    Object.assign(request.body, { start_nonce: plan.start_nonce, preview_id: plan.token });
    const started = await routeLocal(request, auth, ctx);
    expect(started?.status).toBe(200);
    const replayed = await routeLocal(request, auth, ctx);
    expect(replayed?.json.run_id).toBe(started?.json.run_id);
    await f.lane.wait(started!.json.run_id);
    expect(f.launches()).toBe(1);
  }, 60_000);
  it("validates and passes the selected model and effort into the native session", async () => {
    const f = await fixture();
    await expect(f.lane.start({ ...f.input, model: "missing" })).rejects.toThrow("not in this installation");
    await expect(f.lane.start({ ...f.input, model: "disabled-claude" })).rejects.toThrow("disabled");
    await expect(f.lane.start({ ...f.input, model: "fixture-claude", effort: "high" })).rejects.toThrow("does not offer");
    expect(f.launches()).toBe(0);
    const result = await f.lane.start({ ...f.input, model: "fixture-claude", effort: "medium" });
    await f.lane.wait(result.run_id!);
    expect(f.requestedSettings()).toMatchObject({ executor: "claude", model: "fixture-claude", effort: "medium", catalog_revision: 1 });
    const recorded = f.lane.list().find((row: { run_id: string }) => row.run_id === result.run_id);
    expect(recorded).toMatchObject({ model: "fixture-claude", effort: "medium" });
  }, 60_000);
  it("runs all four real host commands and records their output in the shared session", async () => {
    const f = await built();
    expect(f.view.phase).toBe("uat-ready"); expect(relative(f.root, f.view.workspace).startsWith("..")).toBe(true);
    expect(git(f.view.workspace, "branch", "--show-current")).toBe("delivery/DLV-900");
    expect(f.view.checks.map(c => c.name)).toEqual(["typecheck", "lint", "test", "pm:lint"]);
    expect(f.view.checks.every(c => c.exit === 0 && c.stdout.includes("host output"))).toBe(true);
    const activity: string[] = f.store.listActivity(f.id).map((row: { summary: string }) => row.summary);
    const commands = activity.filter(line => line.startsWith('["git"')).map(line => JSON.parse(line));
    expect(commands).toEqual([
      ["git", "--no-optional-locks", "worktree", "add", "-b", f.view.branch, f.view.workspace, f.view.base],
      ["git", "--no-optional-locks", "add", "--all"],
      ["git", "--no-optional-locks", "commit", "-m", "Build DLV-900"],
    ]);
    expect(activity.filter(line => line.startsWith("Git exit 0"))).toHaveLength(3);
    expect(activity.filter(line => !line.startsWith('["git"') && !line.startsWith("Git exit"))).toEqual([
      "Installing dependencies", "Native session started", "Seal pre-check: lint", "Committing candidate", "Host checks started",
      "typecheck started", "typecheck: 0", "lint started", "lint: 0", "test started", "test: 0",
      "pm:lint started", "pm:lint: 0", "Acceptance check started", "Acceptance reviewer started", "AI check · 3 met · 0 missed · 0 unclear",
      "Freezing handover", "Ready for owner UAT",
    ]); expect(f.launches()).toBe(1);
    expect((await f.lane.start(f.input)).run_id).toBe(f.id); expect(f.launches()).toBe(1);
    expect(await f.lane.detail(f.id)).toMatchObject({ canShip: false });
    // Confined lifecycle cannot apply, count or recover Local jobs.
    const journey = createJourney({ root: f.root, pmRel: PM, store: f.store });
    expect(journey.list()).toEqual([]); expect(journey.detail(f.id).ok).toBe(false);
  }, 60_000);
  it("keeps exactly three blockers and treats other gates as advisory", async () => {
    const f = await fixture(); const result = await f.lane.readiness(f.input);
    expect(LOCAL_LAUNCH_GATES).toEqual(["source", "authentication", "environment"]); expect(LAUNCH_GATES).toHaveLength(11);
    expect(result.ready).toBe(true); expect(result.facts.budget.state).toBe("advisory");
    put(f.root, "dirty.txt", "dirty"); expect((await f.lane.readiness(f.input)).facts.source.state).toBe("blocked");
    expect((await f.lane.start(f.input)).ok).toBe(false); expect(f.launches()).toBe(0);
  }, 60_000);
  it("refuses red checks without producing a ready handover", async () => {
    const f = await built(false, true); expect(f.view.phase).toBe("failed"); expect(f.view.canShip).toBe(false);
    expect(f.view.checks.find(c => c.name === "lint")?.exit).toBe(1); expect(f.view.handover).toBeNull();
  }, 60_000);
  it("refuses legacy Ship and Undo even for an approved candidate", async () => {
    const f = await built(true);
    accept(f.root, f.view.handover!);
    await f.lane.review(f.id);
    await expect(f.lane.ship()).rejects.toThrow("retired");
    await expect(f.lane.undo()).rejects.toThrow("retired");
    expect(git(f.root, "rev-parse", "HEAD")).toBe(f.view.base);
    expect(git(f.remote, "rev-parse", "main")).toBe(f.view.base);
  }, 60_000);
  it("allows an unflagged candidate without opening review and refuses retracted UAT", async () => {
    const f = await built(); accept(f.root, f.view.handover!); expect((await f.lane.detail(f.id)).canMerge).toBe(true);
    const h = f.view.handover!;
    expect(retractSignOff({ root: f.root, handover_id: h.handover_id, revision: h.revision, actor: "fixture-owner", command_id: randomUUID(), now: new Date().toISOString() }).ok).toBe(true);
    expect((await f.lane.detail(f.id)).canMerge).toBe(false);
  }, 60_000);
  it("invalidates UAT and review on a changed branch head", async () => {
    const f = await built(true); accept(f.root, f.view.handover!); await f.lane.review(f.id);
    vi.stubEnv("GIT_INDEX_FILE", ".git/index");
    put(f.view.workspace, "later.txt", "later"); git(f.view.workspace, "add", "."); git(f.view.workspace, "commit", "-m", "later");
    expect((await f.lane.detail(f.id)).canMerge).toBe(false); await expect(f.lane.merge(f.id)).rejects.toThrow();
  }, 60_000);
  // DLV-194: a real problem ERA found in a flagged file does not hold the merge; it becomes a follow-up.
  it("records a Flag as a follow-up report, counts the flagged files as reviewed and refuses it before Sign off", async () => {
    const f = await built(true);
    await expect(f.lane.flag(f.id, f.view.head!, "Alerts reset")).rejects.toThrow("Sign off first");
    accept(f.root, f.view.handover!);
    expect((await f.lane.detail(f.id)).canMerge).toBe(false);
    await expect(f.lane.flag(f.id, "0".repeat(40), "Alerts reset")).rejects.toThrow("Candidate changed");
    await expect(f.lane.flag(f.id, f.view.head!, "   ")).rejects.toThrow("Say what ERA found");
    const view = await f.lane.flag(f.id, f.view.head!, "Saving a location resets the event's alerts in change.ts");
    expect(view.canMerge).toBe(true);
    expect(view.flags).toEqual([expect.objectContaining({ head: f.view.head, note: "Saving a location resets the event's alerts in change.ts" })]);
    const thread = view.handover!.feedback.find((entry: { thread_id: string }) => entry.thread_id === view.flags![0].thread_id);
    expect(thread).toMatchObject({ state: "dispositioned", classification: "bug", disposition: { kind: "follow-up" } });
    expect(view.handover!.acceptance.state).toBe("accepted");
    const request = { method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true };
    expect((await routeLocal({ ...request, body: { action: "flag", run_id: f.id, expected_head: f.view.head, note: "" } }, { kind: "browser" }, { local: f.lane }))?.status).toBe(400);
  }, 60_000);
  it("refuses relay/Steward Ship and invalid action payloads at the command boundary", async () => {
    const ctx = { local: { ship: () => { throw new Error("must not execute"); } } };
    const request = { method: "POST", path: "/api/delivery/v2/local", body: { action: "ship", run_id: "local-" + randomUUID() }, loopbackPeer: true };
    expect((await routeLocal(request, { kind: "bridge" }, ctx))?.status).toBe(403);
    expect((await routeLocal(request, { kind: "steward" }, ctx))?.status).toBe(403);
    expect((await routeLocal({ ...request, loopbackPeer: false }, { kind: "browser" }, ctx))?.status).toBe(403);
    expect((await routeLocal({ ...request, body: { action: "shell" } }, { kind: "browser" }, ctx))?.status).toBe(400);
  });
});

describe("DLV-161 Ship, Undo and command recovery / R121 interrupted attempts", () => {
  const checks: typeof import("../../scripts/delivery-v2/local-process.mjs").hostChecks = async () =>
    ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), exit: 0, stdout: "fixture replay", stderr: "", error: null }));
  async function ready(options: Parameters<typeof fixture>[4] = {}) {
    const f = await fixture(false, false, false, "claude", { checks, ...options });
    const started = await f.lane.start(f.input), id = started.run_id!;
    await f.lane.wait(id);
    const view = await f.lane.detail(id);
    expect(view.phase).toBe("uat-ready");
    accept(f.root, view.handover!);
    return { ...f, id, view };
  }
  function setPhase(f: Awaited<ReturnType<typeof ready>>, phase: string) {
    const row = f.store.getRun(f.id);
    f.store.updateRun(f.id, { lifecycle: "ACTIVE", base_manifest_json: { ...JSON.parse(row.base_manifest_json), phase } });
  }
  /** The repository's pre-commit hook; worktrees share it. */
  function hook(root: string, script: string) {
    put(root, ".git/hooks/pre-commit", script);
    if (process.platform !== "win32") chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  }
  it("refuses a candidate that ticked its own row before touching main", async () => {
    const f = await ready({ session: async ({ request }) => {
      const workspace = request.workspace.root;
      const checklist = `${PM}/Delivery/4 - Checklist.md`;
      put(workspace, checklist, readFileSync(join(workspace, checklist), "utf8").replace("[ ] **DLV-900**", "[x] **DLV-900**"));
      put(workspace, "greeting.txt", "after\n");
      put(workspace, ".delivery-handover.json", handoverJson("after"));
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    } });
    expect(await f.lane.prepareSigned()).toEqual([f.id]);
    await settle(f.lane, f.id);
    expect(await f.lane.detail(f.id)).toMatchObject({ phase: "uat-ready", mergeState: "failed", canMerge: true,
      integration: { state: "failed", error: "candidate-edits-pm-row" } });
    await f.lane.merge(f.id);
    await settle(f.lane, f.id);
    expect((await f.lane.detail(f.id)).integration).toMatchObject({ state: "failed", error: "candidate-edits-pm-row", requested: false });
    expect(git(f.root, "rev-parse", "HEAD")).toBe(f.view.base);
    expect(git(f.root, "status", "--porcelain")).toBe("");
  }, 60_000);
  it("gives the merged code one AI fix turn when the repository's commit check refuses it", async () => {
    const fixes: string[] = [];
    const f = await ready({ session: async ({ request }) => {
      const workspace = request.workspace.root;
      if (String(request.job_id).includes(":merge-fix:")) {
        fixes.push(request.instruction);
        put(workspace, "greeting.txt", "fixed after\n");
      } else {
        put(workspace, "greeting.txt", "after\n");
        put(workspace, ".delivery-handover.json", handoverJson("after"));
      }
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    } });
    // Installed after the build: only the merge commit meets it.
    hook(f.root, "#!/bin/sh\nif grep -qx after greeting.txt; then echo 'fixture hook rejected' >&2; exit 1; fi\n");
    const view = await mergeSigned(f.lane, f.id);
    expect(view).toMatchObject({ phase: "committed", integration: { fixed: { stage: null, detail: expect.stringContaining("fixture hook rejected") } } });
    expect(fixes).toHaveLength(1);
    expect(fixes[0]).toContain("fixture hook rejected");
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe("fixed after");
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("fixed after\n");
    expect(git(f.root, "status", "--porcelain")).toBe("");
  }, 60_000);
  it("stops at Merge with the check's output when the fix turn does not satisfy it", async () => {
    const f = await ready({ session: async ({ request }) => {
      if (!String(request.job_id).includes(":merge-fix:")) {
        put(request.workspace.root, "greeting.txt", "after\n");
        put(request.workspace.root, ".delivery-handover.json", handoverJson("after"));
      }
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    } });
    hook(f.root, "#!/bin/sh\necho 'fixture hook rejected' >&2\nexit 1\n");
    await f.lane.prepareSigned();
    await settle(f.lane, f.id);
    const view = await f.lane.detail(f.id);
    expect(view).toMatchObject({ phase: "uat-ready", mergeState: "failed", canMerge: true, integration: { state: "failed",
      error: "Checks failed at the commit hook on the merged code", failure: { step: "Merge", detail: expect.stringContaining("fixture hook rejected") } } });
    expect(summaries(view)).toContain("Merge · AI fixing the checks");
    expect(git(f.root, "rev-parse", "HEAD")).toBe(f.view.base);
    expect(git(f.root, "status", "--porcelain")).toBe("");
  }, 60_000);
  it("lands exactly the run and its PM receipt, keeps the owner's index, and pushes to internal", async () => {
    const f = await ready({ session: async ({ request }) => {
      const workspace = request.workspace.root;
      rmSync(join(workspace, "greeting.txt"));
      put(workspace, "new[1].txt", "introduced\n");
      put(workspace, ".delivery-handover.json", handoverJson("introduced"));
      return {status:"finished",observations:{nativeOutcome:"succeeded"}};
    }});
    const internal = join(f.parent, "internal.git");
    const post = async (lane: Lane, body: Record<string, unknown>) => {
      const result = await routeLocal({method:"POST",path:"/api/delivery/v2/local",body,loopbackPeer:true},
        {kind:"browser",actor:"fixture-owner"},{local:lane});
      expect(result?.status, JSON.stringify(result?.json)).toBe(200);
      return result!.json;
    };
    git(f.parent,"init","--bare",internal); git(f.root,"remote","add","internal",internal);
    const parallelChecklist = PM+"/Budget/4 - Checklist.md";
    put(f.root,PM+"/_index.md","# Delivery\n<!-- pm:generated:start -->\n<!-- pm:generated:end -->\n");
    put(f.root,parallelChecklist,"# Budget\n## Now\n- [ ] **BUD-1** Committed label _(friction - S)_\n");
    git(f.root,"add","--",PM+"/_index.md",parallelChecklist);
    git(f.root,"commit","-m","Existing PM index");
    git(f.root,"push","internal","main");
    const old = git(f.remote,"rev-parse","main");
    const internalBase = git(internal,"rev-parse","main");
    put(f.root,parallelChecklist,"# Budget\n## Now\n- [ ] **BUD-1** Private editor draft _(friction - S)_\n");
    put(f.root, "owner.txt", "already staged\n"); git(f.root, "add", "owner.txt");
    put(f.root, "owner.txt", "further edit\n");
    expect(await post(f.lane, {action:"merge",run_id:f.id})).toMatchObject({ mergeState: "preparing", integration: { requested: true } });
    await settle(f.lane, f.id);
    expect(await f.lane.detail(f.id)).toMatchObject({ phase: "committed", committed: { via: "merge" } });
    expect(git(f.root,"show","-s","--format=%s","HEAD")).toBe("DLV-900 Change the greeting");
    expect(git(f.root,"rev-parse","HEAD^")).toBe(internalBase);
    const landed = git(f.root,"-c","core.quotePath=false","diff","--name-only","HEAD^","HEAD").split("\n");
    expect(landed).toEqual(expect.arrayContaining(["greeting.txt","new[1].txt",PM+"/_index.md",PM+"/Delivery/4 - Checklist.md"]));
    for (const path of ["owner.txt", parallelChecklist, ".delivery-handover.json"]) expect(landed).not.toContain(path);
    expect(git(f.root,"show","HEAD:"+PM+"/_index.md")).toContain("Committed label");
    expect(git(f.root,"show","HEAD:"+PM+"/_index.md")).not.toContain("Private editor draft");
    expect(readFileSync(join(f.root,parallelChecklist),"utf8")).toContain("Private editor draft");
    expect(git(f.root,"show","HEAD:new[1].txt")).toBe("introduced");
    expect(readFileSync(join(f.root,"new[1].txt"),"utf8")).toBe("introduced\n");
    expect(existsSync(join(f.root,"greeting.txt"))).toBe(false);
    expect(git(f.root,"diff","--cached","--name-only")).toBe("owner.txt");
    expect(git(f.root,"show",":owner.txt")).toBe("already staged");
    expect(readFileSync(join(f.root,"owner.txt"),"utf8")).toBe("further edit\n");
    expect(git(f.remote,"rev-parse","main")).toBe(old);
    const destination = await f.lane.inspectPushDestination();
    await expect(f.lane.configurePush("stale-destination")).rejects.toThrow("Push URL changed");
    expect(await post(f.lane,{action:"configure-push",expected_url:destination})).toMatchObject({setting:{remote:"internal",branch:"main"}});
    put(f.root,"parallel.txt","another owner commit\n");
    git(f.root,"add","--","parallel.txt"); git(f.root,"commit","--only","-m","Parallel work","--","parallel.txt");
    const reviewedHead = git(f.root,"rev-parse","HEAD");
    expect(git(f.root,"diff","--cached","--name-only")).toBe("owner.txt");
    const restarted = createLocalLane({root:f.root,store:f.store});
    const pushPlan = (await restarted.detail(f.id)).publication!;
    expect(pushPlan.commands[0]).toContain("--force-with-lease=refs/heads/main:"+internalBase);
    expect(pushPlan.outgoing).toHaveLength(2);
    await expect(restarted.push(f.id,"outdated")).rejects.toThrow("preview changed");
    const pushed = await post(restarted, {action:"push",run_id:f.id,preview_id:pushPlan.token});
    expect(pushed.pushed).toMatchObject({remote:"internal",branch:"main",sha:reviewedHead});
    expect(git(internal,"rev-parse","main")).toBe(reviewedHead);
    expect(git(f.remote,"rev-parse","main")).toBe(old);
    expect(pushed.publication_log.map((r: {argv:string[]})=>r.argv)).toEqual(pushPlan.commands);
    await restarted.push(f.id,pushPlan.token);
    expect(git(f.root,"diff","--cached","--name-only")).toBe("owner.txt");
  }, 80_000);

  it("refuses a repointed push destination", async () => {
    const f = await ready();
    git(f.root,"remote","add","internal",f.remote);
    await expect(f.lane.configurePush()).rejects.toThrow("points to origin");
    expect(f.lane.pushSettings()).toBe(null);
  }, 60_000);

  it("verifies an owner's manual push with a remote read and keeps the merge receipt", async () => {
    const f = await ready(), internal = join(f.parent,"internal.git");
    git(f.parent,"init","--bare",internal); git(f.root,"remote","add","internal",internal);
    git(f.root,"push","internal","main"); await f.lane.configurePush();
    const merged = await mergeSigned(f.lane, f.id);
    git(f.root,"push","internal","main");
    const plan = (await f.lane.detail(f.id)).publication!;
    const check = ["git","ls-remote","--refs","internal","refs/heads/main"];
    expect(plan).toMatchObject({recover:true,outgoing:[],commands:[check]});
    // A stale local tracking ref alone cannot establish Pushed.
    git(internal,"update-ref","refs/heads/main",f.view.base);
    await expect(f.lane.push(f.id,plan.token!)).rejects.toThrow("Remote confirmation failed");
    expect((await f.lane.detail(f.id)).phase).toBe("committed");
    git(f.root,"push","internal","main");
    const confirmed = await f.lane.push(f.id,plan.token!);
    expect(confirmed.pushed).toMatchObject({sha:merged.committed!.sha,evidence:"verified-external"});
    expect(confirmed.publication_log.at(-1).argv).toEqual(check);
    expect(confirmed.publication_log.some((r: {argv:string[]}) => r.argv[1] === "push")).toBe(false);
    expect(git(f.remote,"rev-parse","main")).toBe(f.view.base);
  }, 60_000);

  it("stops at Merge when a folder in your checkout stands where a landed file goes, without touching your bytes", async () => {
    const f = await ready({session: async ({request}) => {
      const workspace = request.workspace.root;
      rmSync(join(workspace,"greeting.txt"));
      put(workspace,"new.txt","candidate content\n");
      put(workspace,".delivery-handover.json",handoverJson("after"));
      return {status:"finished",observations:{nativeOutcome:"succeeded"}};
    }});
    put(f.root,".git/info/exclude","new.txt\ngreeting.txt/\n");
    put(f.root,"new.txt","ignored owner file\n");
    rmSync(join(f.root,"greeting.txt")); put(f.root,"greeting.txt/owner.txt","ignored owner child\n");
    const view = await f.lane.detail(f.id);
    expect(view.mergePlan?.overlaps).toEqual([
      {path:"greeting.txt",committed:false,uncommitted:true},
      {path:"new.txt",committed:false,uncommitted:true},
    ]);
    expect(view.canMerge).toBe(true);
    await f.lane.prepareSigned();
    await settle(f.lane, f.id);
    expect(await f.lane.detail(f.id)).toMatchObject({ mergeState: "failed", integration: { error: "In the way in your checkout: greeting.txt" } });
    expect(readFileSync(join(f.root,"new.txt"),"utf8")).toBe("ignored owner file\n");
    expect(readFileSync(join(f.root,"greeting.txt/owner.txt"),"utf8")).toBe("ignored owner child\n");
    expect(git(f.root,"rev-parse","HEAD")).toBe(f.view.base);
  }, 60_000);

  it("refuses remote movement under the reviewed lease and retains the merge receipt", async () => {
    const f = await ready(), internal = join(f.parent,"internal.git");
    git(f.parent,"init","--bare",internal); git(f.root,"remote","add","internal",internal);
    git(f.root,"push","internal","main"); await f.lane.configurePush();
    const pushPlan = (await mergeSigned(f.lane, f.id)).publication!;
    git(f.root,"remote","set-url","internal",f.remote);
    await expect(f.lane.push(f.id,pushPlan.token!)).rejects.toThrow("origin");
    git(f.root,"remote","set-url","internal",internal);
    const elsewhere = join(f.parent,"elsewhere");
    git(f.parent,"clone","-b","main",internal,elsewhere);
    git(elsewhere,"config","user.name","Owner"); git(elsewhere,"config","user.email","another@example.invalid");
    put(elsewhere,"elsewhere.txt","parallel work\n");
    git(elsewhere,"add","."); git(elsewhere,"commit","-m","Parallel work"); git(elsewhere,"push","origin","main");
    await expect(f.lane.push(f.id,pushPlan.token!)).rejects.toThrow();
    const blocked = await f.lane.detail(f.id);
    expect(blocked.phase).toBe("committed"); expect(blocked.pushed).toBeUndefined();
    expect(blocked.publication_log.at(-1)).toMatchObject({argv:pushPlan.commands[0],exit:1});
    expect(git(internal,"rev-parse","main")).toBe(git(elsewhere,"rev-parse","HEAD"));
    expect(git(f.remote,"rev-parse","main")).toBe(f.view.base);
  }, 80_000);
  it("reclaims only a provably dead command owner and records the recovery", async () => {
    const f = await ready();
    const dead = Number(execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8", windowsHide: true }));
    expect(() => process.kill(dead, 0)).toThrow();
    put(f.root, ".delivery/local-command.lock/owner.json", JSON.stringify({ pid: dead, action: "ship", run_id: f.id, at: "2026-11-16T00:00:00Z" }));
    expect((await f.lane.merge(f.id)).mergeState).toBe("preparing");
    await settle(f.lane, f.id);
    const view = await f.lane.detail(f.id);
    expect(view.phase).toBe("committed");
    expect(summaries(view).filter(summary => summary === "Recovered stale lock")).toHaveLength(1);
    expect(existsSync(join(f.root, ".delivery/local-command.lock"))).toBe(false);
  }, 60_000);
  it.each(["live", "missing", "invalid"])("does not reclaim a %s lock owner", async owner => {
    const f = await ready(), lock = ".delivery/local-command.lock";
    mkdirSync(join(f.root, lock), { recursive: true });
    if (owner !== "missing") put(f.root, `${lock}/owner.json`, owner === "invalid" ? "{" : JSON.stringify({ pid: process.pid, action: "ship", run_id: f.id, at: new Date().toISOString() }));
    await expect(f.lane.merge(f.id)).rejects.toThrow(owner === "live" ? `local-command-busy; ship ${f.id}` : "local-command-busy; unknown action unknown run");
    expect(git(f.root, "rev-parse", "HEAD")).toBe(f.view.base);
    expect(existsSync(join(f.root, lock))).toBe(true);
  }, 60_000);
  it.each(["preparing", "building", "checking"])("closes an interrupted %s attempt and preserves it beside the next explicit attempt", async phase => {
    const f = await ready();
    setPhase(f, phase);
    const owner = f.store.getRun(f.id);
    const dead = Number(execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8", windowsHide: true }));
    f.store.updateRun(f.id, { base_manifest_json: { ...JSON.parse(owner.base_manifest_json), supervisor: { pid: dead, instance: randomUUID() } } });
    const priorJob = f.store.getJob(f.id);
    f.store.updateJob(f.id, { status: "active", reservation_open: true });
    const restarted = createLocalLane({ root: f.root, store: f.store });
    expect(restarted.list().find((row: { run_id: string }) => row.run_id === f.id)).toMatchObject({ ownerAction: "Interrupted", active: false });
    const cancelled = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", body: { action: "cancel", run_id: f.id }, loopbackPeer: true }, { kind: "browser", actor: "fixture-owner" }, { local: restarted });
    expect(cancelled).toMatchObject({ status: 200, json: { ok: true } });
    expect(await restarted.cancel(f.id)).toEqual({ ok: true });
    expect(f.store.getRun(f.id)).toMatchObject({ lifecycle: "CLOSED", closed_outcome: "cancelled" });
    expect(await restarted.detail(f.id)).toMatchObject({ phase: "cancelled", interrupted: false, error: "cancelled", canShip: false, canUndo: false });
    expect(f.store.getJob(f.id)).toMatchObject({ status: "finished", reservation_open: 0, outcome: "cancelled", observations_json: priorJob.observations_json });
    const next = await f.lane.start(f.input);
    expect(next.run_id).not.toBe(f.id); await f.lane.wait(next.run_id!);
    const nextView = await f.lane.detail(next.run_id!);
    expect(nextView.workspace).not.toBe(f.view.workspace);
    expect(nextView.branch).not.toBe(f.view.branch);
    expect(existsSync(f.view.workspace)).toBe(false);
    expect(JSON.parse(readFileSync(join(f.root, ".delivery/local-archive", f.id, "archive.json"), "utf8")).head).toBe(f.view.head);
    expect((await restarted.detail(f.id)).activity.filter((row: { summary: string }) => row.summary === "Owner cancelled interrupted attempt")).toHaveLength(1);
  }, 60_000);
  it("does not close a live sibling supervisor's native session", async () => {
    const f = await fixture(false, false, true, "claude", { checks });
    const start = await f.lane.start(f.input), id = start.run_id!;
    await expect.poll(f.launches).toBe(1);
    expect(JSON.parse(f.store.getRun(id).base_manifest_json).supervisor).toMatchObject({ pid: process.pid, instance: expect.any(String) });
    const restarted = createLocalLane({ root: f.root, store: f.store });
    const run = f.store.getRun(id), job = f.store.getJob(id);
    await expect(restarted.cancel(id)).rejects.toThrow("supervisor-still-running");
    expect(f.store.getRun(id)).toEqual(run); expect(f.store.getJob(id)).toEqual(job);
    await f.lane.cancel(id); f.releaseFirst(); await f.lane.wait(id);
    expect((await f.lane.detail(id)).phase).toBe("cancelled");
  }, 60_000);
  it("preserves legacy interrupted attempts whose supervisor ownership is unknown", async () => {
    const f = await ready();
    setPhase(f, "building");
    const row = f.store.getRun(f.id), data = JSON.parse(row.base_manifest_json);
    delete data.supervisor;
    f.store.updateRun(f.id, { base_manifest_json: data });
    f.store.updateJob(f.id, { status: "active", reservation_open: true });
    const run = f.store.getRun(f.id), job = f.store.getJob(f.id);
    const restarted = createLocalLane({ root: f.root, store: f.store });
    await expect(restarted.cancel(f.id)).rejects.toThrow("supervisor-ownership-unknown");
    expect(f.store.getRun(f.id)).toEqual(run); expect(f.store.getJob(f.id)).toEqual(job);
    expect(existsSync(f.view.workspace)).toBe(true);
  }, 60_000);
  it("does not close a ready candidate through interrupted Cancel", async () => {
    const f = await ready(), restarted = createLocalLane({ root: f.root, store: f.store });
    await expect(restarted.cancel(f.id)).rejects.toThrow("session-not-running-in-this-process");
    expect((await restarted.detail(f.id)).phase).toBe("uat-ready");
  }, 60_000);
});

describe("DLV-166 Run app from Test steps", () => {
  async function previewing(red = false) {
    const f = await built(false, red);
    // The real checkout ignores .env; the fixture does it without a tracked edit.
    put(f.root, ".git/info/exclude", ".env\n");
    put(f.root, ".env", "NEXT_PUBLIC_SUPABASE_URL=https://fixture.invalid\nNEXT_PUBLIC_SUPABASE_ANON_KEY=anon\n");
    const calls: { args: string[]; options: { cwd: string; env: Record<string, string> } }[] = [];
    const kill = vi.fn();
    const previews = createPreviews({ root: f.root, choose: async () => 3100, command: () => ["node", "pnpm.cjs"], kill,
      spawn: ((_bin: string, args: string[], options: { cwd: string; env: Record<string, string> }) => {
        calls.push({ args, options });
        return Object.assign(new EventEmitter(), { pid: 7000 + calls.length, stdout: new PassThrough(), stderr: new PassThrough() });
      }) as never });
    return { ...f, lane: createLocalLane({ root: f.root, store: f.store, previews, prepareDependencies: fixtureDependencies }), calls, kill };
  }

  it("serves the candidate from its own worktree with the checkout's env and writes no file there", async () => {
    const f = await previewing();
    const view = await f.lane.preview(f.id);
    expect(view.preview).toMatchObject({ state: "starting", url: "http://localhost:3100", port: 3100 });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].args).toEqual(["pnpm.cjs", "dev", "--port", "3100"]);
    expect(f.calls[0].options.cwd).toBe(f.view.workspace);
    expect(f.calls[0].options.env).toMatchObject({ NEXT_PUBLIC_SUPABASE_URL: "https://fixture.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" });
    expect(existsSync(join(f.view.workspace, ".env"))).toBe(false);
    expect(() => assertNoLocalSecrets(f.view.workspace)).not.toThrow();
    expect(view.clean).toBe(true);
    await f.lane.preview(f.id);
    expect(f.calls).toHaveLength(1);
    const stopped = await f.lane.stopPreview(f.id);
    expect(stopped.preview?.state).toBe("stopped");
    expect(f.kill).toHaveBeenCalledWith(7001);
    const rows = stopped.activity.map((row: { summary: string | null }) => row.summary);
    expect(rows.filter((summary: string | null) => summary === "Owner started the app")).toHaveLength(1);
    expect(rows).toContain("Owner stopped the app");
  }, 60_000);

  it("refuses a failed run and a changed candidate", async () => {
    const failed = await previewing(true);
    await expect(failed.lane.preview(failed.id)).rejects.toThrow("preview-needs-a-candidate-ready-for-test");
    const dirty = await previewing();
    put(dirty.view.workspace, "stray.txt", "x\n");
    await expect(dirty.lane.preview(dirty.id)).rejects.toThrow("candidate-changed");
    expect([...failed.calls, ...dirty.calls]).toHaveLength(0);
  }, 60_000);

  it("stops the app when the candidate merges", async () => {
    const f = await previewing();
    await f.lane.preview(f.id);
    accept(f.root, f.view.handover!);
    const merged = await mergeSigned(f.lane, f.id);
    expect(merged.phase).toBe("committed");
    expect(merged.preview?.state).toBe("stopped");
    expect(f.kill).toHaveBeenCalledWith(7001);
  }, 60_000);
});

describe("DLV-193 Merge: prepared after sign-off, landed by the owner", () => {
  const book = (root: string) => join(root, PM, "Delivery/Delivery — Master Book.md");
  const checklist = `${PM}/Delivery/4 - Checklist.md`;
  const passingChecks = async () => ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: "", finished_at: "", exit: 0, stdout: "", stderr: "", error: null }));
  const lines = (...values: string[]) => values.map(value => value + "\n").join("");
  const ten = (first: string, last: string) => lines(first, "2", "3", "4", "5", "6", "7", "8", "9", last);
  type MergeJob = (workspace: string, instruction: string) => void;
  /** The build writes `value` into the greeting's last line; merge jobs (merge, carry, merge-fix) run their handler. */
  const sessionFor = (value: string, handlers: Record<string, MergeJob> = {}, jobs: string[] = []) =>
    async ({ request }: { request: { job_id: string; instruction: string; workspace: { root: string } } }) => {
      const workspace = request.workspace.root;
      const job = Object.keys(handlers).find(name => request.job_id.includes(`:${name}:`));
      jobs.push(job ?? "build");
      if (job) handlers[job](workspace, request.instruction);
      else {
        put(workspace, "greeting.txt", readFileSync(join(workspace, "greeting.txt"), "utf8").replace("last", value));
        put(workspace, ".delivery-handover.json", handoverJson(value));
      }
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    };
  /** A signed candidate built from a ten-line greeting. */
  async function signed(session: ReturnType<typeof sessionFor>, options: Parameters<typeof fixture>[4] = {}) {
    const f = await fixture(false, false, false, "claude", { checks: passingChecks, session: session as never, ...options });
    put(f.root, "greeting.txt", ten("first", "last"));
    git(f.root, "commit", "-am", "ten-line greeting");
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    const view: LocalRunView = await f.lane.detail(id);
    expect(view.phase).toBe("uat-ready");
    accept(f.root, view.handover!);
    return { ...f, id, view };
  }

  it("prepares one commit privately and lands it with the PM receipt beside your parallel work", async () => {
    const f = await built();
    put(f.root, "other.txt", "owner\n"); git(f.root, "add", "other.txt"); git(f.root, "commit", "-m", "owner work");
    put(f.root, "scratch.txt", "wip\n");
    const main = git(f.root, "rev-parse", "HEAD"), remoteMain = git(f.remote, "rev-parse", "main");
    expect(await f.lane.detail(f.id)).toMatchObject({ mergeState: null, canPrepareMerge: false });
    accept(f.root, f.view.handover!);
    expect(await f.lane.detail(f.id)).toMatchObject({ mergeState: "waiting", canPrepareMerge: true, canMerge: true });
    expect(await f.lane.prepareSigned()).toEqual([f.id]);
    await settle(f.lane, f.id);
    const ready: LocalRunView = await f.lane.detail(f.id);
    expect(ready).toMatchObject({ phase: "uat-ready", mergeState: "ready", canMerge: true,
      integration: { state: "ready", target: main, ai: [], carried: [], fixed: null, files: expect.arrayContaining([{ status: "M", path: "greeting.txt" }]) } });
    const commit = ready.integration!.commit!;
    // Nothing in your checkout changes before Merge.
    expect(git(f.root, "rev-parse", "HEAD")).toBe(main);
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("before\n");
    expect(git(f.root, "status", "--porcelain")).toBe("?? scratch.txt");
    const view: LocalRunView = await f.lane.merge(f.id);
    expect(view).toMatchObject({ phase: "committed", canMerge: false, mergeState: null, landing: null,
      committed: { sha: commit, via: "merge" }, applied: { main_head: main, landed: commit, moved: [] } });
    expect(git(f.root, "rev-parse", "HEAD")).toBe(commit);
    expect(git(f.root, "rev-parse", "HEAD^")).toBe(main);
    expect(git(f.root, "show", "-s", "--format=%s", "HEAD")).toBe("DLV-900 Change the greeting");
    const landed = git(f.root, "-c", "core.quotePath=false", "diff", "--name-only", "HEAD^", "HEAD").split("\n");
    expect(landed).toEqual(expect.arrayContaining(["greeting.txt", checklist, `${PM}/Delivery/Delivery — Master Book.md`]));
    expect(landed).not.toContain(".delivery-handover.json");
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("after\n");
    expect(existsSync(join(f.root, ".delivery-handover.json"))).toBe(false);
    expect(readFileSync(join(f.root, "other.txt"), "utf8")).toBe("owner\n");
    expect(git(f.root, "status", "--porcelain")).toBe("?? scratch.txt");
    expect(git(f.remote, "rev-parse", "main")).toBe(remoteMain);
    const rows = readFileSync(join(f.root, checklist), "utf8");
    expect(rows).not.toMatch(/- \[ \] \*\*DLV-900\*\*/u);
    expect(rows).toContain("DLV-899");
    const archive = join(f.root, PM, "_Archive/Shipped/Delivery.md");
    const pm = readFileSync(book(f.root), "utf8") + (existsSync(archive) ? readFileSync(archive, "utf8") : "");
    expect(pm).toMatch(/DLV-900[\s\S]*merged from Local run/u);
    expect(pm).toMatch(/\*\*UAT:\*\* passed \d{4}-\d{2}-\d{2} \(owner sign-off, Test steps /u);
    expect(pm).not.toContain("**UAT:** pending");
    expect(summaries(view)).toEqual(expect.arrayContaining(["Preparing merge", expect.stringMatching(/^Merge ready · \d+ files$/u),
      expect.stringMatching(/^Owner merged \d+ files into main · [0-9a-f]{12}$/u)]));
    expect(view.publication).toMatchObject({ action: "push", reason: "Set the push destination in Setup" });
    expect(existsSync(mergeWorkspacePath(f.root, f.view.workspace))).toBe(false);
    expect(await f.lane.merge(f.id)).toMatchObject({ phase: "committed", committed: { sha: commit } });
    expect(await f.lane.prepareSigned()).toEqual([]);
  }, 60_000);

  it("has the run's agent resolve what main changed in the same lines and keeps your open edit in that file", async () => {
    const jobs: string[] = [], briefs: string[] = [], conflicted: string[] = [];
    const f = await signed(sessionFor("candidate", { merge: (workspace, instruction) => {
      briefs.push(instruction);
      conflicted.push(readFileSync(join(workspace, "greeting.txt"), "utf8"));
      put(workspace, "greeting.txt", ten("first", "owner and candidate"));
    } }, jobs));
    put(f.root, "greeting.txt", ten("first", "owner"));
    git(f.root, "commit", "-am", "owner changed the last line");
    const main = git(f.root, "rev-parse", "HEAD");
    put(f.root, "greeting.txt", ten("mine", "owner"));
    const chosen = await prepareAndChoose(f.lane, f.id);
    // DLV-195: the conflict as the owner sees it, with the agent's combination read back.
    expect(chosen.integration!.conflicts).toEqual([expect.objectContaining({ side: "main", path: "greeting.txt", by: "ai",
      labels: { left: "main", right: "DLV-900" }, hunks: [expect.objectContaining({ n: 1, line: 10, left: "owner\n", right: "candidate\n", merged: "owner and candidate\n" })] })]);
    expect(chosen).toMatchObject({ conflictsPending: 0, canMerge: true });
    expect(chosen.integration!.reprepare).toBe(false);
    await f.lane.merge(f.id);
    await settle(f.lane, f.id);
    const view: LocalRunView = await f.lane.detail(f.id);
    expect(jobs).toEqual(["build", "merge"]);
    expect(briefs[0]).toContain("- greeting.txt");
    expect(briefs[0]).toContain("owner changed the last line");
    expect(briefs[0]).toContain(`HEAD is main, ${f.view.branch} is the item`);
    expect(conflicted[0]).toMatch(/^<{7} HEAD$/mu);
    expect(conflicted[0]).toMatch(/^\|{7} /mu);
    expect(conflicted[0]).toContain(`\n>>>>>>> ${f.view.branch}\n`);
    expect(view).toMatchObject({ phase: "committed", applied: { ai: ["greeting.txt"], carried: ["greeting.txt"], moved: [] } });
    expect(git(f.root, "rev-parse", "HEAD^")).toBe(main);
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe(ten("first", "owner and candidate").trimEnd());
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe(ten("mine", "owner and candidate"));
    expect(git(f.root, "diff", "--cached", "--name-only")).toBe("");
    expect(git(f.root, "diff", "--name-only")).toBe("greeting.txt");
    // DLV-195: your own version was kept before Merge wrote the file, and comes back on request.
    expect(view.applied!.yours).toEqual([expect.objectContaining({ path: "greeting.txt", restored_at: null })]);
    const restored = await f.lane.restoreEdit(f.id, "greeting.txt");
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe(ten("mine", "owner"));
    expect(restored.applied!.yours![0].restored_at).toEqual(expect.any(String));
    expect(summaries(restored)).toContain("Owner restored their version of greeting.txt");
  }, 60_000);

  it("DLV-195 combines again without the agent when you choose differently on main's side", async () => {
    const jobs: string[] = [];
    const f = await signed(sessionFor("candidate", { merge: workspace => put(workspace, "greeting.txt", ten("first", "owner and candidate")) }, jobs));
    put(f.root, "greeting.txt", ten("first", "owner"));
    git(f.root, "commit", "-am", "owner changed the last line");
    const chosen = await prepareAndChoose(f.lane, f.id, () => "right-left");
    expect(chosen.integration!.reprepare).toBe(true);
    await f.lane.merge(f.id);
    await settle(f.lane, f.id);
    const view: LocalRunView = await f.lane.detail(f.id);
    expect(view.phase).toBe("committed");
    expect(jobs).toEqual(["build", "merge"]);
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe(lines("first", "2", "3", "4", "5", "6", "7", "8", "9", "candidate", "owner").trimEnd());
    expect(summaries(view)).toContain("Merge requested; applying your choices");
  }, 60_000);

  it("DLV-195 refuses a combined pick when the agent's version can't be read back, and a change after Merge on restore", async () => {
    const f = await signed(sessionFor("candidate", { merge: workspace => put(workspace, "greeting.txt", lines("rewritten by the agent")) }));
    put(f.root, "greeting.txt", ten("first", "owner"));
    git(f.root, "commit", "-am", "owner changed the last line");
    await f.lane.prepareSigned();
    await settle(f.lane, f.id);
    const view: LocalRunView = await f.lane.detail(f.id);
    expect(view.integration!.conflicts![0].hunks[0].merged).toBeNull();
    await expect(f.lane.resolveConflicts(f.id, view.head!, { "main:greeting.txt#1": "merged" })).rejects.toThrow("No combined version");
    await f.lane.resolveConflicts(f.id, view.head!, { "main:greeting.txt#1": "left" });
    await f.lane.merge(f.id);
    await settle(f.lane, f.id);
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe(ten("first", "owner").trimEnd());
    await expect(f.lane.restoreEdit(f.id, "greeting.txt")).rejects.toThrow("No kept version");
  }, 60_000);

  it("has the agent combine your open edit when it overlaps what lands, outside your checkout", async () => {
    const jobs: string[] = [], folders: string[] = [];
    const f = await signed(sessionFor("candidate", { carry: (workspace, instruction) => {
      folders.push(workspace);
      expect(instruction).toContain("- greeting.txt");
      const text = readFileSync(join(workspace, "greeting.txt"), "utf8");
      expect(text).toMatch(/^<{7} your edit$/mu);
      expect(text).toMatch(/^>{7} DLV-900 merged$/mu);
      put(workspace, "greeting.txt", ten("first", "mine and candidate"));
    } }, jobs));
    put(f.root, "greeting.txt", ten("first", "mine"));
    const chosen = await prepareAndChoose(f.lane, f.id);
    expect(chosen.integration!.conflicts).toEqual([expect.objectContaining({ side: "yours", path: "greeting.txt",
      labels: { left: "your edit", right: "DLV-900 merged" }, hunks: [expect.objectContaining({ left: "mine\n", right: "candidate\n", merged: "mine and candidate\n" })] })]);
    const view: LocalRunView = await f.lane.merge(f.id);
    expect(jobs).toEqual(["build", "carry"]);
    expect(relative(f.root, folders[0]).startsWith("..")).toBe(true);
    expect(existsSync(folders[0])).toBe(false);
    expect(view).toMatchObject({ phase: "committed", applied: { ai: [], carried: ["greeting.txt"] } });
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe(ten("first", "candidate").trimEnd());
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe(ten("first", "mine and candidate"));
    expect(git(f.root, "diff", "--name-only")).toBe("greeting.txt");
  }, 60_000);

  it("DLV-195 applies your choice on your open edit at once, without preparing again", async () => {
    const jobs: string[] = [];
    const f = await signed(sessionFor("candidate", { carry: workspace => put(workspace, "greeting.txt", ten("first", "mine and candidate")) }, jobs));
    put(f.root, "greeting.txt", ten("first", "mine"));
    const chosen = await prepareAndChoose(f.lane, f.id, () => "left-right");
    expect(chosen.integration!.reprepare).toBe(false);
    const view: LocalRunView = await f.lane.merge(f.id);
    expect(view.phase).toBe("committed");
    expect(jobs).toEqual(["build", "carry"]);
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe(ten("first", "candidate").trimEnd());
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe(lines("first", "2", "3", "4", "5", "6", "7", "8", "9", "mine", "candidate"));
    put(f.root, "greeting.txt", "changed after merge\n");
    await expect(f.lane.restoreEdit(f.id, "greeting.txt")).rejects.toThrow("changed after Merge");
  }, 60_000);

  it("keeps your open edits elsewhere in the files it lands", async () => {
    const f = await built();
    const draft = readFileSync(join(f.root, checklist), "utf8").replace("# Checklist\n", "# Checklist\n\nOwner's unrelated note\n");
    put(f.root, checklist, draft);
    accept(f.root, f.view.handover!);
    const view = await mergeSigned(f.lane, f.id);
    expect(view).toMatchObject({ phase: "committed", applied: { carried: [checklist], ai: [] } });
    const committed = git(f.root, "show", `HEAD:${checklist}`);
    expect(committed).not.toContain("Owner's unrelated note");
    expect(committed).not.toContain("**DLV-900**");
    const mine = readFileSync(join(f.root, checklist), "utf8");
    expect(mine).toContain("Owner's unrelated note");
    expect(mine).toContain("**DLV-899**");
    expect(mine).not.toContain("**DLV-900**");
    expect(git(f.root, "diff", "--name-only")).toBe(checklist);
    expect(git(f.root, "diff", "--cached", "--name-only")).toBe("");
  }, 60_000);

  it("prepares again when main moves before Merge", async () => {
    const f = await built();
    accept(f.root, f.view.handover!);
    await f.lane.prepareSigned();
    await settle(f.lane, f.id);
    const first = (await f.lane.detail(f.id)).integration.commit;
    put(f.root, "other.txt", "owner\n"); git(f.root, "add", "other.txt"); git(f.root, "commit", "-m", "owner work");
    const main = git(f.root, "rev-parse", "HEAD");
    expect(await f.lane.detail(f.id)).toMatchObject({ mergeState: "stale", canMerge: true });
    expect(await f.lane.merge(f.id)).toMatchObject({ mergeState: "preparing", integration: { requested: true } });
    await settle(f.lane, f.id);
    const view = await f.lane.detail(f.id);
    expect(view.phase).toBe("committed");
    expect(git(f.root, "rev-parse", "HEAD^")).toBe(main);
    expect(git(f.root, "rev-parse", "HEAD")).not.toBe(first);
    expect(readFileSync(join(f.root, "other.txt"), "utf8")).toBe("owner\n");
    expect(summaries(view)).toContain("Merge requested; preparing it");
  }, 60_000);

  it("prepares again when your open edits change after the preparation", async () => {
    const jobs: string[] = [];
    const f = await signed(sessionFor("candidate", { carry: workspace => put(workspace, "greeting.txt", ten("first", "mine and candidate")) }, jobs));
    await f.lane.prepareSigned();
    await settle(f.lane, f.id);
    expect((await f.lane.detail(f.id)).integration).toMatchObject({ state: "ready", carried: [] });
    put(f.root, "greeting.txt", ten("first", "mine"));
    expect(await f.lane.merge(f.id)).toMatchObject({ mergeState: "preparing" });
    await settle(f.lane, f.id);
    // DLV-195: the new overlap with your edit waits for your choice, then lands.
    const waiting: LocalRunView = await f.lane.detail(f.id);
    expect(waiting).toMatchObject({ phase: "uat-ready", mergeState: "ready", conflictsPending: 1 });
    expect(summaries(waiting)).toContain("Merge stopped: Choose for 1 conflict first");
    await f.lane.resolveConflicts(f.id, waiting.head!, { "yours:greeting.txt#1": "merged" });
    const view = await f.lane.merge(f.id);
    expect(view.phase).toBe("committed");
    expect(jobs).toEqual(["build", "carry"]);
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe(ten("first", "mine and candidate"));
    expect(summaries(view)).toContain("Merge requested; your open edits changed, preparing again");
  }, 60_000);

  it("lands as soon as the preparation finishes when you press Merge during it", async () => {
    let hold: Promise<void> | null = null, release = () => {};
    const f = await fixture(false, false, false, "claude", { checks: passingChecks, prepareDependencies: async (workspace: string) => {
      if (hold) await hold;
      return fixtureDependencies(workspace);
    } });
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    accept(f.root, (await f.lane.detail(id)).handover!);
    hold = new Promise<void>(resolve => { release = resolve; });
    expect(await f.lane.prepareSigned()).toEqual([id]);
    await expect.poll(async () => (await f.lane.detail(id)).integration?.step).toBe("Installing dependencies");
    expect(await f.lane.merge(id)).toMatchObject({ phase: "uat-ready", mergeState: "preparing", canMerge: false, integration: { requested: true } });
    release();
    await settle(f.lane, id);
    expect((await f.lane.detail(id)).phase).toBe("committed");
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("after\n");
  }, 60_000);

  it("finishes a landing interrupted after main moved", async () => {
    let stop = false;
    const run = (async (...params: Parameters<typeof runProcess>) => {
      const result = await runProcess(...params);
      if (stop && params[1].includes("update-ref") && params[1].includes("refs/heads/main")) {
        stop = false;
        throw new Error("synthetic stop after main moved");
      }
      return result;
    }) as typeof runProcess;
    const f = await fixture(false, false, false, "claude", { checks: passingChecks, run });
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    accept(f.root, (await f.lane.detail(id)).handover!);
    await f.lane.prepareSigned();
    await settle(f.lane, id);
    const commit = (await f.lane.detail(id)).integration.commit;
    put(f.root, "scratch.txt", "wip\n");
    stop = true;
    await expect(f.lane.merge(id)).rejects.toThrow("synthetic stop after main moved");
    expect(git(f.root, "rev-parse", "main")).toBe(commit);
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("before\n");
    expect(existsSync(join(f.root, ".git/index.lock"))).toBe(false);
    expect(await f.lane.detail(id)).toMatchObject({ phase: "uat-ready", mergeState: "landing", canMerge: true, landing: { commit } });
    expect(await f.lane.merge(id)).toMatchObject({ phase: "committed", landing: null, committed: { sha: commit } });
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("after\n");
    expect(git(f.root, "status", "--porcelain")).toBe("?? scratch.txt");
  }, 60_000);

  it("leaves a file you save during Merge as you saved it and names it", async () => {
    let save = false;
    const run = (async (...params: Parameters<typeof runProcess>) => {
      const result = await runProcess(...params);
      if (save && params[1].includes("update-ref") && params[1].includes("refs/heads/main")) {
        save = false;
        put(params[2]!.cwd!, "greeting.txt", "saved during merge\n");
      }
      return result;
    }) as typeof runProcess;
    const f = await fixture(false, false, false, "claude", { checks: passingChecks, run });
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    accept(f.root, (await f.lane.detail(id)).handover!);
    await f.lane.prepareSigned();
    await settle(f.lane, id);
    save = true;
    const view = await f.lane.merge(id);
    expect(view).toMatchObject({ phase: "committed", applied: { moved: ["greeting.txt"] } });
    expect(summaries(view).at(-1)).toMatch(/· check greeting\.txt$/u);
    expect(git(f.root, "show", "HEAD:greeting.txt")).toBe("after");
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("saved during merge\n");
  }, 60_000);

  it("needs your sign-off and the main branch", async () => {
    const f = await built();
    expect(await f.lane.detail(f.id)).toMatchObject({ canMerge: false, canPrepareMerge: false, mergeState: null });
    await expect(f.lane.merge(f.id)).rejects.toThrow("merge-needs-passed-checks-sign-off-and-review");
    expect(await f.lane.prepareSigned()).toEqual([]);
    accept(f.root, f.view.handover!);
    git(f.root, "checkout", "-b", "side");
    expect(await f.lane.detail(f.id)).toMatchObject({ canMerge: false, canPrepareMerge: false, mergePlan: { branch: "side" } });
    await expect(f.lane.merge(f.id)).rejects.toThrow("checkout-main-first");
    expect(await f.lane.prepareSigned()).toEqual([]);
    expect(readFileSync(join(f.root, "greeting.txt"), "utf8")).toBe("before\n");
  }, 60_000);
});

describe("DLV-175 AI check, Request changes and Stop", () => {
  type Session = { request: { instruction: string; workspace: { root: string } } };
  const passChecks = async () => ["typecheck", "lint", "test", "pm:lint"].map(name => ({ name, started_at: "", finished_at: "", exit: 0, stdout: "", stderr: "", error: null }));
  const handover = (expected: string, extra: Record<string, unknown> = {}) => JSON.stringify({ summary: "Greeting",
    scenarios: [{ id: "greeting", title: "Greeting", required: true, steps: [{ action: "Read greeting", expected }] }], ...extra });
  /** Each native call writes the next greeting and records its instruction. */
  const writer = (values: string[], seen: string[] = [], extra: Record<string, unknown> = {}, files: Record<string, string> = {}) => {
    let call = 0;
    return async ({ request }: Session) => {
      const value = values[Math.min(call++, values.length - 1)];
      seen.push(request.instruction);
      put(request.workspace.root, "greeting.txt", value + "\n");
      for (const [path, body] of Object.entries(files)) put(request.workspace.root, path, body);
      put(request.workspace.root, ".delivery-handover.json", handover(value, extra));
      return { status: "finished", observations: { nativeOutcome: "succeeded" } };
    };
  };
  async function launch(f: Awaited<ReturnType<typeof fixture>>) {
    const id = (await f.lane.start(f.input)).run_id!;
    await f.lane.wait(id);
    return { id, view: (await f.lane.detail(id)) as LocalRunView };
  }
  const failTest = (f: Awaited<ReturnType<typeof fixture>>, handover: { handover_id: string; revision: number }, note = "It still says before") =>
    expect(recordResult({ root: f.root, handover_id: handover.handover_id, revision: handover.revision, scenario_id: "greeting", result: "fail", note, step: 1,
      actor: "fixture-owner", command_id: randomUUID(), now: new Date().toISOString() }).ok).toBe(true);

  it("hands over only after every criterion is met, judged by a read-only reviewer", async () => {
    const reviews: ReviewRequest["request"][] = [];
    const f = await fixture(false, false, false, "claude", { checks: passChecks, reviewSession: verdictReview({}, reviews) as never });
    const { id, view } = await launch(f);
    expect(view).toMatchObject({ phase: "uat-ready", acceptance: { state: "passed", counts: { met: 3, missed: 0, unclear: 0 } } });
    expect(view.handover!.binding!.source_revision).toBe(view.head);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ purpose: "review", workspace: { access: "read-only" } });
    expect(criterionIds(reviews[0].instruction)).toEqual(["outcome", "a1", "uat"]);
    expect(reviews[0].instruction).toContain("greeting changes");
    expect(reviews[0].instruction).toContain("Read greeting");
    expect(reviews[0].instruction).toContain("+after");
    expect(view.candidates).toMatchObject([{ n: 1, head: view.head, source: "build", outcome: "handed-over", acceptance: { state: "passed" } }]);
    expect(readFileSync(join(f.root, view.candidates![0].patch!), "utf8")).toContain("+after");
    expect(existsSync(join(f.root, ".delivery/local", id, "home"))).toBe(false);
  }, 60_000);

  // 2026-11-29 owner: the AI check informs the owner's test; it never holds the candidate back.
  it("hands a candidate the AI check misses to the owner, with the miss as advice only", async () => {
    const reviews: ReviewRequest["request"][] = [];
    const f = await fixture(false, false, false, "claude", { checks: passChecks, session: writer(["after"]) as never,
      reviewSession: verdictReview({ a1: "missed" }, reviews) as never });
    const { id, view } = await launch(f);
    expect(view).toMatchObject({ phase: "uat-ready", canRequestChanges: false, canHandOver: false, uat_findings: [],
      acceptance: { state: "paused", counts: { met: 2, missed: 1, unclear: 0 } } });
    expect(view.handover!.binding!.source_revision).toBe(view.head);
    expect(view.acceptance!.criteria.find(entry => entry.id === "a1")).toMatchObject({ state: "missed", evidence: ["fixture evidence for a1"] });
    expect(view.candidates).toMatchObject([{ n: 1, head: view.head, outcome: "handed-over", acceptance: { state: "paused" } }]);
    expect(view.activity.map((row: { summary: string | null }) => row.summary)).toContain("AI check · 2 met · 1 missed · 0 unclear");
    await expect(f.lane.requestChanges(id, view.head!)).rejects.toThrow("Request changes needs a paused acceptance check, a failed owner test or the owner's notes");
    expect(reviews).toHaveLength(1);
  }, 60_000);

  it("starts testing a run paused under the earlier rule, as it is", async () => {
    const f = await fixture(false, false, false, "claude", { checks: passChecks, reviewSession: verdictReview({ a1: "missed" }) as never });
    const { id, view: ready } = await launch(f);
    const record = JSON.parse(f.store.getRun(id).base_manifest_json);
    f.store.updateRun(id, { base_manifest_json: { ...record, phase: "acceptance-paused", handover_id: null } });
    const paused: LocalRunView = await f.lane.detail(id);
    expect(paused).toMatchObject({ phase: "acceptance-paused", handover: null, canHandOver: true, canStop: true });
    await expect(f.lane.handOver(id, "0".repeat(40))).rejects.toThrow("Candidate changed");
    const routed = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
      body: { action: "hand-over", run_id: id, expected_head: ready.head } }, { kind: "browser" }, { local: f.lane });
    expect(routed).toMatchObject({ status: 200 });
    const view: LocalRunView = await f.lane.detail(id);
    expect(view).toMatchObject({ phase: "uat-ready", head: ready.head, canHandOver: false,
      handover: { handover_id: ready.handover!.handover_id, binding: { source_revision: ready.head } } });
    expect(view.activity.map((row: { summary: string | null }) => row.summary)).toContain("Owner started testing");
    await expect(f.lane.handOver(id, ready.head!)).rejects.toThrow("Start testing needs a paused run");
  }, 60_000);

  it("never retries, honours the revision limit, and a candidate still failing is discarded", async () => {
    const f = await fixture(false, false, false, "claude", { checks: passChecks, session: writer(["after", "after 2", "after 3"]) as never });
    const launched = await launch(f);
    const id = launched.id;
    let view = launched.view;
    for (const n of [1, 2]) {
      failTest(f, view.handover!);
      await f.lane.requestChanges(id, view.head!);
      await f.lane.wait(id);
      view = await f.lane.detail(id);
      expect(view).toMatchObject({ phase: "uat-ready", revisions_used: n, uat_findings: [] });
    }
    failTest(f, view.handover!);
    view = await f.lane.detail(id);
    expect(view).toMatchObject({ canRequestChanges: false, uat_findings: [{ id: "uat:greeting" }] });
    await expect(f.lane.requestChanges(id, view.head!)).rejects.toThrow("revision-limit-reached: 2 of 2");
    await expect(f.lane.stop(id)).rejects.toThrow("Stop needs a paused acceptance check");
    const workspace = view.workspace;
    // Mark failed on Test steps: the storage preview's witness, then Discard.
    const plan = await f.lane.storage({ run_id: id });
    const item = plan.runs.find((entry: { run_id: string }) => entry.run_id === id)!;
    await f.lane.discard(id, item.witness);
    const closed: LocalRunView = await f.lane.detail(id);
    expect(f.store.getRun(id)).toMatchObject({ lifecycle: "CLOSED", closed_outcome: "discarded" });
    expect(existsSync(workspace)).toBe(false);
    expect(closed.revisions!.map(entry => entry.state)).toEqual(["sealed", "sealed"]);
    for (const entry of closed.candidates!) expect(existsSync(join(f.root, entry.patch!))).toBe(true);
  }, 150_000);

  // A run pauses before Handover only when its test steps are incomplete.
  it("restores the paused candidate when a revision fails Verify", async () => {
    let call = 0, built = 0;
    const f = await fixture(false, false, false, "claude", {
      checks: async () => { const results = await passChecks(); if (++call === 2) results[2] = { ...results[2], exit: 1, stdout: "revision broke a test" }; return results; },
      session: (async ({ request }: Session) => {
        const value = ["after", "after, broken"][Math.min(built++, 1)];
        put(request.workspace.root, "greeting.txt", value + "\n");
        if (built > 1) put(request.workspace.root, ".delivery-handover.json", handover(value));
        return { status: "finished", observations: { nativeOutcome: "succeeded" } };
      }) as never });
    const { id, view: paused } = await launch(f);
    expect(paused).toMatchObject({ phase: "acceptance-paused", canHandOver: false, canRequestChanges: true });
    await f.lane.requestChanges(id, paused.head!);
    await f.lane.wait(id);
    const view: LocalRunView = await f.lane.detail(id);
    expect(view).toMatchObject({ phase: "acceptance-paused", head: paused.head, revisions_used: 0, canRequestChanges: true, canReuseAttempt: true,
      revision: null, acceptance: { state: "paused" } });
    expect(view.checks.every(check => check.exit === 0)).toBe(true);
    expect(git(view.workspace, "rev-parse", "HEAD")).toBe(paused.head);
    expect(git(view.workspace, "status", "--porcelain", "--untracked-files=all")).toBe("");
    expect(view.revisions![0]).toMatchObject({ state: "failed", failure: { code: "checks", step: "Verify" } });
    expect(readFileSync(join(f.root, view.revisions![0].attempt_patch!), "utf8")).toContain("after, broken");
    expect(f.store.getRun(id).lifecycle).toBe("ACTIVE");
  }, 90_000);

  it("retries a failed revision without counting it, reusing its kept changes and carrying the owner's note as a criterion", async () => {
    let call = 0;
    const instructions: string[] = [], reviews: ReviewRequest["request"][] = [], started: string[] = [];
    const f = await fixture(false, false, false, "claude", {
      checks: async () => { const results = await passChecks(); if (++call === 2) results[2] = { ...results[2], exit: 1, stdout: "revision broke a test" }; return results; },
      session: (async ({ request }: Session) => {
        started.push(readFileSync(join(request.workspace.root, "greeting.txt"), "utf8").trim());
        const value = ["after", "after, broken", "after, fixed"][Math.min(instructions.length, 2)];
        instructions.push(request.instruction);
        put(request.workspace.root, "greeting.txt", value + "\n");
        // The first build leaves out its test steps, so the run pauses before Handover.
        if (instructions.length > 1) put(request.workspace.root, ".delivery-handover.json", handover(value));
        return { status: "finished", observations: { nativeOutcome: "succeeded" } };
      }) as never,
      reviewSession: verdictReview({ a1: "missed" }, reviews) as never });
    const { id, view: paused } = await launch(f);
    await f.lane.requestChanges(id, paused.head!, "Make it louder.");
    await f.lane.wait(id);
    const failed: LocalRunView = await f.lane.detail(id);
    expect(failed).toMatchObject({ revisions_used: 0, canReuseAttempt: true, revisions: [{ n: 1, ordinal: 1, state: "failed" }] });
    const routed = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
      body: { action: "request-changes", run_id: id, expected_head: paused.head, note: "Make it louder.", reuse_attempt: "true" } }, { kind: "browser" }, { local: f.lane });
    expect(routed).toMatchObject({ status: 200, json: { ok: true } });
    await f.lane.wait(id);
    const view: LocalRunView = await f.lane.detail(id);
    // The retry started from the failed attempt's changes, applied and uncommitted.
    expect(started).toEqual(["before", "after", "after, broken"]);
    expect(instructions[2]).toContain("revision 1 of 2 of DLV-900");
    expect(instructions[2]).toContain("An earlier attempt at this revision failed at Verify");
    expect(instructions[2]).toContain("Its changes are applied in this worktree, uncommitted.");
    expect(view).toMatchObject({ phase: "uat-ready", revisions_used: 1, canReuseAttempt: false,
      revisions: [{ n: 1, state: "failed" }, { n: 2, ordinal: 1, state: "sealed", after: { n: 1, reused: true } }] });
    expect(git(view.workspace, "log", "-1", "--format=%s")).toBe("Revise DLV-900 (revision 1)");
    expect(criterionIds(reviews.at(-1)!.instruction)).toEqual(["outcome", "a1", "note2", "uat"]);
    expect(reviews.at(-1)!.instruction).toContain("[note2] (Owner revision note) Make it louder.");
  }, 120_000);

  it("hands over even when the reviewer gives no verdict, and keeps the reason", async () => {
    const f = await fixture(false, false, false, "claude", { checks: passChecks, reviewSession: (async () =>
      ({ status: "finished", observations: { nativeOutcome: "succeeded", finalText: "Looks fine to me." } })) as never });
    const { view } = await launch(f);
    expect(view).toMatchObject({ phase: "uat-ready", canRecheckAcceptance: false, acceptance: { error: "The reviewer returned no verdict", counts: { met: 0 } } });
    expect(view.handover!.binding!.source_revision).toBe(view.head);
  }, 60_000);

  // DLV-184 (HUB-87 UAT, 2026-11-28): a handed-over candidate whose owner test failed is revised in place.
  describe("Request changes after a failed owner test", () => {
    const fail = (f: Awaited<ReturnType<typeof fixture>>, handover: { handover_id: string; revision: number }, note = "It still says before") =>
      expect(recordResult({ root: f.root, handover_id: handover.handover_id, revision: handover.revision, scenario_id: "greeting", result: "fail", note, step: 1,
        actor: "fixture-owner", command_id: randomUUID(), now: new Date().toISOString() }).ok).toBe(true);

    it("revises the tested candidate from the failed step and note, checks it again and hands over the next revision of the same steps", async () => {
      const instructions: string[] = [], reviews: ReviewRequest["request"][] = [];
      const f = await fixture(false, false, false, "claude", { checks: passChecks, session: writer(["after", "after, fixed"], instructions) as never,
        reviewSession: verdictReview({}, reviews) as never });
      const { id, view: ready } = await launch(f);
      expect(ready).toMatchObject({ phase: "uat-ready", canRequestChanges: false, uat_findings: [] });
      await expect(f.lane.requestChanges(id, ready.head!)).rejects.toThrow("Request changes needs a paused acceptance check, a failed owner test or the owner's notes");
      const tested = ready.handover!;
      fail(f, tested);
      const failed: LocalRunView = await f.lane.detail(id);
      expect(failed).toMatchObject({ phase: "uat-ready", canRequestChanges: true, canStop: false, uat_findings: [{ id: "uat:greeting", source: "Owner UAT",
        state: "fail", step: 1, action: "Read greeting", expected: "after", note: "It still says before" }] });
      // The item's acceptance changed since launch: the run cannot be revised against the old text.
      const book = join(f.root, PM, "Delivery/Delivery — Master Book.md"), original = readFileSync(book, "utf8");
      writeFileSync(book, original.replace("changed greeting", "changed greeting, twice"));
      await expect(f.lane.requestChanges(id, ready.head!)).rejects.toThrow("Acceptance changed. Discard this run and start a new one.");
      writeFileSync(book, original);
      const routed = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
        body: { action: "request-changes", run_id: id, expected_head: ready.head, note: "Read it aloud." } }, { kind: "browser" }, { local: f.lane });
      expect(routed).toMatchObject({ status: 200, json: { ok: true, run_id: id } });
      await f.lane.wait(id);
      const revised: LocalRunView = await f.lane.detail(id);
      expect(revised).toMatchObject({ phase: "uat-ready", revisions_used: 1, revision: null, uat_findings: [], canRequestChanges: false });
      expect(revised.head).not.toBe(ready.head);
      expect(git(revised.workspace, "rev-parse", "HEAD~1")).toBe(ready.head);
      expect(revised.handover).toMatchObject({ handover_id: tested.handover_id, revision: tested.revision + 1, binding: { source_revision: revised.head } });
      expect(revised.handover!.scenarios[0].result).toBe("pending");
      expect(instructions[1]).toContain("This is revision 1 of 2 of DLV-900. The owner tested the sealed candidate " + ready.head!.slice(0, 12));
      expect(instructions[1]).toContain("Owner test results (requirements; each is also checked as a criterion):\n- [fail] (Owner UAT) Greeting, step 1: Read greeting → expected: after\n  Evidence: Owner saw: It still says before");
      expect(instructions[1]).toContain("Owner notes (they are also checked as criteria):\nRead it aloud.");
      expect(criterionIds(reviews[1].instruction)).toEqual(["outcome", "a1", "uat1_1", "note1", "uat"]);
      expect(reviews[1].instruction).toContain("[uat1_1] (Owner UAT finding) Greeting, step 1: Read greeting. The owner's test recorded fail: \"It still says before\". Met only when");
      expect(revised.revisions).toMatchObject([{ n: 1, kind: "uat", state: "sealed", from_head: ready.head, to_head: revised.head, note: "Read it aloud.",
        findings: [{ id: "uat:greeting", state: "fail" }] }]);
      expect(revised.candidates).toMatchObject([
        { n: 1, head: ready.head, outcome: "revision-requested" },
        { n: 2, head: revised.head, source: "revision", revision: 1, outcome: "handed-over" }]);
    }, 90_000);

    // DLV-188: ERA Steward's Fix block sends a ready candidate back before the owner tests it.
    it("sends a ready candidate back before testing, with the owner's notes as requirements", async () => {
      const instructions: string[] = [];
      const f = await fixture(false, false, false, "claude", { checks: passChecks, session: writer(["after", "after, fixed"], instructions) as never });
      const { id, view: ready } = await launch(f);
      const tested = ready.handover!;
      await expect(f.lane.requestChanges(id, ready.head!, "  ")).rejects.toThrow("the owner's notes");
      const routed = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
        body: { action: "request-changes", run_id: id, expected_head: ready.head, note: "- Keep the time when the place changes." } }, { kind: "browser" }, { local: f.lane });
      expect(routed).toMatchObject({ status: 200, json: { ok: true, run_id: id } });
      await f.lane.wait(id);
      const revised: LocalRunView = await f.lane.detail(id);
      expect(revised).toMatchObject({ phase: "uat-ready", revisions_used: 1, revision: null, uat_findings: [],
        revisions: [{ n: 1, kind: "uat", review: true, state: "sealed", from_head: ready.head, note: "- Keep the time when the place changes.", findings: [] }] });
      expect(revised.head).not.toBe(ready.head);
      expect(revised.handover).toMatchObject({ handover_id: tested.handover_id, revision: tested.revision + 1, binding: { source_revision: revised.head } });
      expect(instructions[1]).toContain("The owner reviewed the sealed candidate " + ready.head!.slice(0, 12) + " in this worktree before testing it");
      expect(instructions[1]).toContain("Owner notes (they are also checked as criteria):\n- Keep the time when the place changes.");
      expect(instructions[1]).not.toContain("Owner test results");
      expect(revised.activity.map((row: { summary: string | null }) => row.summary)).toContain("Owner requested changes before testing · revision 1 of 2");
    }, 90_000);

    // DLV-189: the owner changed the item's criteria from UAT; the run takes the new item text and is revised to meet it.
    it("sends a ready candidate back with new criteria, only when the request says the criteria changed", async () => {
      const instructions: string[] = [];
      const f = await fixture(false, false, false, "claude", { checks: passChecks, session: writer(["after", "after, fixed"], instructions) as never });
      const { id, view: ready } = await launch(f);
      const book = join(f.root, PM, "Delivery/Delivery — Master Book.md"), original = readFileSync(book, "utf8");
      writeFileSync(book, original.replace("- **Acceptance:** changed greeting\n", "- **Acceptance:** changed greeting\n- **Acceptance:** greeting is read aloud\n"));
      await expect(f.lane.requestChanges(id, ready.head!, "Read it aloud.")).rejects.toThrow("Acceptance changed. Stop this run and start a new one.");
      const routed = await routeLocal({ method: "POST", path: "/api/delivery/v2/local", loopbackPeer: true,
        body: { action: "request-changes", run_id: id, expected_head: ready.head, criteria: "true" } }, { kind: "browser" }, { local: f.lane });
      expect(routed).toMatchObject({ status: 200, json: { ok: true, run_id: id } });
      await f.lane.wait(id);
      const revised: LocalRunView = await f.lane.detail(id);
      expect(revised).toMatchObject({ phase: "uat-ready", revisions_used: 1,
        revisions: [{ n: 1, kind: "uat", review: true, state: "sealed", note: null, criteria: { before: ["changed greeting"], after: ["changed greeting", "greeting is read aloud"] } }] });
      expect(revised.work.brief).toContain("greeting is read aloud");
      expect(instructions[1]).toContain("changed the item's acceptance criteria");
      expect(instructions[1]).toContain("greeting is read aloud");
      expect(revised.activity.map((row: { summary: string | null }) => row.summary)).toContain("Owner requested changes with new criteria · revision 1 of 2");
    }, 90_000);

    it("returns to the tested candidate and its failed handover when the revision fails Verify, without counting it", async () => {
      let call = 0;
      const f = await fixture(false, false, false, "claude", {
        checks: async () => { const results = await passChecks(); if (++call === 2) results[2] = { ...results[2], exit: 1, stdout: "revision broke a test" }; return results; },
        session: writer(["after", "after, broken"]) as never });
      const { id, view: ready } = await launch(f);
      const tested = ready.handover!;
      fail(f, tested);
      await f.lane.requestChanges(id, ready.head!);
      await f.lane.wait(id);
      const view: LocalRunView = await f.lane.detail(id);
      expect(view).toMatchObject({ phase: "uat-ready", head: ready.head, revision: null, revisions_used: 0, canRequestChanges: true, canReuseAttempt: true,
        handover: { handover_id: tested.handover_id, revision: tested.revision }, uat_findings: [{ id: "uat:greeting" }],
        revisions: [{ n: 1, kind: "uat", state: "failed", failure: { code: "checks", step: "Verify" } }] });
      expect(view.candidates).toMatchObject([{ n: 1, head: ready.head, outcome: "handed-over" }]);
      expect(git(view.workspace, "rev-parse", "HEAD")).toBe(ready.head);
      expect(git(view.workspace, "status", "--porcelain", "--untracked-files=all")).toBe("");
      expect(f.store.getRun(id).lifecycle).toBe("ACTIVE");
    }, 90_000);
  });

  describe("regression proof for bug items", () => {
    // A stand-in for Vitest's JSON reporter: the "test" compares one file with an expected value.
    const FAKE_VITEST = [
      'import { readFileSync, writeFileSync } from "node:fs";',
      'import { resolve } from "node:path";',
      "const args = process.argv.slice(2);",
      'const out = args.find(arg => arg.startsWith("--outputFile=")).slice(13);',
      'const spec = JSON.parse(readFileSync(args[1], "utf8"));',
      'const pattern = new RegExp(args[args.indexOf("-t") + 1]);',
      'const fullName = [spec.suite, spec.title].filter(Boolean).join(" ");',
      'const actual = readFileSync(spec.file || "greeting.txt", "utf8").trim();',
      "const passed = actual === spec.expect;",
      "const message = \"AssertionError: expected '\" + actual + \"' to be '\" + spec.expect + \"'\";",
      'const status = !pattern.test(fullName) ? "skipped" : passed ? "passed" : "failed";',
      'writeFileSync(out, JSON.stringify({ testResults: [{ name: resolve(args[1]), assertionResults: [{ fullName, title: spec.title, status, failureMessages: status === "failed" ? [message] : [] }] }] }));',
      "process.exitCode = passed ? 0 : 1;",
    ].join("\n");
    async function bug(spec: Record<string, string>, expected: string, seen: string[] = []) {
      const test = "tests/greeting.test.ts";
      const f = await fixture(false, false, false, "claude", { checks: passChecks,
        session: writer(["after"], seen, { regression: [{ test, name: spec.declared ?? spec.title, expected_failure: expected }] }, { [test]: JSON.stringify(spec) }) as never,
        prepareDependencies: async (workspace: string) => {
          put(workspace, "node_modules/.pnpm/lock.yaml", readFileSync(join(workspace, "pnpm-lock.yaml"), "utf8"));
          put(workspace, "node_modules/vitest/vitest.mjs", FAKE_VITEST);
          return { status: 0 };
        } });
      const book = join(f.root, `${PM}/Delivery/Delivery — Master Book.md`);
      writeFileSync(book, readFileSync(book, "utf8").replace("**Outcome:** greeting changes", "**Outcome:** greeting changes\n\n**Kind:** bug"));
      git(f.root, "commit", "-am", "mark the fixture item a bug");
      return { f, ...(await launch(f)) };
    }
    const proof = (view: LocalRunView) => view.acceptance!.criteria.find(entry => entry.id === "regression1");
    it("is met when the test fails on the base for the declared reason and passes on the candidate", async () => {
      const seen: string[] = [];
      // Declared the way Vitest prints it; -t and the report join the names with spaces.
      const { view } = await bug({ suite: "greeting", title: "reads after", declared: "greeting > reads after", expect: "after" }, "expected 'before' to be 'after'", seen);
      expect(seen[0]).toContain('"regression":[{"test"');
      expect(proof(view)).toMatchObject({ state: "met", by: "supervisor" });
      expect(proof(view)!.evidence[0]).toContain("Base: failed — AssertionError: expected 'before' to be 'after'");
      expect(view).toMatchObject({ phase: "uat-ready", acceptance: { state: "passed" } });
      expect(git(view.workspace, "status", "--porcelain", "--untracked-files=all")).toBe("");
    }, 60_000);
    it("is missed when the test already passes before the fix", async () => {
      const { view } = await bug({ title: "instructions exist", expect: "Fixture instructions", file: "CLAUDE.md" }, "expected");
      expect(proof(view)).toMatchObject({ state: "missed", evidence: ["Passes before the fix, so it does not prove the bug fixed", expect.any(String), expect.any(String)] });
      expect(view).toMatchObject({ phase: "uat-ready", acceptance: { state: "paused" } });
    }, 60_000);
    it("is unclear when the base fails for another reason", async () => {
      const { view } = await bug({ title: "greeting reads after", expect: "after" }, "expected 'nothing' to be 'after'");
      expect(proof(view)).toMatchObject({ state: "unclear", evidence: ["Failed on the base for a different reason", expect.any(String), expect.any(String)] });
      expect(view.phase).toBe("uat-ready");
    }, 60_000);
  });
});
