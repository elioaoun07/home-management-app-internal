import { useState } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import type { LocalAct, LocalAcceptanceCriterion, LocalRunView } from "./LocalDelivery";
import "./local-acceptance.css";

const marks = { met: Check, missed: X, unclear: CircleHelp };

/** DLV-175: each criterion's verdict, evidence behind a disclosure. */
export function AcceptanceVerdict({ criteria }: { criteria: LocalAcceptanceCriterion[] }) {
  return (
    <ul className="local-acceptance-list">
      {criteria.map((criterion) => {
        const Mark = marks[criterion.state];
        return (
          <li key={criterion.id} data-state={criterion.state}>
            <Mark size={16} aria-hidden />
            <details>
              <summary>
                <strong>{criterion.source}</strong>
                <span>{criterion.text}</span>
                <small>{criterion.state}</small>
              </summary>
              <ul>
                {criterion.evidence.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** Failure lines name files inside the run worktree; show them repository-relative. */
function repoRelative(text: string | undefined, workspace: string | undefined) {
  if (!text) return "";
  if (!workspace) return text;
  return [workspace, workspace.replace(/\//gu, "\\"), workspace.replace(/\\/gu, "/")]
    .reduce((value, prefix) => value.split(prefix + "\\").join("").split(prefix + "/").join(""), text);
}

/** The Test station: the owner's test in one line, the AI check folded away, and an action only
 * when the run waits on the owner here (2026-11-29: the AI check never holds a candidate back). */
export function LocalAcceptance({ run, busy, act, readOnly = false }: {
  run: LocalRunView;
  busy: boolean;
  act: LocalAct;
  readOnly?: boolean;
}) {
  // A revision that ended without a candidate: its notes carry over and a retry starts from its kept changes.
  const unfinished = run.revisions?.at(-1);
  const lastFailed = unfinished && (unfinished.state === "failed" || unfinished.state === "cancelled") && unfinished.from_head === run.head ? unfinished : null;
  const [note, setNote] = useState(lastFailed?.note ?? "");
  const [confirmStop, setConfirmStop] = useState(false);
  const recheck = !readOnly && run.canRecheckAcceptance && !run.canHandOver && (
    <button className="secondary" disabled={busy} onClick={() => act("check-acceptance")}>Check again</button>
  );
  if (run.phase === "accepting")
    return (
      <section className="local-acceptance" aria-label="Acceptance check">
        <h3 role="status">AI check running</h3>
        {recheck}
      </section>
    );
  const acceptance = run.acceptance;
  if (!acceptance) return null;
  const paused = run.phase === "acceptance-paused";
  const { met, missed, unclear } = acceptance.counts;
  const head = run.head ?? undefined;
  const scenarios = run.phase === "uat-ready" ? run.handover?.scenarios ?? [] : [];
  const required = scenarios.filter((scenario) => scenario.required);
  const passed = required.filter((scenario) => scenario.result === "pass").length;
  const failed = scenarios.filter((scenario) => scenario.result === "fail" || scenario.result === "blocked").length;
  const failedDetail = lastFailed?.state === "failed" ? repoRelative(lastFailed.failure?.detail, run.workspace) : "";
  return (
    <section className="local-acceptance" aria-label="Acceptance check" data-state={acceptance.state}>
      {lastFailed && (
        <div className="local-acceptance-failed" role="status">
          <strong>
            Revision {lastFailed.ordinal ?? lastFailed.n} {lastFailed.state}
            {lastFailed.failure && lastFailed.state === "failed" && <> · {lastFailed.failure.step}{lastFailed.failure.stage ? ` · ${lastFailed.failure.stage}` : ""}</>}
          </strong>
          {failedDetail && <pre>{failedDetail}</pre>}
        </div>
      )}
      {scenarios.length > 0 && (
        <header>
          <h3>UAT</h3>
          <span>{run.handover?.signoff ? "Signed off" : `${passed} of ${required.length} passed${failed ? ` · ${failed} failed` : ""}`}</span>
        </header>
      )}
      {paused && acceptance.handover_error && <p className="merge-note">Test steps incomplete · {acceptance.handover_error}</p>}
      {acceptance.error && <p className="merge-note">{acceptance.error}</p>}
      <details className="local-acceptance-ai">
        <summary>AI check · {met} met{missed ? ` · ${missed} missed` : ""}{unclear ? ` · ${unclear} unclear` : ""}</summary>
        <AcceptanceVerdict criteria={acceptance.criteria} />
      </details>
      {paused && !readOnly && (
        <div className="local-acceptance-decision">
          {!run.canHandOver && run.canRequestChanges && (
            <textarea aria-label="Notes" placeholder="Notes" maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} />
          )}
          <div className="gate-actions">
            {run.canHandOver ? (
              <button className="primary" disabled={busy || !head} onClick={() => head && act("hand-over", { expected_head: head })}>Start testing</button>
            ) : run.canRequestChanges && (
              <button className="primary" disabled={busy || !head}
                onClick={() => head && act("request-changes", { expected_head: head, ...(note.trim() ? { note: note.trim() } : {}),
                  ...(run.canReuseAttempt ? { reuse_attempt: "true" } : {}) })}>
                {lastFailed ? "Retry revision" : "Request changes"}
              </button>
            )}
            {recheck}
            {confirmStop ? (
              <>
                <button className="secondary" disabled={busy || !run.canStop}
                  onClick={() => act("stop", head ? { expected_head: head } : undefined)}>Confirm stop</button>
                <button className="secondary" onClick={() => setConfirmStop(false)}>Keep</button>
              </>
            ) : (
              <button className="secondary" disabled={busy || !run.canStop} onClick={() => setConfirmStop(true)}>Stop run</button>
            )}
          </div>
        </div>
      )}
      {!!run.revisions?.length && (
        <details className="local-acceptance-history">
          <summary>Revisions · {run.revisions_used ?? 0} of {run.revision_limit ?? 2}</summary>
          <ol>
            {run.revisions.map((revision) => (
              <li key={revision.n}>
                {revision.ordinal ?? revision.n} · {revision.state} · <code>{revision.from_head.slice(0, 8)}</code>
                {revision.to_head && <> → <code>{revision.to_head.slice(0, 8)}</code></>}
                {revision.note && <p>{revision.note}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
