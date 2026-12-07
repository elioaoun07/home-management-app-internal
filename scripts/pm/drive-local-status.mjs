// The Local supervisor stores candidate evidence in the run manifest. Its job
// finishing, owner UAT, publication and eventual worktree disposal are distinct.
import { createHash } from "node:crypto";
import { REVISION_LIMIT } from "../delivery-v2/local-acceptance.mjs";
import { summarizeCheck } from "./check-summary.mjs";
import { findSecrets } from "./relay.mjs";

const localId = /^local-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;
const revision = value => /^(?:[\da-f]{40}|[\da-f]{64})$/u.test(value) ? value : null;
const checkNames = new Set(["typecheck", "lint", "test", "pm:lint"]);
const failureCodes = new Set(["install", "secrets", "native-error", "no-change", "commit-hook", "commit-timeout", "checks", "handover", "cancelled"]);
const ownerSteps = new Map([
  ["uat-ready", ["local-review", "Review candidate and UAT"]],
  // Since 2026-11-29 the AI check never holds a candidate back; a run pauses before Handover only when
  // its test steps are incomplete, or because it paused under the earlier rule.
  ["acceptance-paused", ["local-acceptance", "Start testing or Stop"]],
  ["refresh-conflict", ["local-refresh", "Inspect refresh conflict"]],
  ["refresh-failed", ["local-refresh", "Inspect failed refresh"]],
  ["merged", ["local-commit", "Review commit"]],
  ["committed", ["local-push", "Review push"]],
  ["push-pending", ["local-push", "Check push result"]],
  ["revert-push-pending", ["local-push", "Check revert push result"]],
]);

export function localHandoverRun(view) {
  if (view.subject.run_id) return view.subject.run_id;
  const ref = view.subject.delivery_ref;
  if (typeof ref !== "string" || !ref.startsWith("local:")) return null;
  const id = ref.slice(6);
  return localId.test(id) ? id : null;
}

export function matchesLocalHandover(run, view) {
  return view?.status === "ready" && view.handover_id === run.evidence.handover_id &&
    view.subject?.work_id === run.work_id && localHandoverRun(view) === run.run_id &&
    view.binding?.kind === "source" && !!revision(run.evidence.head) && view.binding.source_revision === run.evidence.head;
}

// Same rule as uat.mjs openReport: reports on an older handover revision are history.
const openReport = (thread, revision) => thread.state === "submitted" && (thread.classification === "bug" || thread.classification === "change")
  && (thread.handover_revision ?? revision) === revision;
const ownerText = (value, max) => {
  const text = String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, max);
  return findSecrets(text).length ? "[withheld by the credential scan]" : text;
};
/** DLV-184: each failed or blocked scenario with the step and note the owner recorded. */
export function uatFailures(view) {
  return view.scenarios.filter(scenario => scenario.result === "fail" || scenario.result === "blocked").map(scenario => {
    const step = Number.isInteger(scenario.receipt?.step) ? scenario.receipt.step : null;
    const shown = scenario.steps?.[(step ?? 1) - 1];
    return { scenario_id: scenario.id, title: ownerText(scenario.title, 200), required: !!scenario.required, result: scenario.result, step,
      action: ownerText(shown?.action, 300), expected: ownerText(shown?.expected, 300), note: ownerText(scenario.receipt?.note, 500),
      at: scenario.receipt?.received_at || null };
  });
}

export function bindLocalUat(delivery, views) {
  if (!delivery.available || delivery.stale || !views) return delivery;
  const byId = new Map(views.map(view => [view.handover_id, view]));
  const runs = delivery.runs.map(run => {
    if (run.lane !== "local") return run;
    const view = byId.get(run.evidence.handover_id);
    if (!matchesLocalHandover(run, view)) return run;
    const required = view.scenarios.filter(scenario => scenario.required);
    const failures = uatFailures(view);
    const uat = { revision: view.revision, state: view.acceptance.state, signed_off_at: view.signoff?.received_at || null,
      passed: required.filter(scenario => scenario.result === "pass").length, required: required.length, failures,
      open_reports: view.feedback.filter(thread => openReport(thread, view.revision)).length,
      // DLV-186: the frozen steps themselves, so a supervisor reviews them beside the candidate.
      environment: ownerText(view.environment?.target, 40) || null, setup: ownerText(view.setup, 800) || null, limits: ownerText(view.limits, 800) || null,
      scenarios: view.scenarios.slice(0, 12).map(scenario => ({ id: ownerText(scenario.id, 60), title: ownerText(scenario.title, 200), required: !!scenario.required,
        result: ownerText(scenario.result, 20), cleanup: ownerText(scenario.cleanup, 300) || null,
        steps: (scenario.steps || []).slice(0, 12).map(step => ({ action: ownerText(step.action, 300), expected: ownerText(step.expected, 300) })) })) };
    const evidence = { ...run.evidence, uat };
    if (run.phase === "uat-ready" && uat.state === "accepted") {
      // DLV-194: flagged files hold Merge until the owner marks them reviewed; ERA Steward reviews them first.
      const risk = run.evidence.risk;
      if (risk?.required && !risk.reviewed) {
        const count = risk.flagged?.length || 0;
        return { ...run, evidence,
          attention: { state: "waiting-owner", reason: `Signed off · ${count} flagged file${count === 1 ? "" : "s"} to review`,
            since: uat.signed_off_at || run.attention?.since || null, action: "Review flagged files" },
          ownerActions: [{ kind: "local-review", key: "local-risk:" + run.run_id, label: "Review flagged files" }] };
      }
      // DLV-195: lines both sides changed wait for one confirmed choice each.
      const pending = run.evidence.merge?.pending || 0;
      if (pending) {
        return { ...run, evidence,
          attention: { state: "waiting-owner", reason: `Merge · ${pending} conflict${pending === 1 ? "" : "s"} to choose`,
            since: uat.signed_off_at || run.attention?.since || null, action: "Choose merge conflicts" },
          ownerActions: [{ kind: "local-merge", key: "local-conflicts:" + run.run_id, label: "Choose merge conflicts" }] };
      }
      return { ...run, evidence, ownerActions: [{ kind: "local-merge", key: "local-merge:" + run.run_id, label: "Review merge" }] };
    }
    if (run.phase === "uat-ready" && uat.state === "needs-changes") {
      // DLV-184: a failed owner test is its own owner decision, so a supervisor alerts on it.
      const revisions = run.evidence.revisions, used = revisions?.used ?? run.evidence.acceptance?.revisions_used ?? 0;
      const action = used < (revisions?.limit ?? REVISION_LIMIT) ? "Request changes or Discard" : "Discard";
      const failed = failures.filter(entry => entry.required).length;
      const since = [...failures.map(entry => entry.at), ...view.feedback.filter(thread => openReport(thread, view.revision)).map(thread => thread.received_at)]
        .filter(value => typeof value === "string").sort().at(-1) || run.attention?.since || null;
      const reason = (failed ? `UAT failed · ${failed} of ${uat.required} required` : "UAT needs changes") +
        (uat.open_reports ? ` · ${uat.open_reports} open report${uat.open_reports === 1 ? "" : "s"}` : "");
      return { ...run, evidence, blockers: [...run.blockers, { kind: "uat", ref: "needs-changes" }],
        attention: { state: "waiting-owner", reason, since, action },
        ownerActions: [{ kind: "local-feedback", key: "local-feedback:" + run.run_id, label: action }] };
    }
    return { ...run, evidence };
  });
  return { ...delivery, runs };
}

// ---------------------------------------------------------------------------
// DLV-187: the owner brief. One deterministic answer to "what is happening, does it
// need me, and what exactly do I do", so ERA Steward relays it instead of inferring it.
// ---------------------------------------------------------------------------

const BRIEF_LABEL = { working: "Working", "waiting-owner": "Needs you", blocked: "Blocked, needs you", idle: "Idle", closed: "Closed" };
/** Each owner action label PM shows, in plain words: what it means and what to do. */
const NEXT_STEP = new Map([
  ["Review candidate and UAT", "Test the candidate: run each required test step on the laptop and record pass or fail in PM. Sign off when all pass."],
  ["Answer session question", "Answer the build's question in PM. The build waits until you do."],
  ["Request changes or Discard", "Your test failed. Request changes sends your notes to the builder as the fix list; Discard ends the run."],
  ["Discard", "Your test failed and no revision is left. Discard the run in PM; its patch is kept."],
  ["Start testing or Stop", "The run paused before your test under the earlier rule. Start testing hands this candidate to you; Stop ends the run."],
  ["Request changes or Stop", "The test steps could not be frozen. Request changes asks the builder to complete them; Stop ends the run."],
  ["Review flagged files", "You signed off. Merge waits for the flagged files: ask ERA Steward to review them, then press Mark reviewed and Merge in PM."],
  ["Choose merge conflicts", "You and the run changed the same lines. Ask ERA Steward which to keep, paste its picks at Merge in PM, confirm each with Yes, then Apply and Merge."],
  ["Review merge", "You signed off. PM combines the run with main and runs the checks; press Merge in PM and it lands when they pass."],
  ["Review commit", "The merge is in main's working tree. Review and commit it in PM."],
  ["Review push", "The commit is ready. Review the push in PM."],
  ["Check push result", "A push was sent. Check its result in PM."],
  ["Check revert push result", "A revert push was sent. Check its result in PM."],
  ["Inspect refresh conflict", "main moved and the candidate could not be rebased cleanly. Open the run in PM to resolve or discard."],
  ["Inspect failed refresh", "Refreshing the candidate onto main failed. Open the run in PM to read why."],
  ["Inspect interrupted session", "No supervisor drives this run, usually after a PM restart. Open it in PM to resume or stop."],
]);
const sha12 = text => createHash("sha256").update(text).digest("hex").slice(0, 12);

/** "Thu 3 Dec, 12:43" in the owner's time zone; null for a missing or bad time. */
export function localTime(iso, timeZone, { clock = false } = {}) {
  const date = new Date(String(iso ?? ""));
  if (!iso || Number.isNaN(date.getTime())) return null;
  const options = clock ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  try { return new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(date); }
  catch { return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(date) + " UTC"; }
}

/**
 * @param {any} run a Local status row after bindLocalUat
 * @param {{timeZone:string, pmUrl:string}} options
 */
export function ownerBrief(run, { timeZone, pmUrl }) {
  const attention = run.attention;
  if (!attention) return null;
  const evidence = run.evidence || {};
  const open = (evidence.questions || []).filter(entry => entry.state === "open");
  const needsYou = attention.state === "waiting-owner" || attention.state === "blocked" || open.length > 0;
  const action = attention.action || run.ownerActions?.[0]?.label || null;
  let next = null;
  if (open.length) next = `Answer the build's question in PM: ${open[0].questions.map(item => item.question).join(" / ")}`;
  else if (run.phase === "failed" || evidence.failure) next = `The run failed${evidence.failure ? ` at ${evidence.failure.step} (${evidence.failure.code})` : ""}. Open it in PM to read why; retrying or discarding is your call.`;
  else if (action) next = NEXT_STEP.get(action) || `Open the run in PM and do: ${action}.`;
  const pmNext = attention.state === "working" ? `PM is busy (${attention.reason}). Nothing is needed from you yet.`
    : attention.state === "closed" ? "Nothing: the run is closed." : needsYou ? "PM waits for you." : "Nothing is running.";
  // The timeline in clock times, with the day when it changes.
  let day = null;
  const timeline = [];
  for (const entry of evidence.timeline || []) {
    const when = localTime(entry.at, timeZone);
    if (!when) continue;
    const today = when.split(",")[0];
    const text = `${today !== day ? when : localTime(entry.at, timeZone, { clock: true })} ${entry.step}`;
    day = today;
    if (timeline.at(-1)?.endsWith(" " + entry.step)) continue;
    timeline.push(text);
  }
  return {
    // Changes exactly when the situation the owner should hear about changes.
    key: sha12([attention.state, attention.reason, action, evidence.head, evidence.uat?.state, ...open.map(entry => entry.id)].join("|")),
    headline: `${run.work_id} · ${BRIEF_LABEL[attention.state] || attention.state} · ${attention.reason}`,
    since: attention.since || null, since_local: localTime(attention.since, timeZone), time_zone: timeZone,
    needs_you: needsYou, action, next, pm_next: pmNext,
    link: `${pmUrl}/#/delivery/run/${encodeURIComponent(run.run_id)}`,
    last_activity_local: localTime(evidence.activity?.last_at, timeZone),
    timeline,
  };
}

/** DLV-195: the prepared merge and every conflict both sides changed, for ERA Steward's picks. */
function mergeEvidence(record, safe) {
  const integration = record.integration?.head && record.integration.head === record.head ? record.integration : null;
  if (!integration) return null;
  const choices = record.merge_choices || {};
  let pending = 0;
  const conflicts = (integration.conflicts || []).slice(0, 20).map(file => ({
    side: file.side === "yours" ? "yours" : "main", path: safe(file.path, 300), by: file.by === "owner" ? "owner" : "ai",
    left: line(file.labels?.left, 60), right: line(file.labels?.right, 60), note: file.note ? line(file.note, 80) : null,
    hunks: (file.hunks || []).slice(0, 30).map(hunk => {
      const pick = choices[`${file.side}:${file.path}#${hunk.n}`];
      const chosen = pick?.marked === file.marked ? line(pick.choice, 20) : null;
      if (!chosen && integration.state === "ready") pending++;
      return { n: hunk.n, line: hunk.line, left: safe.block(hunk.left, 2000), base: safe.block(hunk.base, 1000), right: safe.block(hunk.right, 2000),
        merged: hunk.merged === null || hunk.merged === undefined ? null : safe.block(hunk.merged, 2000), chosen };
    }),
  }));
  return { state: line(integration.state, 20), commit: revision(integration.commit), ai: (integration.ai || []).slice(0, 30).map(path => safe(path, 300)),
    carried: (integration.carried || []).slice(0, 30).map(path => safe(path, 300)), conflicts, pending };
}

const verdicts = new Set(["met", "missed", "unclear"]);
const revisionStates = new Set(["building", "sealed", "failed", "cancelled"]);
const line = (value, max = 300) => String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, max);
// A home directory names the person; the mirror shows "~" instead.
// Separators may arrive JSON-escaped ("C:\\Users\\name") inside recorded argv.
const HOME = /(?:[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]+[^\\/\s'"`]+/giu;
/** Repository-relative and credential-scanned; the mirror never carries the worktree path.
 * `safe.block` keeps line breaks for Markdown (the item brief, the agent's final summary). */
function textFor(record) {
  const prefixes = [record.workspace, record.workspace?.replace(/\//gu, "\\"), record.workspace?.replace(/\\/gu, "/"),
    record.workspace?.replace(/[\\/]/gu, "\\\\")].filter(value => typeof value === "string" && value.length > 3);
  const strip = value => {
    let text = String(value ?? "");
    for (const prefix of prefixes) text = text.split(prefix + "\\").join("").split(prefix + "/").join("").split(prefix).join("");
    return text.replace(HOME, "~");
  };
  const scanned = text => findSecrets(text).length ? "[withheld by the credential scan]" : text;
  const safe = (value, max = 300) => scanned(line(strip(value), max));
  safe.block = (value, max = 4000) => scanned(strip(value).replace(/\r\n?/gu, "\n").trim().slice(0, max));
  return safe;
}
const parseJson = text => { try { return JSON.parse(String(text)); } catch { return null; } };
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
/** Provider-reported counters; a cost nobody reported stays null, never $0. */
function usageOf(usage) {
  if (!usage || typeof usage !== "object") return null;
  return { input: num(usage.input), cached_input: num(usage.cachedInput), cache_creation: num(usage.cacheCreation), output: num(usage.output),
    cost_usd: usage.costUsd == null ? null : Math.round(Number(usage.costUsd) * 100) / 100 };
}
function addUsage(total, usage) {
  if (!usage) return total;
  if (!total) return { ...usage };
  const out = { ...total };
  for (const key of ["input", "cached_input", "cache_creation", "output"]) out[key] += usage[key];
  out.cost_usd = total.cost_usd == null || usage.cost_usd == null ? null : Math.round((total.cost_usd + usage.cost_usd) * 100) / 100;
  return out;
}

/** DLV-186: the builder's native session across its segments: timing, usage and its own final words. */
function sessionSummary(jobRows, safe) {
  const jobs = (jobRows || []).map(job => ({ job, observed: parseJson(job.observations_json) || {} }));
  if (!jobs.length) return null;
  let usage = null, native = 0;
  for (const { observed } of jobs) { usage = addUsage(usage, usageOf(observed.usage)); native += num(observed.nativeMessageCount); }
  const { job, observed } = jobs.at(-1);
  const failure = observed.failure ? safe(typeof observed.failure === "string" ? observed.failure : observed.failure.message || observed.failure.code || JSON.stringify(observed.failure), 400) : null;
  return { segments: jobs.length, status: line(job.status, 20), outcome: job.outcome ? line(job.outcome, 30) : null,
    started_at: jobs[0].job.dispatch_started_at || jobs[0].job.created_at || null, settled_at: job.settled_at || null,
    native_messages: native, usage, failure, final_text: observed.finalText ? safe.block(observed.finalText, 2000) : null };
}

/** Recorded host checks with what their output established, never the output itself. */
function checksOf(record, safe, detailed) {
  return (record.checks || []).map(check => {
    const summary = summarizeCheck(check);
    const out = { name: checkNames.has(check.name) ? check.name : "other",
      state: check.error ? "fail" : !Number.isInteger(check.exit) ? "unknown" : check.exit === 0 ? "pass" : "fail",
      exit: Number.isInteger(check.exit) ? check.exit : null,
      started_at: check.started_at || null, finished_at: check.finished_at || null, duration_s: summary.duration_s, reused: summary.reused };
    if (summary.scope) Object.assign(out, { scope: summary.scope, files: summary.files, tests: summary.tests, none_related: summary.none_related,
      failed: summary.failed.map(name => safe(name, 240)) });
    if (summary.lint) out.lint = summary.lint;
    if (summary.typescript_errors != null) Object.assign(out, { typescript_errors: summary.typescript_errors, first_errors: summary.first_errors.map(text => safe(text, 240)) });
    if (summary.gym) out.gym = { complete: summary.gym.complete, unrecorded: summary.gym.unrecorded ? safe(summary.gym.unrecorded, 80) : null,
      decision: summary.gym.decision ? safe(summary.gym.decision, 80) : null, miss_count: summary.gym.misses.length,
      misses: detailed ? summary.gym.misses.map(miss => ({ id: line(miss.id, 80), turn: safe(miss.turn, 160), outcome: line(miss.outcome, 30) })) : [] };
    return out;
  });
}

const optionLabel = option => typeof option === "string" ? option : option?.label;
/** The session's questions to the owner, their answers, and the owner's own messages. */
function conversationOf(live, safe) {
  const questions = (live?.questions || []).map(entry => ({ id: line(entry.id, 80), state: line(entry.state, 20),
    asked_at: entry.asked_at || null, answered_at: entry.answered_at || null, closed_at: entry.closed_at || null,
    questions: (entry.questions || []).slice(0, 4).map(item => ({ header: safe(item.header, 40), question: safe(item.question, 600),
      options: (item.options || []).slice(0, 4).map(option => safe(optionLabel(option), 200)), multi: item.multiSelect === true })),
    answers: entry.answers && typeof entry.answers === "object" ? Object.entries(entry.answers).slice(0, 4).map(([question, answer]) => ({ question: safe(question, 300), answer: safe(answer, 600) })) : null }));
  const messages = (live?.messages || []).map(entry => ({ at: entry.at || null, text: safe(entry.text, 600), delivered_at: entry.delivered_at || null }));
  return { questions, messages };
}
/** A revision that ended without a candidate is not counted against the limit. */
const spent = entry => !["failed", "cancelled"].includes(entry?.state);

/** The recorded Acceptance Check of the current candidate, bounded for the mirror. */
function acceptanceSummary(record, safe) {
  const acceptance = record.acceptance;
  if (!acceptance || !Array.isArray(acceptance.criteria)) return null;
  const criteria = acceptance.criteria.slice(0, 24).map(entry => ({ id: line(entry.id, 40), source: line(entry.source, 40),
    by: entry.by === "supervisor" ? "supervisor" : "reviewer", state: verdicts.has(entry.state) ? entry.state : "unclear",
    text: safe(entry.text), evidence: (entry.evidence || []).slice(0, 3).map(item => safe(item)) }));
  const count = state => criteria.filter(entry => entry.state === state).length;
  return { state: acceptance.state === "passed" ? "passed" : "paused", error: acceptance.error ? safe(acceptance.error) : null,
    head: revision(acceptance.head), checked_at: typeof acceptance.finished_at === "string" ? acceptance.finished_at : null,
    counts: { met: count("met"), missed: count("missed"), unclear: count("unclear") },
    revisions_used: Array.isArray(record.revisions) ? record.revisions.filter(spent).length : 0,
    // What stopped Handover, so a supervisor need not filter the full list.
    findings: criteria.filter(entry => entry.state !== "met").map(({ id, source, state, text, evidence }) => ({ id, source, state, text, evidence })),
    criteria };
}

/** The owner's revisions of this run: requests, notes, outcomes and why one failed.
 * Always present, so a supervisor sees "0 of 2 used" before the first one (DLV-190). */
function revisionSummary(record, safe) {
  const list = Array.isArray(record.revisions) ? record.revisions : [];
  return { limit: Number.isInteger(record.revision_limit) ? record.revision_limit : REVISION_LIMIT, used: list.filter(spent).length,
    active: Number.isInteger(record.revision) ? record.revision : null,
    history: list.slice(-6).map(entry => ({ n: entry.n, ordinal: entry.ordinal ?? entry.n, counted: spent(entry),
      state: revisionStates.has(entry.state) ? entry.state : "unknown",
      // DLV-188: what asked for it: the owner's test, the owner's review before testing, or the AI check.
      trigger: entry.criteria ? "owner-criteria" : entry.review ? "owner-review" : entry.kind === "uat" ? "owner-test" : "ai-check",
      requested_at: entry.requested_at || null, finished_at: entry.finished_at || null,
      from_head: revision(entry.from_head), to_head: revision(entry.to_head), note: entry.note ? safe(entry.note, 800) : null,
      findings: (entry.findings || []).slice(0, 20).map(finding => line(finding.id, 40)),
      reused_attempt_of: entry.after?.reused ? entry.after.n : null,
      failure: entry.failure && entry.state === "failed" ? { code: line(entry.failure.code, 40), step: line(entry.failure.step, 40),
        stage: entry.failure.stage ? line(entry.failure.stage, 40) : null, detail: safe(entry.failure.detail, 800) } : null })) };
}

const WORKING = new Map([["preparing", "Preparing the worktree"], ["building", "Building"], ["checking", "Running host checks"], ["accepting", "Checking acceptance"]]);
/** One answer to "is PM working, waiting for the owner, or stuck on this run, and since when". */
function attentionOf({ run, record, live, stage, closed, step, acceptance, revisions }) {
  const since = [record.acceptance?.finished_at, revisions?.history.at(-1)?.finished_at, live?.events?.at(-1)?.at, run.updated_at]
    .filter(value => typeof value === "string").sort().at(-1) || null;
  const action = step ? step[1] : null;
  if (closed) return { state: "closed", reason: "Closed · " + (run.closed_outcome || stage), since: run.updated_at, action: null };
  if (live?.ownerActionKind === "local-question" || record.parked) return { state: "waiting-owner", reason: "The session asked the owner a question", since, action };
  if (live?.ownerAction === "Interrupted")
    return { state: "blocked", reason: `Interrupted while ${WORKING.get(stage)?.toLowerCase() || stage}: no supervisor drives this run, usually after a PM restart. Open the run in PM.`, since, action };
  const current = revisions?.history.find(entry => entry.n === revisions.active);
  const revisionText = current ? ` · revision ${current.ordinal} of ${revisions?.limit}` : "";
  if (WORKING.has(stage)) return { state: "working", reason: WORKING.get(stage) + revisionText, since, action: null };
  if (stage === "acceptance-paused") {
    const last = revisions?.history.at(-1);
    const failed = last && !last.counted
      ? ` · revision ${last.ordinal} ${last.state}${last.failure ? ` at ${last.failure.step}${last.failure.stage ? ` (${last.failure.stage})` : ""}` : ""}, earlier candidate restored` : "";
    const incomplete = !!record.acceptance?.handover_error;
    return { state: "waiting-owner", since, action: incomplete ? "Request changes or Stop" : action,
      reason: `${incomplete ? "Test steps incomplete" : "Paused before Handover"} · AI check ${acceptance?.counts.missed ?? 0} missed · ${acceptance?.counts.unclear ?? 0} unclear${failed}` };
  }
  if (stage === "uat-ready") return { state: "waiting-owner", reason: "Ready for owner UAT", since, action };
  if (stage === "refresh-conflict" || stage === "refresh-failed") return { state: "blocked", reason: stage === "refresh-conflict" ? "Refresh conflict" : "Refresh failed", since, action };
  return step ? { state: "waiting-owner", reason: step[1], since, action } : { state: "idle", reason: stage, since, action: null };
}

export function localDriveStatus({ run, record, live, jobs, jobRows = [], reviewFolder }) {
  const id = run.run_id;
  const closed = run.lifecycle === "CLOSED";
  const stage = record.phase || "unknown";
  const safe = textFor(record);
  const candidateChecks = checksOf(record, safe, !closed);
  const blockers = [];
  let step = closed ? null : ownerSteps.get(stage);
  if (stage === "failed") {
    blockers.push({ kind: "failure", ref: failureCodes.has(record.failure?.code) ? record.failure.code : "local-session-failed" });
  } else if (!closed && (live?.ownerActionKind === "local-question" || record.parked)) {
    blockers.push({ kind: "question", ref: "awaiting-owner-answer" });
    step = ["local-question", "Answer session question"];
  } else if (!closed && live?.ownerAction === "Interrupted") {
    blockers.push({ kind: "interrupted", ref: "local-supervisor" });
    step = ["local-interrupted", "Inspect interrupted session"];
  } else if (stage === "refresh-conflict" || stage === "refresh-failed") {
    blockers.push({ kind: "refresh", ref: stage });
  } else if (stage === "acceptance-paused" && !closed) {
    const counts = record.acceptance?.counts || {};
    blockers.push({ kind: "acceptance", ref: `${counts.missed ?? 0} missed · ${counts.unclear ?? 0} unclear` });
  }
  for (const check of candidateChecks.filter(check => check.state !== "pass"))
    blockers.push({ kind: "check", ref: check.name + "-" + check.state });

  const acceptance = acceptanceSummary(record, safe), revisions = revisionSummary(record, safe);
  const lastRevision = revisions?.history.at(-1);
  if (!closed && stage === "acceptance-paused" && lastRevision && !lastRevision.counted)
    blockers.push({ kind: "revision-" + lastRevision.state, ref: `revision ${lastRevision.ordinal}` +
      (lastRevision.failure ? ` · ${lastRevision.failure.step}${lastRevision.failure.stage ? " · " + lastRevision.failure.stage : ""}` : "") });
  const head = revision(record.head);
  const retained = !closed && !record.cleaned_at && !record.pushed && localId.test(id);
  // DLV-186: everything else PM records about an open session, for a supervisor reading Drive.
  const settings = record.settings || {};
  const reviewer = record.acceptance?.reviewer;
  const session = closed ? null : sessionSummary(jobRows, safe);
  const conversation = closed ? { questions: [], messages: [] } : conversationOf(live, safe);
  const tools = Object.fromEntries(Object.entries(live?.activity?.tools || {}).slice(0, 40).map(([name, count]) => [safe(name, 40), num(count)]));
  const detail = closed ? {} : {
    work: { id: line(record.work?.id, 40), campaign: line(record.work?.campaign, 80), book: line(record.work?.book, 200),
      checklist_row: safe(record.work?.row, 600), brief: record.work?.brief ? safe.block(record.work.brief, 8000) : null },
    risk: record.risk ? { required: !!record.risk.required, reviewed: !!record.reviewed_risk && record.reviewed_head === record.head,
      flagged: (record.risk.flagged || []).slice(0, 30).map(entry => ({ path: safe(entry.path, 200), domains: (entry.domains || []).slice(0, 8).map(domain => line(domain, 40)) })) } : null,
    regression: (record.acceptance?.regression || []).slice(0, 8).map(entry => ({ test: safe(entry.test, 200), name: safe(entry.name, 240),
      state: verdicts.has(entry.state) ? entry.state : "unclear", expected_failure: entry.expected_failure ? safe(entry.expected_failure, 120) : null,
      base: { status: line(entry.base?.status, 20), message: safe(entry.base?.message, 300) }, head: { status: line(entry.head?.status, 20), message: safe(entry.head?.message, 300) } })),
    reviewer: reviewer ? { executor: line(reviewer.executor, 40), model: line(reviewer.model, 80), effort: reviewer.effort ?? null, usage: usageOf(reviewer.usage) } : null,
    session,
    cost_usd: session?.usage?.cost_usd != null && (!reviewer || usageOf(reviewer.usage)?.cost_usd != null)
      ? Math.round((session.usage.cost_usd + (usageOf(reviewer?.usage)?.cost_usd ?? 0)) * 100) / 100 : null,
    activity: live?.activity ? { tools, messages: num(live.activity.messages), subagent_messages: num(live.activity.subagent_messages), last_at: live.activity.last_at || null } : null,
    narration: (live?.narration || []).map(entry => ({ at: entry.at || null, text: safe(entry.text, 400) })),
    questions: conversation.questions, owner_messages: conversation.messages,
    candidates: (record.candidates || []).slice(-6).map(entry => ({ n: entry.n ?? null, head: revision(entry.head), sealed_at: entry.sealed_at || null,
      source: line(entry.source, 20), revision: entry.revision ?? null, outcome: entry.outcome ? line(entry.outcome, 30) : null })),
    parked: !!record.parked,
    merge: mergeEvidence(record, safe),
  };
  return {
    lane: "local", run_id: id, work_id: record.work?.id || run.work_id,
    title: record.work?.title || run.work_id, phase: closed ? "CLOSED/" + (run.closed_outcome || stage) : stage,
    progress: { jobs, plan: null, criteria: { total: 0, byState: {} }, application: null },
    blockers, ownerActions: step ? [{ kind: step[0], key: step[0] + ":" + id, label: step[1] }] : [],
    created_at: run.created_at, updated_at: run.updated_at,
    attention: attentionOf({ run, record, live, stage, closed, step, acceptance, revisions }),
    settings: { executor: line(settings.executor, 40) || null, model: line(settings.model, 80) || null, effort: settings.effort ?? null },
    branch: line(record.branch, 120) || null,
    evidence: {
      base: revision(record.base), head, checks: candidateChecks, ...detail,
      // Attempt n of the item's Local runs, and the owner's revisions within this one.
      attempt: Number.isInteger(live?.attempt?.n) ? { n: live.attempt.n, of: live.attempt.of } : null,
      acceptance, revisions,
      failure: stage === "failed" && record.failure ? { code: line(record.failure.code, 40), step: line(record.failure.step, 40),
        stage: record.failure.stage ? line(record.failure.stage, 40) : null, detail: safe(record.failure.detail, 800) } : null,
      // Supervisor events, newest last. Agent narration and the conversation are separate fields above.
      events: Array.isArray(live?.events) ? live.events.slice(-40).map(entry => ({ at: entry.at, text: safe(entry.text, 200) })) : [],
      // DLV-187: the same events as owner-facing milestones, from the whole run.
      timeline: Array.isArray(live?.milestones) ? live.milestones.slice(-30).map(entry => ({ at: entry.at, step: safe(entry.step, 120) })) : [],
      handover_id: /^uat-[\da-f]{12}$/u.test(record.handover_id) ? record.handover_id : null,
      review_document: retained ? reviewFolder + "/" + id + ".md" : null,
      // The manual CLI can read persisted phases but cannot witness the laptop runner.
      runner_active: typeof live?.active === "boolean" ? live.active : null,
      merged_at: record.applied?.at || null, commit: revision(record.committed?.sha),
      pushed_commit: revision(record.pushed?.sha), cleaned_at: record.cleaned_at || null,
      link: "#/delivery/run/" + encodeURIComponent(id),
    },
  };
}
