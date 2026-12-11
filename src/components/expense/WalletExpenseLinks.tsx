"use client";

import { useQuery } from "@tanstack/react-query";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { useUser } from "@/contexts/UserContext";
import { walletEventKeys } from "@/features/balance/walletEvents";
import type { Transfer } from "@/features/transfers/hooks";
import { getCurrencySymbol } from "@/lib/currency";

type LinkedCount = {
  id: string;
  account_id: string;
  currency: string;
  date: string;
  covered: number;
};
export type RelatedWalletReceipt =
  | { count: LinkedCount }
  | { transfer: Transfer };
type ReceiptLinks = {
  counts: LinkedCount[];
  handoffs: { id: string; date: string }[];
};

export function WalletExpenseLinks({
  id,
  accountId,
  onOpen,
}: {
  id: string;
  accountId: string;
  onOpen: (receipt: RelatedWalletReceipt) => void;
}) {
  const tc = useThemeClasses();
  const viewer = useUser()?.id;
  const [failed, setFailed] = useState(false);
  const { data, isError, refetch } = useQuery<ReceiptLinks>({
    queryKey: [
      ...walletEventKeys.account(accountId),
      "expense-receipts",
      viewer,
      id,
    ],
    enabled: !!viewer,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
    queryFn: async () => {
      const response = await fetch(`/api/transactions/${id}?receipts=wallet`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Receipts unavailable");
      return response.json();
    },
  });
  async function openHandoff(transferId: string) {
    setFailed(false);
    try {
      const result = await fetch(`/api/transfers/${transferId}`, {
        cache: "no-store",
      });
      if (!result.ok) throw new Error("Receipt unavailable");
      onOpen({ transfer: await result.json() });
    } catch {
      setFailed(true);
    }
  }
  const row = cn(
    "grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm focus-visible:outline-2",
    tc.surfaceBg,
    tc.border,
    tc.textHighlight,
    tc.bgHover,
  );
  if (isError)
    return (
      <button type="button" className={row} onClick={() => void refetch()}>
        Retry linked receipts
      </button>
    );
  return (
    <>
      {data?.counts.map((count) => (
        <button
          key={count.id}
          type="button"
          className={row}
          onClick={() => onOpen({ count })}
        >
          <span>Cash count · {count.date}</span>
          <span className="flex items-center gap-1 text-right tabular-nums">
            {getCurrencySymbol(count.currency)}
            {Number(count.covered).toFixed(2)} covered ›
          </span>
        </button>
      ))}
      {data?.handoffs.map((handoff) => (
        <button
          key={handoff.id}
          type="button"
          className={row}
          onClick={() => void openHandoff(handoff.id)}
        >
          <span>Cash handoff · {handoff.date}</span>
          <span aria-hidden>›</span>
        </button>
      ))}
      {failed && (
        <p role="status" className="text-sm">
          Handoff unavailable
        </p>
      )}
    </>
  );
}
