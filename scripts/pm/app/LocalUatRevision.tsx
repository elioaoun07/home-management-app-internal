// DLV-184. Request changes from the Test steps page when the owner's test of a
// Local candidate failed. The run revises the same candidate in its worktree;
// the failed results and their notes travel with the request. Without a failed
// result the page shows its usual action (Sign off) instead. With no revision
// left, the one action is Mark failed: the run is discarded, its patch archived.
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RotateCcw, X } from "lucide-react";
import { isLoopbackOrigin } from "../../delivery-v2/local-auth-browser.mjs";
import { read, v2Post } from "./api";
import { ErrorNotice } from "./components";
import { client, pmKeys } from "./state";
import { transport } from "./transport";
import type { LocalRunView } from "./LocalDelivery";

// Same rule as LocalPreview: Local commands run only from the laptop's own browser.
const desktop = () => transport().capabilities.kind === "local" && isLoopbackOrigin(location.origin);

// The note survives a reload or a PM restart until the request is sent.
const noteKey = (runId: string) => `pm-local-revision-note:${runId}`;
const readNote = (runId: string) => {
  try {
    return localStorage.getItem(noteKey(runId)) ?? "";
  } catch {
    return "";
  }
};
const writeNote = (runId: string, value: string) => {
  try {
    if (value) localStorage.setItem(noteKey(runId), value);
    else localStorage.removeItem(noteKey(runId));
  } catch {
    /* storage unavailable: the form still works */
  }
};

export function LocalUatRevision({ runId, onRequested, children }: { runId: string; onRequested: () => void; children: ReactNode }) {
  const enabled = desktop();
  const [note, setNote] = useState(() => readNote(runId));
  const [confirmFail, setConfirmFail] = useState(false);
  useEffect(() => writeNote(runId, note), [runId, note]);
  const detail = useQuery({
    queryKey: pmKeys.localRun(runId),
    queryFn: ({ signal }) => read<LocalRunView>(`/api/delivery/v2/local/run?id=${encodeURIComponent(runId)}`, signal),
    enabled,
    refetchInterval: 10_000,
  });
  const run = detail.data;
  const command = useMutation({
    mutationFn: (head: string) =>
      v2Post("local", {
        action: "request-changes",
        run_id: runId,
        expected_head: head,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(run?.canReuseAttempt ? { reuse_attempt: "true" } : {}),
      }, 120_000),
    onSuccess: () => {
      setNote("");
      onRequested();
    },
    onSettled: () => client.invalidateQueries({ queryKey: pmKeys.all }),
  });
  const markFailed = useMutation({
    mutationFn: async () => {
      const preview = await read<{ runs: { run_id: string; witness: string }[]; blocked?: { run_id: string; reason: string }[] }>(
        `/api/delivery/v2/local/storage?run_id=${encodeURIComponent(runId)}`);
      const item = preview.runs.find((entry) => entry.run_id === runId);
      if (!item) throw new Error(preview.blocked?.find((entry) => entry.run_id === runId)?.reason || "This run cannot be discarded now");
      return v2Post("local", { action: "discard", run_id: runId, witness: item.witness }, 15 * 60_000);
    },
    onSuccess: () => {
      setNote("");
      onRequested();
    },
    onSettled: () => client.invalidateQueries({ queryKey: pmKeys.all }),
  });
  if (!enabled || !run || run.phase !== "uat-ready" || !run.uat_findings?.length) return <>{children}</>;
  const last = run.revisions?.at(-1);
  const retry = !!last && (last.state === "failed" || last.state === "cancelled") && last.from_head === run.head;
  const head = run.head;
  const left = Math.max(0, (run.revision_limit ?? 2) - (run.revisions_used ?? 0));
  if (!left && !run.canRequestChanges)
    return (
      <div className="uat-revise">
        <div className="uat-revise-row">
          {confirmFail ? (
            <>
              <button className="primary" disabled={markFailed.isPending} onClick={() => markFailed.mutate()}>Confirm</button>
              <button className="secondary" disabled={markFailed.isPending} onClick={() => setConfirmFail(false)}>Keep</button>
            </>
          ) : (
            <button className="primary" onClick={() => setConfirmFail(true)}>
              <X size={16} aria-hidden />
              Mark failed
            </button>
          )}
          <span className="uat-muted">0 left</span>
        </div>
        <ErrorNotice error={markFailed.error} />
      </div>
    );
  return (
    <div className="uat-revise">
      <textarea aria-label="Notes" placeholder="Notes" maxLength={4000} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      <div className="uat-revise-row">
        <button className="primary" disabled={command.isPending || !run.canRequestChanges || !head} onClick={() => head && command.mutate(head)}>
          <RotateCcw size={16} aria-hidden />
          {retry ? "Retry revision" : "Request changes"}
        </button>
        <span className="uat-muted">{left} left</span>
      </div>
      <ErrorNotice error={command.error} />
    </div>
  );
}
