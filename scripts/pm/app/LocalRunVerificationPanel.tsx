import { ChevronRight, Shield } from "lucide-react";
import type { LocalRunView } from "./LocalDelivery";
import type { LocalScene } from "./localRunScene";
import { LOCAL_CHECKS, localCheckLabel } from "./localRunModel";
import { clock } from "./localRunLiveness";

export function LocalRunVerificationPanel({
  viewRun,
  snapshot,
  passed,
}: {
  viewRun: LocalRunView;
  snapshot: LocalScene;
  passed?: number;
}) {
  const usage = Object.entries(viewRun.usage ?? {}).filter(([, value]) => typeof value === "number");
  return (
    <section aria-label="Verification">
      {passed !== undefined && <p className="run-game-check-total">{passed} / {LOCAL_CHECKS.length} passed</p>}
      <div className="run-game-checks">
        {LOCAL_CHECKS.map((name, index) => {
          const check = viewRun.checks.find((entry) => entry.name === name);
          const started = check?.started_at ?? (index
            ? viewRun.checks.find((entry) => entry.name === LOCAL_CHECKS[index - 1])?.finished_at
            : snapshot.events.find((entry) => entry.summary === "Host checks started")?.at);
          const finished = check?.finished_at ?? snapshot.events.find(
            (entry) => entry.kind === "check" && entry.detail === name,
          )?.at;
          const duration = started && finished ? Date.parse(finished) - Date.parse(started) : null;
          const result = localCheckLabel(check);
          const row = <>
            <strong>{name}</strong>
            <span className="run-game-check-status">{result}</span>
            {duration !== null && Number.isFinite(duration) && duration >= 0 && (
              <time dateTime={`PT${duration / 1000}S`}>{clock(duration)}</time>
            )}
          </>;
          const output = [check?.stdout, check?.stderr, check?.error].filter(Boolean).join("\n");
          if (!output) return (
            <div className="run-game-check" data-result={result} key={name}>
              <div className="run-game-check-row">{row}</div>
            </div>
          );
          return (
            <details className="run-game-check" data-result={result} key={name}>
              <summary className="run-game-check-row">{row}<ChevronRight size={18} aria-hidden="true" /></summary>
              <pre>{output}</pre>
            </details>
          );
        })}
      </div>
      <div className="run-game-owner-test">
        <Shield size={16} aria-hidden="true" /><span>Owner test</span>
        <strong>{viewRun.handover ? viewRun.handover.acceptance.state : "Not ready"}</strong>
      </div>
      {usage.length > 0 && (
        <details className="run-game-disclosure">
          <summary>Usage</summary>
          <dl>
            {usage.map(([name, value]) => (
              <div className="resource-line" key={name}><dt>{name}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}
