"use client";

import { XIcon } from "@/components/icons/FuturisticIcons";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/shared/Sheet";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import { safeFetch } from "@/lib/safeFetch";
import { getCurrencySymbol } from "@/lib/currency";
import type { OfflineOperation } from "@/lib/offlineQueue";
import { type OverlappingCount } from "@/lib/walletCountChoice";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import WalletCountReceipt from "./WalletCountReceipt";

const pendingPurchase = z.object({
  actor_id: z.string().uuid(),
  id: z.string().uuid(),
  account_id: z.string().uuid(),
  category_id: z.string().uuid(),
  subcategory_id: z.string().uuid().nullish(),
  amount: z.union([z.number(), z.string().trim().min(1)]).pipe(
    z.coerce
      .number<string | number>()
      .finite()
      .refine((n) => n !== 0),
  ),
  date: z.string().date(),
  description: z.string().nullish(),
  trip_id: z.string().uuid().nullish(),
  lbp_change_received: z.number().finite().nullish(),
  is_private: z.boolean().optional(),
  split_requested: z.boolean().optional(),
  total_bill_amount: z.number().finite().nullish(),
});
type Review =
  | { code: "ready" }
  | {
      code: "recorded";
      currency?: string | null;
      deleted: boolean;
      description: string | null;
      date: string;
      amount: number;
    }
  | {
      code: "count_overlap";
      counts: (OverlappingCount & { at?: string })[];
      can_explain: boolean;
    };

export default function PendingPurchaseReview({
  op,
  viewer,
  currency,
  onClose,
  onResolve,
}: {
  op: OfflineOperation;
  viewer: string;
  currency?: string | null;
  onClose: () => void;
  onResolve: () => Promise<void>;
}) {
  const tc = useThemeClasses();
  const secondaryText = tc.isPink ? tc.text : tc.textMuted;
  const client = useQueryClient();
  const parsed = pendingPurchase.safeParse(op.body);
  const entry =
    parsed.success && parsed.data.actor_id === viewer ? parsed.data : null;
  const [resolveError, setResolveError] = useState("");
  const [choice, setChoice] = useState<string | null>(null);
  const reviewKey = qk.pendingPurchaseReview(viewer, op.id);
  const getReview = useQuery({
    queryKey: reviewKey,
    enabled: !!entry,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async (): Promise<Review> => {
      const r = await safeFetch("/api/transactions/review-pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(op.body),
        cache: "no-store",
      });
      if (!r.ok) throw Error("Review unavailable");
      const state = await r.json();
      if (!["ready", "count_overlap", "recorded"].includes(state.code))
        throw Error("Review unavailable");
      return state;
    },
  });
  async function resolve() {
    if (entry) invalidateAccountData(client, entry.account_id);
    void client.invalidateQueries({ queryKey: qk.transactionHistory() });
    void client.invalidateQueries({ queryKey: qk.todayTransactions() });
    try {
      await onResolve();
    } catch {
      setChoice(null);
      setResolveError("Receipt saved. Local request still pending.");
      void getReview.refetch();
    }
  }
  const post = useMutation({
    mutationFn: async (accepted: string[]) => {
      const r = await safeFetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...op.body,
          review_today: true,
          accepted_count_ids: accepted,
        }),
        timeoutMs: 30_000,
      });
      const data = await r.json();
      if (r.status === 409 && data.code === "count_overlap") {
        client.setQueryData(reviewKey, data);
        return;
      }
      if (!r.ok || data.id !== entry?.id)
        throw Error(data.error || "Save unconfirmed");
      await resolve();
    },
  });
  const state = getReview.data;
  if (choice && entry && state?.code === "count_overlap" && state.can_explain)
    return (
      <WalletCountReceipt
        open
        canExplain
        currency={currency}
        checkId={choice}
        accountId={entry.account_id}
        frozenOperationId={entry.id}
        prefill={{
          ...entry,
          is_private: entry.is_private ?? false,
          description: entry.description ?? undefined,
        }}
        onExplained={() => void resolve()}
        onOpenChange={(open) => {
          if (!open) {
            setChoice(null);
            void getReview.refetch();
          }
        }}
      />
    );
  const recorded = state?.code === "recorded" ? state : null;
  const action = cn(
    "inline-flex min-h-11 w-full items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold focus-visible:outline-2 disabled:opacity-50",
    tc.border,
    tc.textHighlight,
    tc.bgHover,
  );
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="bottom"
        className={cn(
          "gap-0 overflow-hidden rounded-t-3xl p-0 [&>button:last-child]:hidden",
          tc.bgPage,
          tc.textHighlight,
          tc.border,
        )}
      >
        <div className="mx-auto flex min-h-0 w-full max-w-lg flex-col overflow-hidden">
          <SheetHeader
            className={cn(
              "shrink-0 flex-row items-center justify-between gap-3 border-b px-4 py-2",
              tc.border,
            )}
          >
            <SheetTitle className={cn("text-lg", tc.textHighlight)}>
              Review purchase
            </SheetTitle>
            <SheetClose asChild>
              <button
                type="button"
                aria-label="Close review"
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-full",
                  tc.text,
                  tc.bgHover,
                )}
              >
                <XIcon className="size-5" />
              </button>
            </SheetClose>
          </SheetHeader>
          <div
            className={cn(
              "min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]",
              secondaryText,
            )}
          >
            {entry && (
              <div
                className={cn(
                  "min-w-0 rounded-2xl border px-4 py-3",
                  tc.surfaceBg,
                  tc.border,
                )}
              >
                <p
                  className={cn(
                    "break-words text-2xl font-semibold tabular-nums",
                    tc.textHighlight,
                  )}
                >
                  {getCurrencySymbol(recorded?.currency ?? currency)}
                  {Number(recorded?.amount ?? entry.amount).toFixed(2)}
                </p>
                <p
                  className={cn(
                    "mt-1 break-words text-sm font-medium",
                    tc.textHighlight,
                  )}
                >
                  {(recorded?.description ?? entry.description) || "Purchase"}
                </p>
                <p className="mt-1 text-sm">{recorded?.date ?? entry.date}</p>
              </div>
            )}
            {!entry && (
              <p className="text-sm">
                Original request unidentified. Check Wallet history.
              </p>
            )}
            {entry && getReview.isPending && (
              <p role="status" className="text-sm">
                Checking receipt
              </p>
            )}
            {getReview.isError && (
              <button
                type="button"
                className={action}
                onClick={() => void getReview.refetch()}
              >
                Retry review
              </button>
            )}
            {recorded && (
              <p
                role="status"
                className={cn("text-sm font-medium", tc.textHighlight)}
              >
                {recorded.deleted ? "Receipt reversed" : "Already recorded"}
              </p>
            )}
            {state?.code === "count_overlap" && (
              <div className="space-y-2">
                <p className={cn("text-sm font-medium", tc.textHighlight)}>
                  {state.can_explain
                    ? "Explain a cash count?"
                    : "Wallet owner's cash count"}
                </p>
                {state.counts.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    disabled={!state.can_explain || post.isPending}
                    className={cn(
                      action,
                      "justify-between gap-3",
                      tc.surfaceBg,
                    )}
                    onClick={() => setChoice(c.id)}
                  >
                    <span className="text-left">
                      {c.date}
                      {c.at && (
                        <small
                          className={cn(
                            "block text-xs font-normal",
                            secondaryText,
                          )}
                        >
                          {new Date(c.at).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </small>
                      )}
                    </span>
                    <span className="text-right tabular-nums">
                      {getCurrencySymbol(currency)}
                      {Math.abs(c.remaining).toFixed(2)} short
                    </span>
                  </button>
                ))}
              </div>
            )}
            {resolveError && (
              <p role="alert" className="text-sm">
                {resolveError}
              </p>
            )}
            {post.error && (
              <p role="alert" className="text-sm">
                {post.error.message}
              </p>
            )}
          </div>
          {state && (
            <footer
              className={cn(
                "shrink-0 border-t px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
                tc.bgPage,
                tc.border,
              )}
            >
              {state.code === "recorded" ? (
                <button
                  type="button"
                  className={action}
                  onClick={() => void resolve()}
                >
                  Dismiss local request
                </button>
              ) : (
                <button
                  type="button"
                  className="wallet-primary min-h-11 w-full rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-50"
                  disabled={post.isPending}
                  onClick={() =>
                    post.mutate(
                      state.code === "count_overlap"
                        ? state.counts.map((c) => c.id)
                        : [],
                    )
                  }
                >
                  {state.code === "count_overlap"
                    ? "Separate purchase"
                    : "Save purchase"}
                </button>
              )}
            </footer>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
