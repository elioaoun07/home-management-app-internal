import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ban, Square, Trash2, X } from "lucide-react";
import type { LocalAct, LocalRunView } from "./LocalDelivery";
import type { LocalLivenessState } from "./localRunLiveness";
import { read } from "./api";
import { pmKeys } from "./state";

const WORKING = ["preparing", "building", "checking", "accepting"];
/** Phases the server lets the owner discard one by one (`local-storage.mjs#eligible`). */
const DISCARDABLE = ["uat-ready", "refresh-conflict", "refresh-failed", "failed", "cancelled", "stopped"];
/** A working phase with nothing visibly moving: waiting on the owner, silent, or lost. */
const BLOCKED: LocalLivenessState[] = ["stale", "signal-lost", "your-turn"];

export type ExitButton = "stop" | "cancel" | "discard";
export type ExitState = { button: ExitButton; send: "cancel" | "stop" | "discard" } | null;
type ExitRun = Pick<LocalRunView, "phase" | "canStop" | "cleaned_at" | "merge_pending" | "interrupted" | "parked">;

/** DLV-182: the one exit the run's state allows. Stop while a step runs, Cancel when it is
 * stuck or waiting, Discard once a candidate rests. Server verbs: `cancel` aborts or closes
 * a working run, `stop` closes a paused acceptance check, `discard` deletes the worktree. */
export function exitState(run: ExitRun, liveness: LocalLivenessState | null = null): ExitState {
  if (WORKING.includes(run.phase)) {
    const blocked = run.interrupted || !!run.parked || (liveness !== null && BLOCKED.includes(liveness));
    return { button: blocked ? "cancel" : "stop", send: "cancel" };
  }
  if (run.phase === "acceptance-paused" && run.canStop) return { button: "cancel", send: "stop" };
  if (DISCARDABLE.includes(run.phase) && !run.cleaned_at && !run.merge_pending) return { button: "discard", send: "discard" };
  return null;
}

const BUTTONS: { id: ExitButton; label: string; icon: ReactNode }[] = [
  { id: "stop", label: "Stop", icon: <Square size={14} /> },
  { id: "cancel", label: "Cancel", icon: <Ban size={15} /> },
  { id: "discard", label: "Discard", icon: <Trash2 size={15} /> },
];

type Preview = { runs: { run_id: string; witness: string }[]; blocked?: { run_id: string; reason: string }[] };

/** Stop, Cancel and Discard are always shown; only the one the state allows is enabled.
 * Each deletes the worktree and its branch (the diff stays archived); a revision instead
 * returns to the candidate it started from. */
export function LocalStopControl({ run, busy, act, liveness = null, readOnly = false, className = "" }: {
  run: LocalRunView; busy: boolean; act: LocalAct; liveness?: LocalLivenessState | null; readOnly?: boolean; className?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const exit = readOnly ? null : exitState(run, liveness);
  const working = WORKING.includes(run.phase);
  // "Stopping…" lasts until the step ends; after 30 s the state's own exit returns.
  useEffect(() => { setStopping(false); setConfirming(false); }, [run.run_id]);
  useEffect(() => {
    if (!stopping) return;
    if (!working) { setStopping(false); return; }
    const timer = setTimeout(() => setStopping(false), 30_000);
    return () => clearTimeout(timer);
  }, [stopping, working]);
  const discard = exit?.send === "discard";
  const preview = useQuery({
    queryKey: pmKeys.localStoragePreview(run.run_id),
    queryFn: ({ signal }) => read<Preview>(`/api/delivery/v2/local/storage?run_id=${encodeURIComponent(run.run_id)}`, signal),
    enabled: confirming && discard,
    staleTime: 0,
  });
  const witness = preview.data?.runs.find(entry => entry.run_id === run.run_id)?.witness;
  const blocked = preview.data && !witness
    ? preview.data.blocked?.find(entry => entry.run_id === run.run_id)?.reason || "Nothing to delete" : null;
  if (confirming && exit) {
    const verb = exit.button === "stop" ? "Stop" : "Cancel";
    const label = discard ? "Delete worktree" : run.revision ? `${verb} revision` : `${verb} + delete worktree`;
    const confirm = () => {
      setConfirming(false);
      if (discard) { if (witness) act("discard", { witness }); return; }
      if (exit.button === "stop") setStopping(true);
      act(exit.send, exit.send === "stop" && run.head ? { expected_head: run.head } : undefined);
    };
    return <span className={`local-stop-confirm ${className}`} role="group" aria-label={`Confirm ${exit.button}`}>
      {blocked ? <small role="status">{blocked}</small> :
        <button type="button" className="local-stop local-stop-danger" title={run.workspace} aria-label={label}
          disabled={busy || (discard && (!witness || preview.isFetching))} onClick={confirm} autoFocus>
          <Trash2 size={15} /><span>{label}</span>
        </button>}
      <button type="button" className="local-stop local-stop-keep" aria-label="Keep" title="Keep" onClick={() => setConfirming(false)}>
        <X size={15} />
      </button>
    </span>;
  }
  return <span className={`local-exit ${className}`} role="group" aria-label="Run exit">
    {BUTTONS.map(({ id, label, icon }) => {
      const pending = id === "stop" && stopping && working;
      const enabled = exit?.button === id && !busy && !stopping;
      return <button key={id} type="button" className="local-stop" data-exit={id} disabled={!enabled}
        aria-label={pending ? "Stopping" : label} title={enabled ? run.workspace : pending ? "Stopping" : label}
        onClick={() => setConfirming(true)}>
        {icon}<span>{pending ? "Stopping…" : label}</span>
      </button>;
    })}
  </span>;
}
