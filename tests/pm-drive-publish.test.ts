// One-way Google Drive publisher (scripts/pm/drive-publish.mjs).
// Real temp directories stand in for the repo and the Drive folder; the supervisor store is a
// fake whose Proxy refuses every method outside STORE_READS. No Drive, network, model or Delivery call.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { promises as nodeFsp } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  FOLDERS,
  STORE_READS,
  buildUatStatus,
  createDrivePublisher,
  loadDocuments,
  readDeliveryFromStore,
  resolveDriveRoot,
  selectDocuments,
  selectVault,
} from "../scripts/pm/drive-publish.mjs";
import { bindDirect, bindRun, freezeHandover, listUat, recordResult, signOff, submitFeedback } from "../scripts/delivery-v2/uat.mjs";
import { localTime, ownerBrief } from "../scripts/pm/drive-local-status.mjs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

let base: string;
let pm: string;
let docs: string;
let drive: string;

const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, "utf8");
};
const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const tree = (dir: string, prefix = ""): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name), prefix + e.name + "/") : [prefix + e.name]));

function fakeStore(overrides: Loose = {}) {
  const calls: string[] = [];
  const data: Loose = {
    listRuns: () => [
      { run_id: "r-open", work_id: "DLV-1", contract_id: "c1", contract_revision: 1, lifecycle: "RUNNING", closed_outcome: null, waiting_reason: null, created_at: "2026-10-25T00:00:00Z", updated_at: "2026-10-25T01:00:00Z" },
      { run_id: "r-done", work_id: "DLV-2", contract_id: "c2", contract_revision: 1, lifecycle: "CLOSED", closed_outcome: "verified_candidate", waiting_reason: null, created_at: "2026-10-24T00:00:00Z", updated_at: "2026-10-24T01:00:00Z" },
    ],
    getContract: (id: string) => ({ outcome: "Outcome " + id }),
    listJobs: (run: string) => (run === "r-open" ? [{ job_id: "j1", status: "active" }, { job_id: "j2", status: "unknown" }] : [{ job_id: "j3", status: "finished" }]),
    listPlans: (run: string) => (run === "r-open" ? [{ plan_id: "p1", revision: 2, status: "proposed" }] : []),
    listQuestions: (run: string) => (run === "r-open" ? [{ question_id: "q1", status: "open", blocking: 1 }] : []),
    latestResult: (run: string) => (run === "r-done" ? { result_id: "res1", result_version: 3, record_json: JSON.stringify({ candidateVerified: true, criterion_states: [{ criterion_id: "c-a", state: "pass" }] }) } : null),
    listApplications: () => [],
    ...overrides,
  };
  const store = new Proxy({}, {
    get: (_t, name: string) => {
      if (!(STORE_READS as readonly string[]).includes(name)) throw new Error("store method outside STORE_READS: " + name);
      return (...args: unknown[]) => {
        calls.push(name);
        return data[name](...args);
      };
    },
  });
  return { store, calls };
}

function build(overrides: Loose = {}) {
  let delivery: Loose = overrides.delivery ?? readDeliveryFromStore(fakeStore().store);
  let tick = 0;
  const publisher = createDrivePublisher({
    root: base,
    pmDir: pm,
    docsDir: docs,
    driveRoot: drive,
    readDelivery: () => delivery,
    readRollups: () => null,
    statePath: join(base, ".pm", "drive-publish.json"),
    now: () => new Date(Date.UTC(2026, 9, 25, 12, 0, tick++)).toISOString(),
    env: {},
    ...overrides.publisher,
  });
  return { publisher, setDelivery: (value: Loose) => (delivery = value) };
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "pm-drive-"));
  pm = join(base, "ERA Notes", "10 - Project Management");
  docs = join(base, "docs");
  drive = join(base, "drive");
  mkdirSync(drive);
  put(join(pm, "_index.md"), "# index");
  put(join(pm, "_Decisions.md"), "# decisions");
  put(join(pm, "Delivery", "4 - Checklist.md"), "- [ ] DLV-1 item");
  put(join(pm, "Delivery", "Delivery \u2014 Master Book.md"), "# book");
  put(join(pm, "Delivery", "scratch notes.md"), "not selected");
  put(join(pm, "Plans", "Delivery V2.md"), "# plan");
  put(join(pm, "_Archive", "old.md"), "archived");
  put(join(pm, "_Templates", "t.md"), "template");
  put(join(pm, ".pm", "era-issues.jsonl"), "{}");
  put(join(pm, "_dashboard.html"), "<html>");
  put(join(pm, "_Planning.json"), "{}");
  put(join(docs, "Delivery-UAT.md"), "# uat");
  put(join(docs, "ERA-Steward-Runbook.md"), "# runbook");
  put(join(docs, "ENV.md"), "env docs stay local");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("temporary Local session review", () => {
  const id = "local-00000000-0000-0000-0000-000000000001";
  const other = "local-00000000-0000-0000-0000-000000000002";
  const target = (key = id) => join(drive, FOLDERS.review, key + ".md");
  const active = (key = id) => ({
    lane: "local", run_id: key, work_id: "BUD-95", title: "Expense feedback", phase: "checking", updated_at: "2026-11-22T10:00:00Z",
    blockers: [], ownerActions: [], progress: { jobs: { total: 1 }, criteria: { total: 0 } },
    evidence: { head: null as string | null, base: null as string | null, handover_id: null as string | null,
      checks: [{ name: "typecheck", state: "pass", exit: 0 }], review_document: FOLDERS.review + "/" + key + ".md" },
  });
  const observed = (...runs: ReturnType<typeof active>[]) => ({ available: true, runs, requests: [] });
  it("reads only the sealed comparison and receipts, and binds the direct Local handover to the same head", async () => {
    const repo = join(base, "fixture");
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.test",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.no-hooks", ...args], { cwd: repo, encoding: "utf8" }).trim();
    git("init", "--quiet");
    put(join(repo, "src", "example.ts"), "export const value = 1;\n");
    git("add", ".");
    git("commit", "-qm", "base");
    const run = active();
    run.evidence.base = git("rev-parse", "HEAD");
    put(join(repo, "src", "example.ts"), "export const value = 2;\n");
    put(join(repo, "tests", "fixtures", "private.ts"), "PRIVATE FIXTURE");
    put(join(repo, ".env.test"), "PRIVATE ENV");
    put(join(repo, "src", "oversized.ts"), "BIG PATCH".repeat(7000));
    put(join(repo, "src", "accidental.ts"), "ghp_" + "a".repeat(36));
    git("add", ".");
    git("commit", "-qm", "candidate");
    run.evidence.head = git("rev-parse", "HEAD");
    put(join(repo, "src", "example.ts"), "UNCOMMITTED CHECKOUT CONTENT");
    const frozen: Loose = freezeHandover({ root: base, subject: { delivery_ref: "local:" + id, work_id: run.work_id, title: run.title },
      binding: bindDirect({ source_revision: run.evidence.head, delivery_ref: "local:" + id }),
      environment: { target: "local", build: run.evidence.head }, ready: true, now: run.updated_at,
      content: { summary: "Check expense feedback", scenarios: [{ id: "S1", title: "Check amount", steps: [{ action: "Open Expense.", expected: "Amount appears." }] }] } });
    expect(frozen.ok).toBe(true);
    run.evidence.handover_id = frozen.handover.handover_id;
    const views = () => listUat({ root: base, now: run.updated_at }).handovers;
    const { publisher } = build({ delivery: observed(run), publisher: { root: repo, readUat: views } });
    const first: Loose = await publisher.publishNow();
    expect(first.ok).toBe(true);
    expect(first.status.delivery.runs[0].evidence.uat).toMatchObject({ revision: 1, required: 1, passed: 0 });
    const review = readFileSync(target(), "utf8");
    expect(review).toContain("+export const value = 2;");
    expect(review).toContain(run.evidence.head);
    expect(review).toContain("typecheck · pass · exit 0");
    expect(review).toContain("Frozen handover r1");
    expect(review).toMatch(/src\/accidental\.ts · \+1 −0 \(content withheld by the credential scan\)/u);
    expect(review).toMatch(/src\/oversized\.ts · \+1 −0 \(over the per-file limit\)/u);
    expect(review).not.toMatch(/PRIVATE FIXTURE|PRIVATE ENV|UNCOMMITTED|BIG PATCH|ghp_/u);
    expect(JSON.stringify(publisher.state())).not.toContain("export const value");
    // A refreshed head invalidates the frozen handover and cached comparison.
    run.evidence.head = "1".repeat(40);
    const next: Loose = await publisher.publishNow({ docs: false });
    expect(next.ok).toBe(true);
    expect(next.status.delivery.runs[0].evidence.uat).toBeUndefined();
    const refreshed = readFileSync(target(), "utf8");
    expect(refreshed).toContain("comparison is unavailable");
    expect(refreshed).toContain("No matching ready handover");
    expect(refreshed).not.toContain("export const value");
    publisher.stop();
  });

  // DLV-184 (HUB-87, 2026-11-28): Dot read "Ready for owner UAT" for a run whose required test had failed.
  it("turns a failed owner test into the run's attention and carries the owner's note to status, the UAT document and the review", async () => {
    const run: Loose = { ...active(), phase: "uat-ready",
      attention: { state: "waiting-owner", reason: "Ready for owner UAT", since: "2026-11-28T16:17:15.329Z", action: "Review candidate and UAT" } };
    run.evidence.head = "a".repeat(40);
    const frozen: Loose = freezeHandover({ root: base, subject: { delivery_ref: "local:" + id, work_id: run.work_id, title: run.title },
      binding: bindDirect({ source_revision: run.evidence.head, delivery_ref: "local:" + id }), environment: { target: "local", build: run.evidence.head },
      ready: true, now: run.updated_at, content: { summary: "Chores", scenarios: [
        { id: "S1", title: "Timed chore", steps: [{ action: "Type: add a chore at 6pm", expected: "Added with Undo" }] },
        { id: "S2", title: "Today", steps: [{ action: "Add Mop", expected: "Added" }] }] } });
    run.evidence.handover_id = frozen.handover.handover_id;
    expect(recordResult({ root: base, handover_id: frozen.handover.handover_id, revision: 1, scenario_id: "S1", result: "fail", note: "Only a Chores card",
      step: 1, command_id: "c-fail", actor: "owner", now: "2026-11-28T17:34:44.982Z" }).ok).toBe(true);
    const views = () => listUat({ root: base, now: "2026-11-28T17:40:00.000Z" }).handovers;
    const { publisher } = build({ delivery: observed(run), publisher: { readUat: views } });
    const result: Loose = await publisher.publishNow();
    expect(result.status.delivery.runs[0].evidence.uat).toMatchObject({ state: "needs-changes", passed: 0, required: 2, open_reports: 0,
      failures: [{ scenario_id: "S1", title: "Timed chore", required: true, result: "fail", step: 1, action: "Type: add a chore at 6pm",
        expected: "Added with Undo", note: "Only a Chores card", at: "2026-11-28T17:34:44.982Z" }] });
    expect(result.status.attention).toEqual([expect.objectContaining({ run_id: id, work_id: "BUD-95", state: "waiting-owner", reason: "UAT failed · 1 of 2 required",
      since: "2026-11-28T17:34:44.982Z", action: "Request changes or Discard", needs_you: true,
      next: "Your test failed. Request changes sends your notes to the builder as the fix list; Discard ends the run." })]);
    expect(result.status.paused).toBe(true);
    expect(result.status.pendingOwnerActions).toContainEqual(expect.objectContaining({ run_id: id, label: "Request changes or Discard" }));
    const now = readFileSync(join(drive, FOLDERS.status, "status.md"), "utf8");
    expect(now).toContain("UAT failed · 1 of 2 required");
    expect(now).toContain("  - UAT fail · Timed chore · step 1 — Only a Chores card");
    expect(readFileSync(join(drive, FOLDERS.status, "UAT", `${frozen.handover.handover_id}.md`), "utf8")).toContain("Owner at step 1: Only a Chores card");
    expect(readFileSync(target(), "utf8")).toContain("- fail · Timed chore · step 1: Type: add a chore at 6pm → expected: Added with Undo — Owner: Only a Chores card");
    publisher.stop();
  });

  // DLV-194 (HUB-117, 2026-12-06): after Sign off, Merge waited on Mark reviewed and Steward said nothing.
  it("asks for the flagged-file review after Sign off, then for Merge once the files are reviewed", async () => {
    const run: Loose = { ...active(), phase: "uat-ready",
      attention: { state: "waiting-owner", reason: "Ready for owner UAT", since: "2026-12-06T14:00:00.000Z", action: "Review candidate and UAT" } };
    run.evidence.head = "b".repeat(40);
    run.evidence.risk = { required: true, reviewed: false, flagged: [{ path: "src/app/api/items/[id]/route.ts", domains: ["auth-household"] }] };
    const frozen: Loose = freezeHandover({ root: base, subject: { delivery_ref: "local:" + id, work_id: run.work_id, title: run.title },
      binding: bindDirect({ source_revision: run.evidence.head, delivery_ref: "local:" + id }), environment: { target: "local", build: run.evidence.head },
      source: { kind: "local-supervisor", ref: id }, ready: true, now: run.updated_at, content: { summary: "Location", scenarios: [{ id: "S1", title: "Set a location", steps: [{ action: "Type it", expected: "Saved" }] }] } });
    run.evidence.handover_id = frozen.handover.handover_id;
    expect(recordResult({ root: base, handover_id: frozen.handover.handover_id, revision: 1, scenario_id: "S1", result: "pass", step: 1,
      command_id: "c-pass", actor: "owner", now: "2026-12-06T15:00:00.000Z" }).ok).toBe(true);
    expect(signOff({ root: base, handover_id: frozen.handover.handover_id, revision: 1, command_id: "c-sign", actor: "owner", now: "2026-12-06T15:02:31.000Z" }).ok).toBe(true);
    const views = () => listUat({ root: base, now: "2026-12-06T15:05:00.000Z" }).handovers;
    const { publisher } = build({ delivery: observed(run), publisher: { readUat: views } });
    const first: Loose = await publisher.publishNow();
    expect(first.status.attention).toEqual([expect.objectContaining({ run_id: id, state: "waiting-owner", reason: "Signed off · 1 flagged file to review",
      action: "Review flagged files", needs_you: true, next: expect.stringContaining("ask ERA Steward to review them") })]);
    run.evidence.risk = { ...run.evidence.risk, reviewed: true };
    // DLV-195: lines both sides changed wait for the owner's choice; Steward is alerted.
    run.evidence.merge = { state: "ready", commit: null, ai: [], carried: [], conflicts: [], pending: 2 };
    const choosing: Loose = await publisher.publishNow({ docs: false });
    expect(choosing.status.attention).toEqual([expect.objectContaining({ reason: "Merge · 2 conflicts to choose", action: "Choose merge conflicts",
      needs_you: true, next: expect.stringContaining("Ask ERA Steward which to keep") })]);
    run.evidence.merge = { ...run.evidence.merge, pending: 0 };
    const second: Loose = await publisher.publishNow({ docs: false });
    expect(second.status.delivery.runs[0].ownerActions).toEqual([expect.objectContaining({ kind: "local-merge", label: "Review merge" })]);
    publisher.stop();
  });

  // DLV-186 (HUB-117, 2026-12-03): Steward called the Gym replay missing and the tests passed. The Gym had run
  // in Seal over related files only, and the risk classifier had flagged the shared route. Drive showed neither.
  it("puts computed warnings first, the item's Gym cases with their result, red flags, every file and prioritised excerpts", async () => {
    const repo = join(base, "fixture");
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.test",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.no-hooks", ...args], { cwd: repo, encoding: "utf8" }).trim();
    git("init", "--quiet", "-b", "main");
    const gymRow = (id: string, source: string) => JSON.stringify({ id, source, turns: ["Location for " + id], expect: { outcome: "done" } });
    put(join(repo, "src", "app", "api", "items", "route.ts"), "export const a = 1;\n");
    put(join(repo, "src", "features", "era", "turn.ts"), "export const t = 1;\n");
    put(join(repo, "src", "features", "era", "zeta.ts"), "export const z = 1;\n");
    put(join(repo, "tests", "era-gym", "reports.jsonl"), gymRow("report-hub-1", "HUB-1") + "\n");
    put(join(repo, "tests", "era-gym", "known-misses.json"), JSON.stringify({ B: ["budget-011"] }));
    put(join(repo, "tests", "a.test.ts"), "it('x', () => {});\n");
    git("add", ".");
    git("commit", "-qm", "base");
    const baseRev = git("rev-parse", "HEAD");
    git("checkout", "-qb", "candidate");
    put(join(repo, "src", "app", "api", "items", "route.ts"), "export const a = 2;\nconst r = await fetch('/x');\n");
    put(join(repo, "src", "features", "era", "zeta.ts"), "export const z = 2;\n");
    put(join(repo, "src", "features", "era", "turn.ts"), "export const t = 2;\n");
    put(join(repo, "migrations", "2026-12-03_add.sql"), "alter table x add column y int;\n");
    put(join(repo, "tests", "a.test.ts"), "it.skip('x', () => {});\n");
    put(join(repo, "tests", "era-gym", "reports.jsonl"), [gymRow("report-hub-1", "HUB-1"), gymRow("report-hub-1-b", "HUB-1"), gymRow("other", "HUB-2")].join("\n") + "\n");
    git("add", ".");
    git("commit", "-qm", "Build HUB-1");
    const headRev = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    put(join(repo, "src", "features", "era", "zeta.ts"), "export const z = 3;\n");
    git("commit", "-qam", "main moves");
    put(join(repo, "src", "features", "era", "turn.ts"), "UNCOMMITTED MAIN EDIT\n");
    const gym = { complete: true, unrecorded: "A: 1", decision: null, miss_count: 2,
      misses: [{ id: "budget-011", turn: "show my expenses", outcome: "no_action" }, { id: "report-hub-1-b", turn: "Location", outcome: "no_action" }] };
    const run: Loose = { ...active(), work_id: "HUB-1", phase: "uat-ready", settings: { executor: "claude", model: "claude-sonnet-5-5", effort: null },
      attention: { state: "waiting-owner", reason: "Ready for owner UAT", since: "2026-12-03T10:43:08.761Z", action: "Review candidate and UAT" } };
    Object.assign(run.evidence, { base: baseRev, head: headRev,
      checks: [{ name: "test", state: "pass", exit: 0, reused: "seal-hook-related", scope: "related", tests: { passed: 10, skipped: 2 }, gym }],
      risk: { required: true, reviewed: false, flagged: [{ path: "src/app/api/items/route.ts", domains: ["auth-household"] }] },
      work: { campaign: "Hub & ERA", book: "Hub & ERA/Book.md", brief: "**Outcome:** x\n- **Reading guide:** start at `src/features/era/turn.ts`" },
      questions: [{ id: "q1", state: "open", questions: [{ header: "Scope", question: "Which event?", options: ["First", "Second"], multi: false }], answers: null }],
      narration: [{ at: "2026-12-03T10:00:00Z", text: "I could not run ESLint." }],
      session: { segments: 1, status: "finished", outcome: "succeeded", usage: { input: 1, cached_input: 2, cache_creation: 3, output: 4, cost_usd: 7.32 }, native_messages: 9, final_text: "# Done\nAll good." } });
    const sibling: Loose = { ...active(other), work_id: "HUB-2", phase: "building" };
    Object.assign(sibling.evidence, { base: baseRev, head: headRev });
    const { publisher } = build({ delivery: observed(run, sibling), publisher: { root: repo, timeZone: "Asia/Beirut" } });
    const result: Loose = await publisher.publishNow();
    expect(result.ok).toBe(true);
    const review = readFileSync(target(), "utf8");
    // DLV-187: the owner brief comes first, in the owner's clock, with the one thing to do and where.
    expect(review.indexOf("## Owner brief")).toBeLessThan(review.indexOf("## Warnings"));
    expect(review).toContain("**HUB-1 · Needs you · Ready for owner UAT** · since Thu 3 Dec, 12:43 (Asia/Beirut)");
    expect(review).toContain("- Needs you: yes · Answer the build's question in PM: Which event?");
    expect(review).toContain(`- Open in PM (laptop): http://127.0.0.1:4317/#/delivery/run/${id}`);
    expect(result.status.steward).toMatchObject({ playbook: "01 - PM Documentation/Docs/ERA-Steward-Playbook.md", time_zone: "Asia/Beirut", stale_after_minutes: 10 });
    expect(result.status.attention[0]).toMatchObject({ run_id: id, needs_you: true, key: expect.stringMatching(/^[0-9a-f]{12}$/u),
      next: "Answer the build's question in PM: Which event?", link: `http://127.0.0.1:4317/#/delivery/run/${id}` });
    const warnings = review.slice(review.indexOf("## Warnings"), review.indexOf("\n## ", review.indexOf("## Warnings") + 5));
    for (const expected of ["related to the change", "2 tests skipped", "Risk flag: src/app/api/items/route.ts (auth-household), not yet reviewed",
      "Migration changed: the owner runs the SQL", "raw fetch( in src/", "src/app/api/items/route.ts:2", "Skipped, focused or todo test", "tests/a.test.ts:1",
      "outside the known list (candidate): report-hub-1-b", "This item's Gym cases missed: report-hub-1-b", "main moved 1 commits", "src/features/era/zeta.ts",
      "uncommitted edits in this candidate's files (src/features/era/turn.ts)", `Open run ${other} (HUB-2) changes the same files`, "waiting on 1 owner question", "no disposable database"])
      expect(warnings).toContain(expected);
    expect(review).toContain("Builder: claude · claude-sonnet-5-5");
    expect(review).toContain("- Scope: Which event? — options: First / Second");
    expect(review).toContain("> - **Reading guide:** start at `src/features/era/turn.ts`");
    expect(review).toContain("### Agent narration (the agent's own claims, not evidence)");
    expect(review).toContain("    # Done");
    expect(review).toContain("$7.32 (provider-reported, not a bill)");
    expect(review).toContain("- pass · report-hub-1 · \"Location for report-hub-1\"");
    expect(review).toContain("- miss → no_action · report-hub-1-b (new)");
    expect(review).not.toContain("· other ·");
    expect(review).toContain("- ✗ budget-011 \"show my expenses\" → no_action · known");
    expect(review).toContain("- M src/app/api/items/route.ts · +2 −1");
    expect(review).toMatch(/Commits:\n\n- [0-9a-f]+\tBuild HUB-1/u);
    // Risk-flagged first, then migrations, then the file the brief names, then other source, then tests.
    const order = ["src/app/api/items/route.ts", "migrations/2026-12-03_add.sql", "src/features/era/turn.ts", "src/features/era/zeta.ts", "tests/a.test.ts"]
      .map(path => review.indexOf("### " + path));
    expect(order.every(index => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(review).not.toContain("UNCOMMITTED MAIN EDIT");
    expect(result.status.delivery.runs[0].evidence.warnings).toEqual(expect.arrayContaining([expect.stringContaining("Risk flag")]));
    const now = readFileSync(join(drive, FOLDERS.status, "status.md"), "utf8");
    expect(now).toContain("  - Question for the owner: Which event? — First / Second");
    expect(now).toContain("  - Warning: Risk flag: src/app/api/items/route.ts");
    expect(now).toContain(`  - Review: ${FOLDERS.review}/${id}.md`);
    publisher.stop();
  }, 60_000);

  it("keeps an active or blocked run through an outage and prunes only closed packets on recovery and restart", async () => {
    const running = active(), blocked = { ...active(other), phase: "parked" };
    const { publisher, setDelivery } = build({ delivery: observed(running, blocked) });
    expect((await publisher.publishNow({ dryRun: true })).ok).toBe(true);
    expect(existsSync(target())).toBe(false);
    await publisher.publishNow();
    const original = readFileSync(target(), "utf8");
    setDelivery({ available: false, runs: [], requests: [] });
    await publisher.publishNow();
    expect(readFileSync(target(), "utf8")).toEqual(original);
    const otherFile = join(drive, FOLDERS.review, "owner notes.md");
    put(otherFile, "Keep these.");
    setDelivery(observed(blocked));
    await publisher.publishNow();
    expect(existsSync(target())).toBe(false);
    expect(existsSync(target(other))).toBe(true);
    publisher.stop();
    const restarted = build({ delivery: observed(), publisher: { statePath: null } }).publisher;
    await restarted.publishNow();
    expect(readdirSync(join(drive, FOLDERS.review))).toEqual(["owner notes.md"]);
    expect(readFileSync(otherFile, "utf8")).toBe("Keep these.");
    restarted.stop();
  });

  it("preserves a foreign file with a run-shaped name on both publish and prune", async () => {
    put(target(), "My review");
    const run = active();
    const { publisher, setDelivery } = build({ delivery: observed(run) });
    const result = await publisher.publishNow();
    expect(result.skipped).toContainEqual({ path: run.evidence.review_document, reason: "occupied" });
    expect(result.status.delivery.runs[0].evidence.review_available).toBe(false);
    setDelivery(observed());
    await publisher.publishNow();
    expect(readFileSync(target(), "utf8")).toBe("My review");
    publisher.stop();
  });
});

describe("selection", () => {
  it("publishes roadmap, backlog, decisions, plans and delivery docs only", () => {
    expect(selectDocuments({ pmDir: pm, docsDir: docs }).map((d) => d.dest)).toEqual([
      "Docs/Delivery-UAT.md",
      "Docs/ERA-Steward-Runbook.md",
      "PM/Delivery/4 - Checklist.md",
      "PM/Delivery/Delivery \u2014 Master Book.md",
      "PM/Plans/Delivery V2.md",
      "PM/_Decisions.md",
      "PM/_index.md",
    ]);
  });

  it("leaves out a document carrying a credential and reports the reason, never the value", () => {
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123";
    put(join(docs, "Delivery-Leak.md"), "token " + key);
    const loaded = loadDocuments(selectDocuments({ pmDir: pm, docsDir: docs }), {});
    expect(loaded.files.map((f: Loose) => f.dest)).not.toContain("Docs/Delivery-Leak.md");
    expect(loaded.skipped).toEqual([{ path: "Docs/Delivery-Leak.md", reason: expect.stringMatching(/^secret:shape:anthropic-key/u) }]);
    expect(JSON.stringify(loaded.skipped)).not.toContain(key);
  });
});

describe("delivery status", () => {
  it("projects runs from read-only store methods and nothing else", () => {
    const { store, calls } = fakeStore();
    const delivery: Loose = readDeliveryFromStore(store, { requests: [{ command_id: "cmd1", workId: "DLV-1", status: "pending", blocker: { code: "x" } }] });
    expect(delivery.available).toBe(true);
    expect(new Set(calls).size).toBeGreaterThan(0);
    for (const name of calls) expect(STORE_READS).toContain(name);

    const open = delivery.runs.find((r: Loose) => r.run_id === "r-open");
    expect(open.phase).toBe("RUNNING");
    expect(open.blockers).toEqual([
      { kind: "question", ref: "q1" },
      { kind: "unknown-job", ref: "j2" },
    ]);
    expect(open.ownerActions.map((a: Loose) => a.label)).toEqual(expect.arrayContaining(["Question", "Review plan", "Reconcile"]));
    expect(open.progress.jobs).toEqual({ total: 2, byStatus: { active: 1, unknown: 1 } });

    const done = delivery.runs.find((r: Loose) => r.run_id === "r-done");
    expect(done.phase).toBe("CLOSED/verified_candidate");
    expect(done.ownerActions.map((a: Loose) => a.label)).toContain("Apply");
    expect(done.evidence).toMatchObject({ result_id: "res1", result_version: 3, candidate_verified: true, link: "/pm/live#/delivery/run/r-done" });
    expect(delivery.requests[0]).toMatchObject({ command_id: "cmd1", blocker: { code: "x" } });
  });

  it("reports unavailable instead of throwing when the store read fails", () => {
    const { store } = fakeStore({ listRuns: () => { throw new Error("database is locked"); } });
    expect(readDeliveryFromStore(store)).toMatchObject({ available: false, reason: "database is locked", runs: [] });
  });

  it("publishes the Local candidate and its actionable phase while keeping check output private", () => {
    const run_id = "local-11111111-1111-4111-8111-111111111111";
    const head = "a".repeat(40);
    const record = { lane: "local", phase: "building", head, base: "b".repeat(40), work: { id: "BUD-95", title: "Private cache header" },
      checks: [{ name: "test", exit: 0, stdout: "private check output" }], handover_id: "uat-06bc4a08494c" };
    const row = { run_id, work_id: "BUD-95", lifecycle: "ACTIVE", closed_outcome: "", base_manifest_json: JSON.stringify(record) };
    const { store } = fakeStore({ listRuns: () => [row] });
    const read = (live?: Loose) => readDeliveryFromStore(store, { localSummaries: rows => {
      expect(rows).toEqual([row]);
      return live ? [{ run_id, ...live }] : [];
    } }).runs[0] as Loose;
    expect(read({ active: true, ownerActionKind: "local-question" })).toMatchObject({
      lane: "local", work_id: "BUD-95", title: "Private cache header", phase: "building",
      blockers: [{ kind: "question" }], ownerActions: [{ kind: "local-question" }],
      evidence: { head, runner_active: true, checks: [{ name: "test", state: "pass", exit: 0 }],
        handover_id: "uat-06bc4a08494c", review_document: FOLDERS.review + "/" + run_id + ".md" },
    });
    expect(read({ active: false, ownerAction: "Interrupted" }).blockers).toEqual([{ kind: "interrupted", ref: "local-supervisor" }]);
    expect(read().evidence.runner_active).toBeNull();
    row.base_manifest_json = JSON.stringify({ ...record, phase: "discarded", applied: { at: "2026-11-22T12:00:00Z" }, cleaned_at: "2026-11-22T13:00:00Z" });
    row.lifecycle = "CLOSED";
    row.closed_outcome = "discarded";
    expect(read()).toMatchObject({ phase: "CLOSED/discarded", ownerActions: [], evidence: { review_document: null,
      merged_at: "2026-11-22T12:00:00Z", pushed_commit: null, handover_id: record.handover_id } });
    expect(JSON.stringify(read())).not.toContain("private check output");
  });

  // DLV-186: everything PM records about an open session, scanned and without the worktree or home path.
  it("projects the builder, usage, parsed checks, risk, brief, regression, activity, narration and conversation of an open Local run", () => {
    const run_id = "local-22222222-2222-4222-8222-222222222222";
    const workspace = "C:\\Users\\someone\\WebApp\\budget-app-delivery\\HUB-1";
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123";
    const record = { lane: "local", phase: "uat-ready", head: "a".repeat(40), base: "b".repeat(40), workspace, branch: "delivery/HUB-1",
      work: { id: "HUB-1", title: "ERA sets a location", campaign: "Hub & ERA", book: "Hub & ERA/Book.md", row: "**HUB-1** row", brief: "**Outcome:** x\n\n- **Acceptance:** y" },
      settings: { executor: "claude", model: "claude-sonnet-5-5", effort: null },
      risk: { version: "local-risk@1", required: true, flagged: [{ path: "src/app/api/items/[id]/route.ts", domains: ["auth-household"] }] },
      checks: [
        { name: "typecheck", exit: 0, stdout: "Passed in the Seal commit hook on this commit.\n", reused: "seal-hook", started_at: "2026-12-03T10:38:40Z", finished_at: "2026-12-03T10:40:26Z" },
        { name: "test", exit: 0, reused: "seal-hook-related", stdout: "related only\nB ✗ budget-011 \"show my expenses\" → no_action {}\nnot recorded (A: 12)\n Test Files  38 passed (38)\n      Tests  686 passed | 13 skipped (699)\nprivate check output" },
        { name: "lint", exit: 0, stdout: "✖ 972 problems (0 errors, 972 warnings)" },
      ],
      acceptance: { state: "passed", criteria: [], head: "a".repeat(40),
        regression: [{ test: "src/x.test.ts", name: "x > y", state: "met", base: { status: "failed", message: `AssertionError at ${workspace}\\src\\x.test.ts:1` }, head: { status: "passed", message: "" } }],
        reviewer: { executor: "claude", model: "claude-sonnet-5-5", usage: { input: 8, cachedInput: 10, cacheCreation: 2, output: 3, costUsd: 0.3504 } } },
      candidates: [{ n: 1, head: "a".repeat(40), sealed_at: "2026-12-03T10:42:10Z", source: "build", outcome: "handed-over" }] };
    const row = { run_id, work_id: "HUB-1", lifecycle: "ACTIVE", closed_outcome: null, base_manifest_json: JSON.stringify(record) };
    const jobs = [
      { job_id: run_id, status: "finished", dispatch_started_at: "2026-12-03T10:26:27Z", settled_at: "2026-12-03T10:30:00Z",
        observations_json: JSON.stringify({ usage: { input: 100, cachedInput: 1000, cacheCreation: 10, output: 50, costUsd: 5 }, nativeMessageCount: 300 }) },
      { job_id: run_id + ":r1", status: "finished", settled_at: "2026-12-03T10:38:20Z",
        observations_json: JSON.stringify({ usage: { input: 78, cachedInput: 500, cacheCreation: 5, output: 27, costUsd: 2.32 }, nativeMessageCount: 372, finalText: `Done in ${workspace}\\src.\n\nI had no shell.` }) },
    ];
    const { store } = fakeStore({ listRuns: () => [row], listJobs: () => jobs });
    const live = { active: false, attempt: { n: 1, of: 1 }, events: [{ at: "2026-12-03T10:25:17Z", text: `Git exit 0 · ["git","worktree","add","${workspace.replace(/\\/gu, "\\\\")}"]` }],
      activity: { tools: { Read: 53, Edit: 42 }, messages: 30, subagent_messages: 2, last_at: "2026-12-03T10:38:15Z" },
      narration: [{ at: "2026-12-03T10:37:34Z", text: "I can't run ESLint here " + key }],
      questions: [{ id: "toolu_1", state: "answered", asked_at: "2026-12-03T10:30:00Z", answered_at: "2026-12-03T10:31:00Z",
        questions: [{ header: "Scope", question: "Which event?", options: [{ label: "First" }, { label: "Second" }], multiSelect: false }], answers: { "Which event?": "First" } }],
      messages: [{ at: "2026-12-03T10:32:00Z", text: "Use the later one", delivered_at: "2026-12-03T10:32:05Z" }] };
    const run = readDeliveryFromStore(store, { localSummaries: () => [{ run_id, ...live }] }).runs[0] as Loose;
    expect(run).toMatchObject({ settings: { executor: "claude", model: "claude-sonnet-5-5", effort: null }, branch: "delivery/HUB-1" });
    expect(run.evidence).toMatchObject({
      checks: [
        { name: "typecheck", reused: "seal-hook", duration_s: 106, typescript_errors: 0 },
        { name: "test", reused: "seal-hook-related", scope: "related", files: { passed: 38 }, tests: { passed: 686, skipped: 13 },
          gym: { complete: true, unrecorded: "A: 12", miss_count: 1, misses: [{ id: "budget-011", turn: "show my expenses", outcome: "no_action" }] } },
        { name: "lint", lint: { errors: 0, warnings: 972 } },
      ],
      work: { id: "HUB-1", campaign: "Hub & ERA", brief: "**Outcome:** x\n\n- **Acceptance:** y" },
      risk: { required: true, reviewed: false, flagged: [{ path: "src/app/api/items/[id]/route.ts", domains: ["auth-household"] }] },
      regression: [{ name: "x > y", state: "met", base: { status: "failed" }, head: { status: "passed" } }],
      reviewer: { model: "claude-sonnet-5-5", usage: { input: 8, cached_input: 10, cache_creation: 2, output: 3, cost_usd: 0.35 } },
      session: { segments: 2, status: "finished", started_at: "2026-12-03T10:26:27Z", settled_at: "2026-12-03T10:38:20Z", native_messages: 672,
        usage: { input: 178, cached_input: 1500, cache_creation: 15, output: 77, cost_usd: 7.32 } },
      cost_usd: 7.67,
      activity: { tools: { Read: 53, Edit: 42 }, messages: 30, subagent_messages: 2, last_at: "2026-12-03T10:38:15Z" },
      questions: [{ state: "answered", questions: [{ header: "Scope", question: "Which event?", options: ["First", "Second"], multi: false }], answers: [{ question: "Which event?", answer: "First" }] }],
      owner_messages: [{ text: "Use the later one", delivered_at: "2026-12-03T10:32:05Z" }],
      candidates: [{ n: 1, source: "build", outcome: "handed-over" }],
    });
    expect(run.evidence.session.final_text).toBe("Done in src.\n\nI had no shell.");
    expect(run.evidence.events[0].text).toBe("Git exit 0 · [\"git\",\"worktree\",\"add\",\"\"]");
    expect(run.evidence.regression[0].base.message).toBe("AssertionError at src\\x.test.ts:1");
    expect(run.evidence.narration).toEqual([{ at: "2026-12-03T10:37:34Z", text: "[withheld by the credential scan]" }]);
    const json = JSON.stringify(run);
    for (const leak of ["someone", "budget-app-delivery", "private check output", key]) expect(json).not.toContain(leak);
    // A closed run keeps its checks but drops the session detail.
    row.lifecycle = "CLOSED";
    const closed = readDeliveryFromStore(store, { localSummaries: () => [{ run_id, ...live }] }).runs[0] as Loose;
    expect(closed.evidence.narration).toBeUndefined();
    expect(closed.evidence.checks[1].gym.misses).toEqual([]);
  });

  // DLV-187: one deterministic answer to "what is happening, does it need me, what do I do".
  it("briefs the owner in their clock, and changes the key only when the situation changes", () => {
    const options = { timeZone: "Asia/Beirut", pmUrl: "http://127.0.0.1:4317" };
    const run: Loose = { run_id: "local-x", work_id: "HUB-117", phase: "uat-ready", ownerActions: [],
      attention: { state: "waiting-owner", reason: "Ready for owner UAT", since: "2026-12-03T10:43:08.761Z", action: "Review candidate and UAT" },
      evidence: { head: "a".repeat(40), activity: { last_at: "2026-12-03T10:38:15Z" }, timeline: [
        { at: "2026-12-03T10:25:17Z", step: "Preparing" }, { at: "2026-12-03T10:26:27Z", step: "Builder started" },
        { at: "2026-12-03T10:41:20Z", step: "Checking" }, { at: "2026-12-03T10:41:21Z", step: "Checking" }, { at: "2026-12-03T10:43:08Z", step: "Ready for your test" }] } };
    const brief = ownerBrief(run, options) as Loose;
    expect(brief).toMatchObject({ headline: "HUB-117 · Needs you · Ready for owner UAT", since_local: "Thu 3 Dec, 12:43", needs_you: true,
      next: expect.stringContaining("Test the candidate"), pm_next: "PM waits for you.", link: "http://127.0.0.1:4317/#/delivery/run/local-x",
      last_activity_local: "Thu 3 Dec, 12:38",
      timeline: ["Thu 3 Dec, 12:25 Preparing", "12:26 Builder started", "12:41 Checking", "12:43 Ready for your test"] });
    expect((ownerBrief({ ...run, evidence: { ...run.evidence, activity: { last_at: "2026-12-03T11:00:00Z" } } }, options) as Loose).key).toBe(brief.key);
    expect((ownerBrief({ ...run, attention: { ...run.attention, reason: "UAT failed · 1 of 2 required", action: "Request changes or Discard" } }, options) as Loose)).toMatchObject({
      key: expect.not.stringMatching(brief.key), next: expect.stringContaining("Request changes sends your notes") });
    const working = ownerBrief({ ...run, attention: { state: "working", reason: "Building", since: run.attention.since, action: null } }, options) as Loose;
    expect(working).toMatchObject({ needs_you: false, next: null, pm_next: "PM is busy (Building). Nothing is needed from you yet." });
    expect(localTime("not a time", "Asia/Beirut")).toBeNull();
  });

  it("leaves historical cancelled questions and applied results out of pending owner actions", () => {
    const run = { run_id: "r-done", lifecycle: "CLOSED", closed_outcome: "cancelled" };
    const { store } = fakeStore({ listRuns: () => [run], listQuestions: () => [{ question_id: "old", status: "open", blocking: 1 }],
      listApplications: () => [{ application_id: "previous", state: "applied" }] });
    expect(readDeliveryFromStore(store).runs[0]).toMatchObject({ blockers: [], ownerActions: [] });
  });
});

describe("publishing", () => {
  it("publishes documents and status, then writes nothing when nothing changed", async () => {
    const { publisher } = build();
    const first = await publisher.publishNow({ full: true });
    expect(first.ok).toBe(true);
    expect(first.wrote).toHaveLength(7);
    expect(first.statusWritten).toBe(true);
    expect(tree(drive)).toEqual(
      expect.arrayContaining([
        "01 - PM Documentation/PM/Delivery/4 - Checklist.md",
        "01 - PM Documentation/Docs/Delivery-UAT.md",
        "02 - Delivery Status/status.json",
        "02 - Delivery Status/status.md",
        "README.md",
      ]),
    );
    expect(existsSync(join(drive, FOLDERS.proposals))).toBe(true);
    expect(tree(drive).filter((p) => p.includes("_Archive") || p.includes("ENV.md") || p.endsWith(".tmp"))).toEqual([]);
    const status = JSON.parse(readFileSync(join(drive, FOLDERS.status, "status.json"), "utf8"));
    expect(status.delivery.runs.map((r: Loose) => r.run_id)).toEqual(["r-open", "r-done"]);
    expect(status.pendingOwnerActions.length).toBeGreaterThan(0);

    const second = await publisher.publishNow({ full: false });
    expect(second).toMatchObject({ ok: true, wrote: [], pruned: [], statusWritten: false });
  });

  it("rewrites only the changed document and prunes one that left the selection", async () => {
    const { publisher } = build();
    await publisher.publishNow({ full: true });
    put(join(pm, "Delivery", "4 - Checklist.md"), "- [x] DLV-1 item");
    rmSync(join(pm, "Plans", "Delivery V2.md"));
    const next = await publisher.publishNow({ docs: true, status: false });
    expect(next.wrote).toEqual(["PM/Delivery/4 - Checklist.md"]);
    expect(next.pruned).toEqual(["PM/Plans/Delivery V2.md"]);
    expect(existsSync(join(drive, FOLDERS.docs, "PM", "Plans", "Delivery V2.md"))).toBe(false);
  });

  it("removes a published document that later gains a credential", async () => {
    const { publisher } = build();
    await publisher.publishNow({ full: true });
    put(join(docs, "Delivery-UAT.md"), "now " + "ghp_" + "a".repeat(36));
    const next = await publisher.publishNow({ docs: true, status: false });
    expect(next.pruned).toEqual(["Docs/Delivery-UAT.md"]);
    expect(next.skipped[0].reason).toBe("secret:shape:github-token");
    expect(existsSync(join(drive, FOLDERS.docs, "Docs", "Delivery-UAT.md"))).toBe(false);
  });

  it("never writes back to the repository; a Drive edit is kept aside and overwritten", async () => {
    const { publisher } = build();
    await publisher.publishNow({ full: true });
    const before = tree(base).filter((p) => !p.startsWith("drive/") && !p.startsWith(".pm/")).map((p) => [p, sha(readFileSync(join(base, p)))]);

    const published = join(drive, FOLDERS.docs, "PM", "_Decisions.md");
    writeFileSync(published, "edited in Drive", "utf8");
    writeFileSync(join(drive, FOLDERS.proposals, "Dot idea.md"), "proposal", "utf8");
    const next = await publisher.publishNow({ full: true });

    expect(next.driveEdits).toHaveLength(1);
    expect(next.driveEdits[0].path).toBe("PM/_Decisions.md");
    expect(readFileSync(published, "utf8")).toBe("# decisions");
    expect(readFileSync(join(drive, FOLDERS.proposals, ...next.driveEdits[0].keptAs.split("/")), "utf8")).toBe("edited in Drive");
    expect(readFileSync(join(drive, FOLDERS.proposals, "Dot idea.md"), "utf8")).toBe("proposal");
    const after = tree(base).filter((p) => !p.startsWith("drive/") && !p.startsWith(".pm/")).map((p) => [p, sha(readFileSync(join(base, p)))]);
    expect(after).toEqual(before);
  });

  it("recreates a published file deleted in Drive on a full pass", async () => {
    const { publisher } = build();
    await publisher.publishNow({ full: true });
    rmSync(join(drive, FOLDERS.docs, "PM", "_index.md"));
    const next = await publisher.publishNow({ full: true });
    expect(next.wrote).toEqual(["PM/_index.md"]);
  });

  it("rewrites status only when it changed (or on heartbeat)", async () => {
    const { publisher, setDelivery } = build();
    await publisher.publishNow({ full: true });
    expect((await publisher.publishNow({ docs: false })).statusWritten).toBe(false);
    setDelivery(readDeliveryFromStore(fakeStore({ listRuns: () => [] }).store));
    const changed = await publisher.publishNow({ docs: false });
    expect(changed.statusWritten).toBe(true);
    expect(JSON.parse(readFileSync(join(drive, FOLDERS.status, "status.json"), "utf8")).delivery.runs).toEqual([]);
  });

  it("keeps the last good delivery data, marked stale, when the store is unreadable", async () => {
    const { publisher, setDelivery } = build();
    await publisher.publishNow({ full: true });
    setDelivery({ available: false, reason: "wal-held", runs: [], requests: [] });
    await publisher.publishNow({ docs: false });
    const status = JSON.parse(readFileSync(join(drive, FOLDERS.status, "status.json"), "utf8"));
    expect(status.delivery).toMatchObject({ stale: true, staleReason: "wal-held" });
    expect(status.delivery.runs).toHaveLength(2);
  });
});

describe("Drive unavailability", () => {
  it("fails closed when the folder is missing, then recovers without losing state", async () => {
    rmSync(drive, { recursive: true });
    const { publisher } = build({ publisher: { retryMs: [3_600_000] } });
    const failed = await publisher.publishNow({ full: true });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("drive-unavailable");
    expect(existsSync(drive)).toBe(false); // never invents the root
    expect(publisher.state().lastError.message).toContain("drive-unavailable");

    mkdirSync(drive);
    const recovered = await publisher.publishNow({ full: true });
    expect(recovered.ok).toBe(true);
    expect(recovered.wrote).toHaveLength(7);
    publisher.stop();
  });

  it("bounds a hung Drive call and does not start overlapping passes", async () => {
    let release: () => void = () => {};
    const hang = new Promise<void>((resolve) => (release = resolve));
    const fsp = { ...nodeFsp, stat: async () => { await hang; return nodeFsp.stat(drive); } };
    const { publisher } = build({ publisher: { fsp, timeoutMs: 40, retryMs: [3_600_000] } });
    const stuck = publisher.publishNow({ full: true });
    expect(await publisher.publishNow({ full: true })).toEqual({ ok: false, busy: true });
    expect((await stuck).error).toContain("timed out");
    release();
    publisher.stop();
  });

  it("never throws into the caller when Drive writes fail", async () => {
    const fsp = { ...nodeFsp, writeFile: async () => { throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); } };
    const { publisher } = build({ publisher: { fsp, retryMs: [3_600_000] } });
    const result = await publisher.publishNow({ full: true });
    expect(result).toMatchObject({ ok: false, error: "EBUSY" });
    publisher.stop();
  });
});

describe("configuration and isolation", () => {
  it("resolves the destination from env, defaults on Windows only, and can be disabled", () => {
    expect(resolveDriveRoot({ PM_DRIVE_DIR: "X:\\d" }, "linux")).toBe("X:\\d");
    expect(resolveDriveRoot({}, "win32")).toBe("G:\\My Drive\\ERA PM Command Center");
    expect(resolveDriveRoot({}, "linux")).toBeNull();
    expect(resolveDriveRoot({ PM_DRIVE_PUBLISH: "0", PM_DRIVE_DIR: "X:\\d" }, "win32")).toBeNull();
  });

  it("imports nothing that can start, approve, apply or settle delivery work", () => {
    const source = readFileSync(join(__dirname, "..", "scripts", "pm", "drive-publish.mjs"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gmu)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["./drive-local-status.mjs", "./drive-session-review.mjs", "./relay-shared.mjs", "./relay.mjs", "node:crypto", "node:fs", "node:fs", "node:path"].sort());
    expect(source).not.toMatch(/\.(?:apply|approve|dispatch|deliver|reconcile|launch|settle|resume|cancel|put[A-Z]\w*|set[A-Z]\w*)\(/u);
  });

  it("only schedules publication from the PM server and allows managed shutdown to observe and stop it", () => {
    const server = readFileSync(join(__dirname, "..", "scripts", "pm-server.mjs"), "utf8");
    const uses = [...server.matchAll(/\bdrive\??\.(\w+)/gu)].map((m) => m[1]);
    expect(new Set(uses)).toEqual(new Set(["schedule", "isBusy", "stop"]));
    const cli = readFileSync(join(__dirname, "..", "scripts", "pm", "drive-publish-cli.mjs"), "utf8");
    expect(cli).toMatch(/openStore\(\{ path: STORE_PATH, readOnly: true \}\)/u);
  });
});

describe("owner testing (R78)", () => {
  const content = { summary: "Split", scenarios: [{ id: "M1", title: "Remove the tag", criteria: ["AC-1"], steps: [{ action: "Open Activity.", expected: "The list appears." }] }] };
  const subject = { run_id: "r-aaaaaaaaaaaa", work_id: "BUD-83", campaign: "Budget", title: "Remove a pending split" };
  const seed = () => {
    const ready: Loose = freezeHandover({ root: base, subject, binding: bindRun({ candidate_id: "cand-1" }), environment: { target: "local", build: "b1" }, content, ready: true, now: "2026-10-25T10:00:00.000Z" });
    freezeHandover({ root: base, subject: { delivery_ref: "docs/x.md#y", work_id: "SCH-20", campaign: "Schedule", title: "Chores" }, content, now: "2026-10-25T10:01:00.000Z" });
    recordResult({ root: base, handover_id: ready.handover.handover_id, revision: 1, scenario_id: "M1", result: "pass", command_id: "c-1", actor: "owner", now: "2026-10-25T10:05:00.000Z" });
    return ready.handover.handover_id as string;
  };
  const views = () => listUat({ root: base, now: "2026-10-25T11:00:00.000Z" }).handovers;
  const statusFile = () => JSON.parse(readFileSync(join(drive, FOLDERS.status, "status.json"), "utf8"));

  it("adds the recorded UAT state to status.json and one retained document per handover, without a local path", async () => {
    const id = seed();
    const { publisher } = build({ publisher: { readUat: views } });
    const first = await publisher.publishNow({ full: true });
    expect(first.wrote).toEqual(expect.arrayContaining([`UAT/${id}.md`]));
    const status = statusFile();
    expect(status.uat).toMatchObject({ candidate: "unchecked", counts: { total: 2, ready: 1, draft: 1, accepted: 0, openFeedback: 0 }, evidenceAt: "2026-10-25T10:05:00.000Z" });
    const ready = status.uat.handovers.find((h: Loose) => h.handover_id === id);
    expect(ready).toMatchObject({ work_id: "BUD-83", status: "ready", acceptance: "in-progress", required: 1, passed: 1, document: `UAT/${id}.md`, shipped: false });
    expect(JSON.stringify(status.uat)).not.toMatch(/[A-Z]:\|C:\//u);
    const doc = readFileSync(join(drive, FOLDERS.status, "UAT", `${id}.md`), "utf8");
    expect(doc).toContain("Open Activity.");
    expect(doc).toContain("Expected: The list appears.");
    expect(doc).toContain("Required · pass");
    expect(readFileSync(join(drive, FOLDERS.status, "status.md"), "utf8")).toContain("## Owner testing");
    expect(tree(drive).filter((p) => p.endsWith(".tmp"))).toEqual([]);
  });

  it("writes nothing more until a record changes, then rewrites only that document", async () => {
    const id = seed();
    const { publisher } = build({ publisher: { readUat: views } });
    await publisher.publishNow({ full: true });
    expect(await publisher.publishNow({ full: false })).toMatchObject({ wrote: [], statusWritten: false });
    submitFeedback({ root: base, handover_id: id, revision: 1, scenario_id: "M1", step: 1, classification: "bug", observation: "No list", command_id: "fb-1", actor: "owner", now: "2026-10-25T10:10:00.000Z" });
    const next = await publisher.publishNow({ full: false });
    expect(next.wrote).toEqual([`UAT/${id}.md`]);
    expect(next.statusWritten).toBe(true);
    expect(statusFile().uat.handovers.find((h: Loose) => h.handover_id === id)).toMatchObject({ acceptance: "needs-changes", feedback: [{ state: "submitted", import: "saved", work: null }] });
    expect(statusFile().uat.counts.openFeedback).toBe(1);
  });

  it("is read-only toward the records: a Drive edit never reaches them, and the edited document is overwritten", async () => {
    const id = seed();
    const before = readFileSync(join(base, ".delivery", "v2", "uat", "receipts.ndjson"), "utf8");
    const { publisher } = build({ publisher: { readUat: views } });
    await publisher.publishNow({ full: true });
    writeFileSync(join(drive, FOLDERS.status, "UAT", `${id}.md`), "# edited in Drive: SIGN OFF\n");
    await publisher.publishNow({ full: true });
    expect(readFileSync(join(drive, FOLDERS.status, "UAT", `${id}.md`), "utf8")).toContain("Open Activity.");
    expect(readFileSync(join(base, ".delivery", "v2", "uat", "receipts.ndjson"), "utf8")).toBe(before);
    expect(statusFile().uat.handovers.find((h: Loose) => h.handover_id === id).shipped).toBe(false);
  });

  it("keeps the last good section, marked stale, when the records cannot be read, and publishes none when there never were any", async () => {
    seed();
    let broken = false;
    const { publisher } = build({ publisher: { readUat: () => { if (broken) throw new Error("unreadable"); return views(); } } });
    await publisher.publishNow({ full: true });
    broken = true;
    await publisher.publishNow({ full: false, status: true });
    expect(statusFile().uat).toMatchObject({ stale: true, counts: { total: 2 } });
    const fresh = build({ publisher: { statePath: join(base, ".pm", "never-had-records.json") } });
    rmSync(join(drive, FOLDERS.status), { recursive: true, force: true });
    await fresh.publisher.publishNow({ full: true });
    expect(statusFile().uat).toBeNull();
  });

  it("keeps drafts out of the first part of the list and never lists more than the cap", () => {
    const many = Array.from({ length: 150 }, (_, index) => ({
      handover_id: `uat-${index}`, revision: 1, status: index === 0 ? "ready" : "draft", subject: { work_id: `X-${index}`, campaign: "Budget", title: "t", run_id: null },
      summary: "", acceptance: { state: "pending", shipped: false }, scenarios: [], feedback: [], signoff: null, created_at: `2026-10-25T10:${String(index % 60).padStart(2, "0")}:00.000Z`,
    }));
    const status = buildUatStatus(many);
    expect(status.counts).toMatchObject({ total: 150, ready: 1, draft: 149 });
    expect(status.handovers).toHaveLength(120);
    expect(status.handovers[0].status).toBe("ready");
  });
});

describe("ERA Notes vault mirror", () => {
  let vault: string;
  const vaultBuild = (publisher: Loose = {}) => build({ publisher: { vaultDir: vault, ...publisher } });
  beforeEach(() => {
    vault = join(base, "ERA Notes");
    put(join(vault, "00 - Home", "Home.md"), "# home");
    put(join(vault, "01 - Architecture", "Feature Map", "_index.md"), "# map");
    put(join(vault, "Model-Registry.md"), "# models");
    put(join(vault, "_Archive", "old.md"), "history");
    put(join(vault, ".obsidian", "workspace.json"), "{}");
  });

  it("selects every file in the vault with its folder tree, leaving dot-folders local at any depth", () => {
    const dests = selectVault({ vaultDir: vault }).map((d) => d.dest);
    expect(dests).toContain("00 - Home/Home.md");
    expect(dests).toContain("01 - Architecture/Feature Map/_index.md");
    expect(dests).toContain("10 - Project Management/_Archive/old.md");
    expect(dests).toContain("10 - Project Management/_dashboard.html");
    expect(dests).toContain("_Archive/old.md");
    expect(dests.filter((d) => d.split("/").some((part) => part.startsWith(".")))).toEqual([]);
    expect(dests).toEqual([...dests].sort());
  });

  it("mirrors the vault into its own folder beside the PM documents, which stay as they were", async () => {
    const { publisher } = vaultBuild();
    const first = await publisher.publishNow({ full: true });
    expect(first.ok).toBe(true);
    const files = tree(drive);
    expect(files).toEqual(expect.arrayContaining([
      "04 - ERA Notes/00 - Home/Home.md",
      "04 - ERA Notes/01 - Architecture/Feature Map/_index.md",
      "04 - ERA Notes/10 - Project Management/Delivery/scratch notes.md",
      "04 - ERA Notes/Model-Registry.md",
      "01 - PM Documentation/PM/_index.md",
    ]));
    expect(files.filter((p) => p.includes("/.obsidian/") || p.includes("/.pm/") || p.endsWith(".tmp"))).toEqual([]);
    expect(first.wrote).toContain("ERA Notes/00 - Home/Home.md");
    expect(first.wrote.filter((p: string) => p.startsWith("PM/") || p.startsWith("Docs/"))).toHaveLength(7);
    expect(readFileSync(join(drive, FOLDERS.vault, "01 - Architecture", "Feature Map", "_index.md"), "utf8")).toBe("# map");
    expect(readFileSync(join(drive, "README.md"), "utf8")).toContain("04 - ERA Notes");
    expect(JSON.parse(readFileSync(join(drive, FOLDERS.status, "status.json"), "utf8")).publish.vaultFiles).toBe(selectVault({ vaultDir: vault }).length);
    expect((await publisher.publishNow({})).wrote).toEqual([]);
  });

  it("restarts without reading the vault back from Drive, yet recreates a file deleted there", async () => {
    await vaultBuild().publisher.publishNow({ full: true });
    rmSync(join(drive, FOLDERS.vault, "00 - Home", "Home.md"));
    const reads: string[] = [];
    const fsp = { ...nodeFsp, readFile: async (path: Loose, ...rest: Loose[]) => (reads.push(String(path)), (nodeFsp.readFile as Loose)(path, ...rest)) };
    const next = await vaultBuild({ fsp }).publisher.publishNow({ full: true });
    expect(next.wrote).toEqual(["ERA Notes/00 - Home/Home.md"]);
    expect(reads.filter((p) => p.includes(FOLDERS.vault) && !p.endsWith("Home.md"))).toEqual([]);
  });

  it("prunes a deleted note and the folder it emptied", async () => {
    const { publisher } = vaultBuild();
    await publisher.publishNow({ full: true });
    rmSync(join(vault, "00 - Home"), { recursive: true });
    const next = await publisher.publishNow({ docs: true, status: false });
    expect(next.pruned).toEqual(["ERA Notes/00 - Home/Home.md"]);
    expect(existsSync(join(drive, FOLDERS.vault, "00 - Home"))).toBe(false);
    expect(existsSync(join(drive, FOLDERS.vault, "01 - Architecture", "Feature Map", "_index.md"))).toBe(true);
  });

  it("keeps a Drive-side edit of a note aside before overwriting it with the next local change", async () => {
    const { publisher } = vaultBuild();
    await publisher.publishNow({ full: true });
    const published = join(drive, FOLDERS.vault, "Model-Registry.md");
    writeFileSync(published, "edited in Drive", "utf8");
    put(join(vault, "Model-Registry.md"), "# models v2");
    const next = await publisher.publishNow({ docs: true, status: false });
    expect(next.driveEdits).toHaveLength(1);
    expect(next.driveEdits[0].path).toBe("ERA Notes/Model-Registry.md");
    expect(readFileSync(join(drive, FOLDERS.proposals, ...next.driveEdits[0].keptAs.split("/")), "utf8")).toBe("edited in Drive");
    expect(readFileSync(published, "utf8")).toBe("# models v2");
  });

  it("leaves out a note carrying a credential and reports it by vault path, never the value", async () => {
    const key = "ghp_" + "b".repeat(36);
    put(join(vault, "08 - Sessions", "setup.md"), "token " + key);
    const result = await vaultBuild().publisher.publishNow({ full: true });
    expect(result.skipped).toEqual([{ path: "ERA Notes/08 - Sessions/setup.md", reason: "secret:shape:github-token" }]);
    expect(existsSync(join(drive, FOLDERS.vault, "08 - Sessions", "setup.md"))).toBe(false);
    expect(readFileSync(join(drive, FOLDERS.status, "status.md"), "utf8")).not.toContain(key);
  });

  it("lets a long first copy finish while it keeps making progress", async () => {
    const fsp = { ...nodeFsp, writeFile: async (...args: Loose[]) => (await new Promise((r) => setTimeout(r, 10)), (nodeFsp.writeFile as Loose)(...args)) };
    const result = await vaultBuild({ fsp, timeoutMs: 40, retryMs: [3_600_000] }).publisher.publishNow({ full: true });
    expect(result.ok).toBe(true);
    expect(result.wrote.length).toBeGreaterThan(10);
  });

  it("is watched by the PM server, which ignores dot-folder churn", () => {
    const server = readFileSync(join(__dirname, "..", "scripts", "pm-server.mjs"), "utf8");
    expect(server).toContain('vaultDir: join(ROOT, "ERA Notes")');
    expect(server).toContain('watch(join(ROOT, "ERA Notes"), { recursive: true }');
    const cli = readFileSync(join(__dirname, "..", "scripts", "pm", "drive-publish-cli.mjs"), "utf8");
    expect(cli).toContain('vaultDir: join(ROOT, "ERA Notes")');
  });
});
