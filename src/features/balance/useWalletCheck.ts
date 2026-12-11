// src/features/balance/useWalletCheck.ts
"use client";

import { getCurrencySymbol } from "@/lib/currency";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { OfflineError, safeFetch } from "@/lib/safeFetch";
import { ToastIcons } from "@/lib/toastIcons";
import { formatDate } from "@/lib/utils/date";
import { useUser } from "@/contexts/UserContext";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { walletEventKeys } from "./walletEvents";

/** The figures the card showed when the owner counted (BUD-97). */
export interface WalletFigures {
  posted: number;
  expected: number;
  revision?: string;
}

export interface WalletCheckRequest {
  mode: "observe" | "match" | "correct" | "count";
  observationId?: string;
  counted?: number;
  note?: string;
  seen: WalletFigures;
  observedAt?: string;
}

export interface WalletCheckResult {
  check_id: string;
  mode: "observe" | "match" | "correct" | "count";
  delta: number;
  posted_balance: number;
  counted: number;
  previous_balance_set_at: string | null;
  replay?: boolean;
}

/** The Wallet moved since the card was read: nothing was written. */
export class WalletChangedError extends Error {
  constructor(public readonly figures: WalletFigures) {
    super("Wallet changed");
    this.name = "WalletChangedError";
  }
}

export class WalletCheckRefusedError extends Error {}

/** No answer after the retries; the same check id is safe to send again. */
export class WalletCheckUnconfirmedError extends Error {}

const WRITE_TIMEOUT_MS = 15_000;
const RETRY_DELAYS_MS = [800, 2_500];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Send one idempotent check write. Timeouts, 5xx and unreadable answers are
 * retried with the identical body (the server replays by check id); 4xx is final.
 */
export async function sendWalletCheck<T>(
  url: string,
  method: "POST" | "DELETE",
  body: unknown,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await safeFetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        timeoutMs: WRITE_TIMEOUT_MS,
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json) return json as T;
      if (res.status === 409 && json?.code === "changed") {
        throw new WalletChangedError({
          posted: Number(json.posted_balance),
          expected: Number(json.expected_cash),
        });
      }
      if (!res.ok && res.status < 500) {
        throw new WalletCheckRefusedError(
          typeof json?.error === "string" ? json.error : "Not saved",
        );
      }
    } catch (err) {
      if (
        err instanceof WalletChangedError ||
        err instanceof WalletCheckRefusedError
      ) {
        throw err;
      }
      if (err instanceof OfflineError && /pre-flight/i.test(err.message)) {
        throw new WalletCheckUnconfirmedError("Offline — not sent");
      }
    }
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) throw new WalletCheckUnconfirmedError("Not confirmed");
    await wait(delay);
  }
}

/**
 * Persist the observed cash or acknowledge a gap. Retrying uses the original
 * operation ID, snapshot and physical-count time.
 */
export function useWalletCheck(
  accountId: string | undefined,
  currency?: string | null,
  viewerId?: string | null,
  canResume = true,
) {
  const user = useUser();
  const principal = viewerId ?? user?.id;
  const storageKey = principal && accountId ? `wallet-pending-check:${principal}:${accountId}` : null;
  const queryClient = useQueryClient();
  type Pending = { id: string; request: WalletCheckRequest; date: string };
  const unconfirmed = useRef<{ scope: string | null; value: Pending } | null>(null);
  const readPending = useCallback((): Pending | null => {
    if (unconfirmed.current?.scope === storageKey) return unconfirmed.current.value;
    if (!storageKey) return null;
    try {
      const pending = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Pending | null;
      return pending?.id && pending?.request?.seen && pending.date ? pending : null;
    } catch { return null; }
  }, [storageKey]);

  const refresh = useCallback(() => {
    if (!accountId) return;
    invalidateAccountData(queryClient, accountId);
    void queryClient.invalidateQueries({ queryKey: walletEventKeys.account(accountId) });
  }, [accountId, queryClient]);

  const undoMutation = useMutation({
    mutationFn: (result: WalletCheckResult) =>
      sendWalletCheck(`/api/accounts/${accountId}/balance/check`, "DELETE", {
        check_id: result.check_id,
      }),
    onSuccess: () =>
      toast.success("Check undone", { icon: ToastIcons.update, duration: 4000 }),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Not undone", {
        icon: ToastIcons.error,
      }),
    onSettled: refresh,
  });

  const checkMutation = useMutation<WalletCheckResult, Error, WalletCheckRequest>({
    mutationFn: async (request) => {
      if (!accountId) throw new Error("No account selected");
      const prior = readPending();
      const pending = prior ?? { id: crypto.randomUUID(), request, date: formatDate(new Date(request.observedAt ?? Date.now())) };
      if (prior && (prior.request.mode !== request.mode || prior.request.counted !== request.counted || prior.request.observationId !== request.observationId)) {
        throw new WalletCheckRefusedError("A previous cash check is pending");
      }
      const original = pending.request;
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify(pending));
      unconfirmed.current = { scope: storageKey, value: pending };
      const clear = () => {
        if (storageKey) localStorage.removeItem(storageKey);
        unconfirmed.current = null;
      };
      try {
        const result = await sendWalletCheck<WalletCheckResult>(
          `/api/accounts/${accountId}/balance/check`,
          "POST",
          {
            check_id: pending.id,
            mode: original.mode,
            observation_id: original.observationId,
            counted: original.counted,
            note: original.note || undefined,
            seen_posted: original.seen.posted,
            seen_expected: original.seen.expected,
            seen_revision: original.seen.revision,
            local_date: pending.date,
            observed_at: original.observedAt,
          },
        );
        clear();
        return result;
      } catch (err) {
        if (!(err instanceof WalletCheckUnconfirmedError)) clear();
        throw err;
      }
    },
    onSuccess: (result) => {
      const label = result.mode === "match" ? "Marked as matching" : "Count saved";
      toast.success(label, {
        icon: ToastIcons.update,
        duration: 4000,
        action: { label: "Undo", onClick: () => undoMutation.mutate(result) },
      });
    },
    onError: (error) => {
      if (error instanceof WalletChangedError) {
        // The card refetches; the owner sees the new figure before re-counting.
        toast.error(`Changed · now ${getCurrencySymbol(currency)}${error.figures.expected.toFixed(2)}`, {
          icon: ToastIcons.error,
        });
        return;
      }
      toast.error(error.message || "Not saved", { icon: ToastIcons.error });
    },
    onSettled: refresh,
  });

  const resumed = useRef<string | null>(null);
  const resume = checkMutation.mutate;
  useEffect(() => {
    if (!canResume || !storageKey || resumed.current === storageKey) return;
    resumed.current = storageKey;
    const pending = readPending();
    if (pending) resume(pending.request);
  }, [canResume, storageKey, readPending, resume]);
  return { check: checkMutation, undo: undoMutation };
}
