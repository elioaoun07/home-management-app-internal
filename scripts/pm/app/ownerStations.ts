import { localRunStages, mergeBlocked, type WorkflowRun } from "./localRunModel";

export const OWNER_STATIONS = [
  { id: "test", label: "Test" },
  { id: "review", label: "Review" },
  { id: "merge", label: "Merge" },
  { id: "commit", label: "Commit" },
  { id: "push", label: "Push" },
  { id: "cleanup", label: "Clean up" },
] as const;

export type OwnerStation = (typeof OWNER_STATIONS)[number]["id"];
export type OwnerStationState =
  | "done"
  | "current"
  | "pending"
  | "stopped"
  | "optional";

export function needsManualCommit(run: WorkflowRun) {
  return (
    run.publication?.action === "commit" &&
    run.publication.reason ===
      "This older merge has no verified file list. Review and commit it manually."
  );
}

export function ownerStationState(
  run: WorkflowRun,
  id: OwnerStation,
): OwnerStationState {
  if (id === "cleanup") {
    if (run.cleaned_at) return "done";
    if (["failed", "cancelled", "stopped", "reverted"].includes(run.phase))
      return "current";
  }
  // DLV-175: the owner decides on a missed Acceptance Check at the Test station.
  if (id === "test" && run.phase === "acceptance-paused") return "current";
  if (id === "review" && !run.head && !run.risk) return "pending";
  if (id === "review" && !run.risk?.required)
    return run.head && run.reviewed_head === run.head ? "done" : "optional";
  const label = OWNER_STATIONS.find((station) => station.id === id)!.label;
  const stage = localRunStages(run).find((step) => step.label === label);
  if (stage?.state === "current") {
    if (
      run.cleaned_at ||
      (run.publication?.action === id && run.publication.reason)
    )
      return "stopped";
    // DLV-195: conflicts waiting for the owner's choice are the step itself, not a stop.
    if (id === "merge" && run.phase === "uat-ready" && run.mergeState !== "preparing" && !run.conflictsPending && (!run.canMerge || mergeBlocked(run)))
      return "stopped";
  }
  return stage?.state ?? "pending";
}

export function ownerStationSignals(run: WorkflowRun): Record<OwnerStation, OwnerStationState> {
  return Object.fromEntries(OWNER_STATIONS.map(({ id }) => [id, ownerStationState(run, id)])) as Record<OwnerStation, OwnerStationState>;
}

/** The board only marks a station when there is an owner step to take or resolve. */
export function activeOwnerStation(run: WorkflowRun): OwnerStation | null {
  if (run.cleaned_at || run.phase === "cleaned" || run.phase === "discarded") return null;
  // A revision or refresh can retain evidence from the previous owner handoff.
  if (["preparing", "building", "checking", "accepting", "refreshing"].includes(run.phase)) return null;
  if (
    run.merge_pending ||
    ["merging", "refresh-conflict", "refresh-failed"].includes(run.phase) ||
    mergeBlocked(run)
  )
    return "merge";
  if (run.phase === "push-pending" || run.phase === "revert-push-pending")
    return "push";
  if (run.publication) return run.publication.action;
  if (["failed", "cancelled", "stopped", "reverted"].includes(run.phase))
    return "cleanup";
  return (
    OWNER_STATIONS.find(({ id }) =>
      ["current", "stopped"].includes(ownerStationState(run, id)),
    )?.id ??
    // An observed handoff starts Test even when replay has no frozen handover detail.
    (run.phase === "uat-ready" ? "test" : null)
  );
}

export function currentOwnerStation(run: WorkflowRun): OwnerStation {
  return activeOwnerStation(run) ??
    (run.cleaned_at || run.phase === "discarded" || run.phase === "cleaned" ? "cleanup" : "test");
}
