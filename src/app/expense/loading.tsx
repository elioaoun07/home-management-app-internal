import { Skeleton } from "@/components/ui/skeleton";

export default function ExpenseLoading() {
  return (
    <main
      role="status"
      aria-label="Loading expense entry"
      className="h-dvh overflow-hidden bg-bg-dark [&_[data-slot=skeleton]]:bg-[color-mix(in_srgb,var(--neo-cyan)_16%,var(--bg-medium))] motion-reduce:[&_[data-slot=skeleton]]:animate-none"
    >
      <div aria-hidden className="flex gap-2 bg-bg-medium px-3 pb-3 pt-16">
        <Skeleton className="h-7 w-20 rounded-full" />
        <Skeleton className="h-7 w-16 rounded-full" />
      </div>
      <div aria-hidden className="space-y-4 px-3 pt-3">
        <div className="rounded-2xl border border-[var(--neo-card-border)] bg-bg-medium">
          <div className="space-y-2 px-4 pb-3 pt-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-3 w-40 max-w-full" />
          </div>
          <div className="grid grid-cols-3 gap-2 rounded-b-2xl bg-bg-dark p-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        </div>
        <div className="space-y-3 rounded-2xl bg-bg-medium p-5">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-8 w-3/4" />
        </div>
      </div>
    </main>
  );
}
