import { useId, useState, type ReactNode } from "react";
import type { UatHandover, UatResult, UatScenario } from "./types";
import { progress } from "./uatModel";

const groups = [
  { result: "fail", label: "Failed" },
  { result: "blocked", label: "Blocked" },
  { result: "pending", label: "Untested" },
  { result: "pass", label: "Passed" },
] as const;

function TestRow({ scenario }: { scenario: UatScenario }) {
  const { receipt, result, steps } = scenario;
  const recordedStep = receipt?.step && steps[receipt.step - 1] ? receipt.step : null;
  const title = <>
    <span className="owner-test-title">{scenario.title}</span>
    {!scenario.required && <small className="owner-test-optional">Optional</small>}
  </>;
  const note = receipt?.note && (
    <p className="owner-test-note">
      {recordedStep && <strong>Step {recordedStep} · </strong>}{receipt.note}
    </p>
  );
  const needsAttention = result === "fail" || result === "blocked";
  return (
    <li className="owner-test-row">
      {steps.length ? (
        <details className="owner-test-scenario">
          <summary className="owner-test-scenario-head">{title}</summary>
          <ol className="owner-test-procedure">
            {steps.map((step, index) => (
              <li key={index} data-recorded={index + 1 === recordedStep || undefined}>
                <strong>{step.action}</strong>
                {step.expected && <p>{step.expected}</p>}
              </li>
            ))}
          </ol>
          {!needsAttention && note}
        </details>
      ) : <div className="owner-test-scenario-head">{title}</div>}
      {(needsAttention || !steps.length) && note}
    </li>
  );
}

/** Owner results come from the latest scenario receipt on this handover revision. */
export function OwnerTestResults({ handover, action }: { handover: UatHandover; action?: ReactNode }) {
  const listId = useId();
  const [choice, setChoice] = useState<UatResult | null>(null);
  const available = groups.map(group => ({
    ...group, scenarios: handover.scenarios.filter(scenario => scenario.result === group.result),
  })).filter(group => group.scenarios.length > 0);
  const selected = available.find(group => group.result === choice) ?? available[0];
  // Once a result disappears, its later return should not steal the owner's selection.
  if (choice && selected?.result !== choice) setChoice(null);
  const { done, total } = progress(handover);
  return (
    <section className="owner-test-results" aria-label="Owner tests">
      <header className="owner-test-results-head">
        <div className="owner-test-summary">
          <h2>Owner tests</h2>
          {total > 0 && <p>{done} of {total} required {total === 1 ? "test" : "tests"} passed</p>}
          {handover.signoff && <small className="owner-test-signoff">Signed off · {handover.signoff.actor}</small>}
          {handover.stale || handover.acceptance?.state === "superseded" ? <small>Superseded</small> : null}
        </div>
        {action}
      </header>
      {selected ? (
        <>
          {available.length === 1 ? (
            <h3 className="owner-test-outcome" data-result={selected.result}>
              {selected.label} <span className="owner-test-count">{selected.scenarios.length}</span>
            </h3>
          ) : (
            <div className="owner-test-filters" role="group" aria-label="Test outcomes">
              {available.map(({ result, label, scenarios }) => (
                <button type="button" key={result} data-result={result} aria-pressed={selected.result === result}
                  aria-controls={listId} onClick={() => setChoice(result)}>
                  {label} <span className="owner-test-count">{scenarios.length}</span>
                </button>
              ))}
            </div>
          )}
          <ul id={listId} className="owner-test-list" aria-label={selected.label + " tests"} data-result={selected.result}>
            {selected.scenarios.map(scenario => <TestRow key={scenario.id} scenario={scenario} />)}
          </ul>
        </>
      ) : <p className="quiet">No scenarios recorded</p>}
    </section>
  );
}
