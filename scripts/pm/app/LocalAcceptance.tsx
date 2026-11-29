import { useId, useState } from "react";
import type { LocalAct, LocalAcceptance as AcceptanceRecord, LocalRevision, LocalRunView } from "./LocalDelivery";
import { deliveryAttemptDate } from "./model";
import "./local-acceptance.css";

const verdicts = [
  { state: "missed", label: "Missed" },
  { state: "unclear", label: "Unclear" },
  { state: "met", label: "Met" },
] as const;

function criterionTitle(text: string) {
  return text.length <= 96 ? text : text.slice(0, 95).replace(/\s+\S*$/u, "") + "…";
}

function AcceptanceVerdict({ acceptance }: { acceptance: AcceptanceRecord }) {
  const { criteria, head, finished_at } = acceptance;
  const [selected, setSelected] = useState<string | null>(null);
  const evidenceId = useId();
  if (!criteria.length) return <p className="quiet">No criteria recorded</p>;
  return (
    <div className="local-verdict-groups">
      {verdicts.map(({ state, label }) => {
        const entries = criteria.filter(entry => entry.state === state);
        if (!entries.length) return null;
        return (
          <section className="local-verdict-group" data-state={state} key={state} aria-label={label}>
            <h4>{label}</h4>
            <ul className="local-acceptance-list">
              {entries.map(criterion => {
                const open = selected === criterion.id;
                const title = criterionTitle(criterion.text);
                return (
                  <li key={criterion.id}>
                    <button type="button" className="local-verdict-toggle" aria-expanded={open}
                      aria-controls={open ? evidenceId : undefined} onClick={() => setSelected(open ? null : criterion.id)}>
                      {title}
                    </button>
                    {open && (
                      <div className="local-verdict-evidence" id={evidenceId}>
                        {title !== criterion.text && <p>{criterion.text}</p>}
                        <small>{criterion.source}{criterion.by === "supervisor" && " · Supervisor"}</small>
                        {criterion.evidence.length > 0 && (
                          <ul>{criterion.evidence.map((line, index) => <li key={index}>{line}</li>)}</ul>
                        )}
                        {(head || finished_at) && (
                          <small className="local-verdict-candidate">
                            {head && <>Candidate <code>{head.slice(0, 8)}</code></>}
                            {head && finished_at && " · "}
                            {finished_at && <time dateTime={finished_at}>{deliveryAttemptDate(finished_at)}</time>}
                          </small>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Failure lines name files inside the run worktree; show them repository-relative. */
function repoRelative(text: string | undefined, workspace: string | undefined) {
  if (!text) return "";
  if (!workspace) return text;
  return [workspace, workspace.replace(/\//gu, "\\"), workspace.replace(/\\/gu, "/")]
    .reduce((value, prefix) => value.split(prefix + "\\").join("").split(prefix + "/").join(""), text);
}

function RevisionHistory({ revisions, used, limit, workspace }: {
  revisions: LocalRevision[]; used?: number; limit: number; workspace: string;
}) {
  // Older recordings omit the budget counter. Building and sealed revisions consume a slot.
  const spent = used ?? revisions.filter(entry => entry.state === "building" || entry.state === "sealed").length;
  return (
    <details className="local-acceptance-history">
      <summary><strong>Revisions</strong><span>{spent} of {limit} used</span></summary>
      {!revisions.length && <p className="quiet">No revision details recorded</p>}
      <ol>
        {revisions.slice().reverse().map(revision => {
          const findings = revision.findings ?? [];
          const reason = revision.note || findings[0]?.text;
          const more = revision.note ? findings : findings.slice(1);
          return (
            <li key={revision.n} data-state={revision.state}>
              <div className="local-revision-title">
                <strong>Revision {revision.ordinal ?? revision.n}</strong>
                <span>{revision.state}</span>
              </div>
              <small>{revision.kind === "uat" ? "Owner test" : "Acceptance check"} · <code>{revision.from_head.slice(0, 8)}</code>
                {revision.to_head && <> → <code>{revision.to_head.slice(0, 8)}</code></>}
              </small>
              {reason && <p>{reason}</p>}
              {more.length > 0 && <ul>{more.map(finding => <li key={finding.id}>{finding.text}</li>)}</ul>}
              {revision.failure?.detail && (
                <details className="local-revision-failure">
                  <summary>Failure details</summary>
                  <pre>{repoRelative(revision.failure.detail, workspace)}</pre>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** The advisor's evidence and the actions admitted for a paused candidate. */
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
  const acceptance = run.acceptance;
  const checking = run.phase === "accepting";
  const showRevisions = !!run.revisions?.length || (run.revisions_used ?? 0) > 0;
  if (!acceptance && !checking && !showRevisions) return null;
  const paused = run.phase === "acceptance-paused";
  const head = run.head ?? undefined;
  return (
    <section className="local-acceptance" aria-label="Acceptance check" data-state={acceptance?.state}>
      {lastFailed && (
        <div className="local-acceptance-failed" role="status">
          <strong>
            Revision {lastFailed.ordinal ?? lastFailed.n} {lastFailed.state}
            {lastFailed.failure && lastFailed.state === "failed" && <> · {lastFailed.failure.step}{lastFailed.failure.stage ? ` · ${lastFailed.failure.stage}` : ""}</>}
          </strong>
        </div>
      )}
      {paused && acceptance?.handover_error && <p className="merge-note">Test steps incomplete · {acceptance.handover_error}</p>}
      {paused && acceptance && !readOnly && (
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
      {checking && <><p role="status">{run.interrupted || run.canRecheckAcceptance ? "AI check interrupted" : "AI check running"}</p>{recheck}</>}
      {!checking && acceptance?.error && <p className="merge-note">{acceptance.error}</p>}
      {!checking && acceptance && (
        <details className="local-acceptance-ai" open={!run.handover}>
          <summary>
            <strong>AI check</strong>
            <span>{verdicts.filter(({ state }) => acceptance.counts[state] > 0)
              .map(({ state }) => `${acceptance.counts[state]} ${state}`).join(" · ") || "No verdict"}</span>
          </summary>
          <AcceptanceVerdict key={acceptance.head ?? head ?? run.run_id} acceptance={acceptance} />
        </details>
      )}
      {showRevisions && (
        <RevisionHistory revisions={run.revisions ?? []} used={run.revisions_used}
          limit={run.revision_limit ?? 2} workspace={run.workspace} />
      )}
    </section>
  );
}
