"use client";

import { useUser } from "@/contexts/UserContext";
import { CACHE_TIMES, queryKeys } from "@/lib/queryConfig";
import { useQuery } from "@tanstack/react-query";
import type { WalletObservation } from "@/lib/walletObservation";

export interface WatchWallet {
  expected_cash: number;
  paid_draft_count: number;
  paid_draft_total: number;
  initialized: boolean;
  uses_observations?: boolean;
  active_observation?: WalletObservation | null;
  last_count?: WalletObservation | null;
  currency?: string;
}

export function useExpectedWalletCash(accountId?: string) {
  const viewer = useUser()?.id;
  return useQuery({
    queryKey: [...queryKeys.accountBalance(accountId ?? ""), "watch", viewer],
    enabled: !!accountId && !!viewer,
    staleTime: CACHE_TIMES.BALANCE,
    queryFn: async (): Promise<WatchWallet> => {
      const response = await fetch(`/api/accounts/${accountId}/balance`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Wallet unavailable");
      const wallet = await response.json();
      if (!Number.isFinite(wallet.expected_cash))
        throw new Error("Wallet unavailable");
      return wallet;
    },
  });
}
