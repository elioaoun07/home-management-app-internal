// DLV-184. Request changes from the Test steps page when the owner's test of a
// Local candidate failed. The run revises the same candidate in its worktree;
// the failed results and their notes travel with the request.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { isLoopbackOrigin } from "../../delivery-v2/local-auth-browser.mjs";
import { read, v2Post } from "./api";
import { ErrorNotice } from "./components";
import { client, pmKeys } from "./state";
import { transport } from "./transport";
import type { LocalRunView } from "./LocalDelivery";

// Same rule as LocalPreview: Local commands run only from the laptop's own browser.
const desktop = () => transport().capabilities.kind === "local" && isLoopbackOrigin(location.origin);

export function LocalUatRevision({ runId, onRequested }: { runId: string; onRequested: () => void }) {
  const enabled = desktop();
  const [note, setNote] = useState("");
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
  if (!enabled || !run || run.phase !== "uat-ready" || !run.uat_findings?.length) return null;
  const last = run.revisions?.at(-1);
  const retry = !!last && (last.state === "failed" || last.state === "cancelled") && last.from_head === run.head;
  const head = run.head;
  return (
    <div className="uat-revise">
      <textarea aria-label="Notes" placeholder="Notes" maxLength={4000} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      <div className="uat-revise-row">
        <button className="primary" disabled={command.isPending || !run.canRequestChanges || !head} onClick={() => head && command.mutate(head)}>
          <RotateCcw size={16} aria-hidden />
          {retry ? "Retry revision" : "Request changes"}
        </button>
        <span className="uat-muted">{run.revisions_used ?? 0} of {run.revision_limit ?? 2}</span>
      </div>
      <ErrorNotice error={command.error} />
    </div>
  );
}
