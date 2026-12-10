// src/features/balance/useWalletCheck.ts
"use client";

import { getCurrencySymbol } from "@/lib/currency";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { OfflineError, safeFetch } from "@/lib/safeFetch";
import { ToastIcons } from "@/lib/toastIcons";
import { formatDate } from "@/lib/utils/date";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { walletEventKeys } from "./walletEvents";

/** The figures the card showed when the owner counted (BUD-97). */
export interface WalletFigures {
  posted: number;
  expected: number;
}

export interface WalletCheckRequest {
  mode: "match" | "correct";
  counted?: number;
  note?: string;
  seen: WalletFigures;
}

export interface WalletCheckResult {
  check_id: string;
  mode: "match" | "correct";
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

const money = (amount: number, currency?: string | null) =>
  `${amount < 0 ? "−" : amount > 0 ? "+" : ""}${getCurrencySymbol(currency)}${Math.abs(amount).toFixed(2)}`;

/**
 * Save a counted balance for one account. Counted = expected records a check
 * (no money moves); anything else applies counted − expected once. Undo
 * applies the inverse delta and gives the checkpoint back.
 */
export function useWalletCheck(
  accountId: string | undefined,
  currency?: string | null,
) {
  const queryClient = useQueryClient();
  // Same intent re-sent after an unconfirmed attempt keeps its id: no double debit.
  const unconfirmed = useRef<{ key: string; id: string } | null>(null);

  const refresh = useCallback(() => {
    if (!accountId) return;
    invalidateAccountData(queryClient, accountId);
    void queryClient.invalidateQueries({ queryKey: walletEventKeys.account(accountId) });
  }, [accountId, queryClient]);

  const undoMutation = useMutation({
    mutationFn: (result: WalletCheckResult) =>
      sendWalletCheck(`/api/accounts/${accountId}/balance/check`, "DELETE", {
        check_id: result.check_id,
        previous_balance_set_at: result.previous_balance_set_at,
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
      const key = JSON.stringify([request.mode, request.counted ?? null, request.seen]);
      const last = unconfirmed.current;
      const checkId = last && last.key === key ? last.id : crypto.randomUUID();
      unconfirmed.current = { key, id: checkId };
      try {
        const result = await sendWalletCheck<WalletCheckResult>(
          `/api/accounts/${accountId}/balance/check`,
          "POST",
          {
            check_id: checkId,
            mode: request.mode,
            counted: request.counted,
            note: request.note || undefined,
            seen_posted: request.seen.posted,
            seen_expected: request.seen.expected,
            local_date: formatDate(new Date()),
          },
        );
        unconfirmed.current = null;
        return result;
      } catch (err) {
        if (!(err instanceof WalletCheckUnconfirmedError)) unconfirmed.current = null;
        throw err;
      }
    },
    onSuccess: (result) => {
      const label =
        Math.abs(result.delta) < 0.005 ? "Checked" : `Corrected ${money(result.delta, currency)}`;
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

  return { check: checkMutation, undo: undoMutation };
}
