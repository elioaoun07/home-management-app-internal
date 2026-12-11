"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/shared/Sheet";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useUser } from "@/contexts/UserContext";
import { transferKeys, type Transfer } from "@/features/transfers/hooks";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { safeFetch } from "@/lib/safeFetch";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, Check } from "lucide-react";
import { useEffect, useState } from "react";

const ACK_KEY = "ack-incoming-transfers";
const RECENT_MS = 48 * 60 * 60 * 1000;
const POLL_MS = 60_000;

function readAcked(viewer: string): string[] {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(`${ACK_KEY}:${viewer}`) || "[]",
    );
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAcked(ids: string[], viewer: string) {
  try {
    localStorage.setItem(
      `${ACK_KEY}:${viewer}`,
      JSON.stringify(ids.slice(-200)),
    );
  } catch {
    /* quota / blocked storage — sheet just reappears next load */
  }
}

async function fetchRecentTransfers(): Promise<Transfer[]> {
  const start = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];
  const res = await fetch(`/api/transfers?start=${start}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Transfer[];
}

async function fetchServerAcks(): Promise<string[]> {
  const res = await fetch("/api/transfers/acknowledgements");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as string[];
}

/**
 * Global bottom sheet shown when the household partner sends a transfer.
 * Acknowledge (or any dismissal) is stored server-side so it syncs across
 * devices; localStorage is the instant/offline fallback.
 * Purely informational — balances were already updated server-side.
 */
export default function IncomingTransferSheet() {
  const tc = useThemeClasses();
  const viewer = useUser()?.id;
  const { data: household } = useHouseholdMembers();
  const [acked, setAcked] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setAcked(viewer ? readAcked(viewer) : []);
    setReady(true);
  }, [viewer]);

  const acks = useQuery({
    queryKey: [...transferKeys.all, "acknowledged", viewer] as const,
    enabled: !!viewer,
    queryFn: fetchServerAcks,
    staleTime: POLL_MS,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
  const serverAcked = acks.data ?? [];

  const { data } = useQuery({
    queryKey: [...transferKeys.all, "incoming", viewer] as const,
    enabled: !!viewer,
    queryFn: fetchRecentTransfers,
    staleTime: POLL_MS,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });

  const cutoff = Date.now() - RECENT_MS;
  const pending = (data ?? [])
    .filter(
      (t) =>
        t.is_recipient &&
        !t.is_owner &&
        t.transfer_type === "household" &&
        new Date(t.created_at).getTime() >= cutoff &&
        !acked.includes(t.id) &&
        !serverAcked.includes(t.id),
    )
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  const current = pending[0];

  const acknowledge = () => {
    if (!current || !viewer) return;
    const next = [...acked, current.id];
    setAcked(next);
    writeAcked(next, viewer);
    safeFetch("/api/transfers/acknowledgements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transfer_id: current.id }),
    })
      .then(() => acks.refetch())
      .catch(() => {
        /* kept in localStorage; this device still won't re-show it */
      });
  };

  if (!ready || acks.isPending || !current) return null;

  const net = current.amount - (current.returned_amount || 0);
  const currency = current.to_account_currency || "USD";
  const sender =
    household?.members.find((member) => member.id === current.user_id)
      ?.displayName || "Partner";
  const senderColor = tc.isPink ? "text-blue-400" : "text-pink-400";

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) acknowledge();
      }}
    >
      <SheetContent
        side="bottom"
        className={cn(
          "z-[10050] mx-auto gap-4 rounded-t-3xl pt-5 sm:max-w-md [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-xl",
          tc.bgPage,
          tc.border,
          tc.text,
        )}
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 pr-12 text-sm font-semibold",
            tc.text,
          )}
        >
          <ArrowDownLeft
            className={cn("size-5 shrink-0", tc.textHighlight)}
            aria-hidden
          />
          <span>
            From <span className={senderColor}>{sender}</span>
          </span>
        </div>
        <div className="min-w-0">
          <SheetTitle
            className={cn(
              "text-3xl font-semibold tabular-nums tracking-tight",
              tc.textHighlight,
            )}
          >
            {net.toFixed(2)} {currency}
          </SheetTitle>
          <SheetDescription
            className={cn("mt-1 break-words text-sm", tc.textMuted)}
          >
            {current.to_account_name}
            {current.description ? ` · ${current.description}` : ""}
          </SheetDescription>
        </div>
        <button
          type="button"
          onClick={acknowledge}
          className={cn(
            "flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors active:scale-[0.98] motion-reduce:transform-none",
            "wallet-primary",
          )}
        >
          <Check className="h-4 w-4" />
          Mark seen
        </button>
      </SheetContent>
    </Sheet>
  );
}
