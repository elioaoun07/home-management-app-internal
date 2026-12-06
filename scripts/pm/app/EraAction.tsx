// DLV-188 / DLV-189. Send a run back from UAT, by pasting ERA Steward's block or
// with PM's own form: Edit criteria (back to Spec, then Dev), Steps miss a
// criterion (back to Dev), Start over (back to Ready). One sentence says where the
// run goes; Apply does it. The rules are the shared, tested contract in
// delivery-v2/era-action.mjs; each step is checked again by the route that runs it.
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, ClipboardPaste, Plus, Undo2, X } from "lucide-react";
import { isLoopbackOrigin } from "../../delivery-v2/local-auth-browser.mjs";
import { acceptanceOf, checkAction, parseEraAction, planEraAction } from "../../delivery-v2/era-action.mjs";
import { read, v2Post } from "./api";
import { ErrorNotice } from "./components";
import { client, pmKeys } from "./state";
import { transport } from "./transport";
import type { LocalRunView } from "./LocalDelivery";

type Step =
  | { type: "message"; text: string }
  | { type: "request-changes"; note: string; expected_head: string; criteria: boolean }
  | { type: "set-acceptance"; campaign: string; id: string; expected: string[]; lines: string[] }
  | { type: "inbox"; line: string }
  | { type: "discard" }
  | { type: "start" };
type Plan =
  | { ok: true; kind: string; stage: string; steps: Step[]; sentence: string; changes?: { added: string[]; removed: string[] } }
  | { ok: false; reason: string };
type Mode = "paste" | "criteria" | "steps" | "restart";
type Action = Parameters<typeof planEraAction>[0];

const MODES: { mode: Mode; label: string }[] = [
  { mode: "paste", label: "Paste from ERA" },
  { mode: "criteria", label: "Edit criteria" },
  { mode: "steps", label: "Steps miss a criterion" },
  { mode: "restart", label: "Start over" },
];

// Local commands run only from the laptop's own browser; a page without a transport (a static render) shows nothing.
const desktop = () => {
  try { return transport().capabilities.kind === "local" && isLoopbackOrigin(location.origin); }
  catch { return false; }
};
const startHref = (run: LocalRunView) =>
  `#/deliver/${encodeURIComponent(run.work.campaign ?? "")}/${encodeURIComponent(run.work.id)}?from=${encodeURIComponent(`/delivery/run/${run.run_id}`)}`;

async function perform(run: LocalRunView, step: Step) {
  if (step.type === "message") return v2Post("local", { action: "message", run_id: run.run_id, text: step.text });
  if (step.type === "request-changes")
    return v2Post("local", { action: "request-changes", run_id: run.run_id, expected_head: step.expected_head,
      ...(step.note ? { note: step.note } : {}), ...(step.criteria ? { criteria: "true" } : {}) }, 120_000);
  if (step.type === "set-acceptance")
    return transport().mutate("set-acceptance", { campaign: step.campaign, id: step.id, expected: step.expected, lines: step.lines });
  if (step.type === "inbox") return transport().mutate("append", { file: "0 - Inbox.md", afterHeading: "New", line: step.line });
  if (step.type === "discard") {
    const preview = await read<{ runs: { run_id: string; witness: string }[]; blocked?: { run_id: string; reason: string }[] }>(
      `/api/delivery/v2/local/storage?run_id=${encodeURIComponent(run.run_id)}`);
    const item = preview.runs.find((entry) => entry.run_id === run.run_id);
    if (!item) throw new Error(preview.blocked?.find((entry) => entry.run_id === run.run_id)?.reason || "This run cannot be discarded now");
    return v2Post("local", { action: "discard", run_id: run.run_id, witness: item.witness }, 15 * 60_000);
  }
  location.hash = startHref(run);
  return null;
}

export function EraAction({ run }: { run: LocalRunView }) {
  return desktop() ? <EraActionBox run={run} /> : null;
}

function EraActionBox({ run }: { run: LocalRunView }) {
  const criteriaNow = useMemo(() => acceptanceOf(run.work.brief), [run.work.brief]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState("");
  const [lines, setLines] = useState<string[]>(criteriaNow);
  const [done, setDone] = useState<string | null>(null);
  const plan = useMemo<Plan | null>(() => {
    if (!mode) return null;
    const base = { run: run.run_id, candidate: run.head ? run.head.slice(0, 8) : null, points: [] as string[], criteria: [] as string[] };
    let action: Action;
    if (mode === "paste") {
      if (!text.trim()) return null;
      const parsed = parseEraAction(text);
      if (!parsed.ok) return { ok: false, reason: parsed.error };
      action = parsed.action;
    } else if (mode === "steps") {
      if (!text.trim()) return null;
      action = { ...base, kind: "fix", points: [`The test steps don't cover: ${text.trim()} Add a test step and a test for it.`] };
    } else if (mode === "criteria") {
      action = { ...base, kind: "criteria", criteria: lines.map((line) => line.trim()).filter(Boolean), points: text.trim() ? [text.trim()] : [] };
    } else action = { ...base, kind: "restart", points: text.trim() ? [text.trim()] : [] };
    const problem = checkAction(action);
    return problem ? { ok: false, reason: problem } : (planEraAction(action, run) as Plan);
  }, [mode, text, lines, run]);
  const apply = useMutation({
    mutationFn: async (steps: Step[]) => {
      for (const step of steps) await perform(run, step);
    },
    onSuccess: () => {
      setDone(plan?.ok ? plan.sentence : "Done.");
      close();
    },
    onSettled: () => client.invalidateQueries({ queryKey: pmKeys.all }),
  });
  const open = (next: Mode) => {
    setMode(next);
    setText("");
    setLines(criteriaNow);
    setDone(null);
    apply.reset();
  };
  function close() {
    setMode(null);
    setText("");
  }
  if (!mode)
    return (
      <section className="era-action" aria-label="Send back">
        <div className="era-action-buttons">
          <button className="secondary" onClick={() => open("paste")}>
            <ClipboardPaste size={16} aria-hidden />
            Paste from ERA
          </button>
          <button className="secondary" onClick={() => open("criteria")}>
            <Undo2 size={16} aria-hidden />
            Criteria aren't right
          </button>
        </div>
        {done && <p className="era-action-done" role="status"><Check size={15} aria-hidden /> {done}</p>}
      </section>
    );
  return (
    <section className="era-action era-action-open" aria-label="Send back">
      <div className="era-action-modes" role="group" aria-label="Send back">
        {MODES.map((entry) => (
          <button key={entry.mode} className="secondary" aria-pressed={mode === entry.mode} onClick={() => open(entry.mode)}>
            {entry.label}
          </button>
        ))}
      </div>
      {mode === "paste" && (
        <textarea autoFocus rows={6} value={text} placeholder="ERA ACTION …" aria-label="ERA action block" onChange={(event) => setText(event.target.value)} />
      )}
      {mode === "criteria" && (
        <>
          <ol className="era-action-criteria">
            {lines.map((line, index) => (
              <li key={index}>
                <textarea rows={2} value={line} aria-label={`Criterion ${index + 1}`}
                  onChange={(event) => setLines(lines.map((value, i) => (i === index ? event.target.value : value)))} />
                <button className="secondary" aria-label={`Remove criterion ${index + 1}`} onClick={() => setLines(lines.filter((_, i) => i !== index))}>
                  <X size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ol>
          <button className="secondary" onClick={() => setLines([...lines, ""])}>
            <Plus size={15} aria-hidden />
            Add criterion
          </button>
          <textarea rows={2} value={text} placeholder="Why (optional)" aria-label="Why" onChange={(event) => setText(event.target.value)} />
        </>
      )}
      {mode === "steps" && (
        <textarea autoFocus rows={3} value={text} placeholder="Which criterion has no test step?" aria-label="Which criterion has no test step"
          onChange={(event) => setText(event.target.value)} />
      )}
      {mode === "restart" && (
        <textarea autoFocus rows={2} value={text} placeholder="Why (optional)" aria-label="Why" onChange={(event) => setText(event.target.value)} />
      )}
      {plan && (plan.ok ? (
        <>
          <p className="era-action-plan">{plan.sentence}</p>
          {plan.changes && (plan.changes.added.length > 0 || plan.changes.removed.length > 0) && (
            <ul className="era-action-changes">
              {plan.changes.removed.map((line) => <li key={"-" + line} data-change="removed">{line}</li>)}
              {plan.changes.added.map((line) => <li key={"+" + line} data-change="added">{line}</li>)}
            </ul>
          )}
        </>
      ) : <p className="era-action-refused" role="alert">{plan.reason}</p>)}
      <div className="era-action-buttons">
        <button className="primary" disabled={!plan?.ok || apply.isPending} onClick={() => plan?.ok && apply.mutate(plan.steps)}>
          {apply.isPending ? "Applying…" : "Apply"}
        </button>
        <button className="secondary" disabled={apply.isPending} onClick={close}>Cancel</button>
      </div>
      <ErrorNotice error={apply.error} />
    </section>
  );
}
