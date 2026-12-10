// src/features/balance/walletEvents.ts
"use client";

import { formatDate } from "@/lib/utils/date";
import type { WalletEvent, WalletFilter } from "@/lib/walletEvents";
import { useInfiniteQuery } from "@tanstack/react-query";
import { balanceHistoryKeys } from "./hooks";

export type { WalletEvent, WalletFilter } from "@/lib/walletEvents";

export interface WalletEventsPage {
  account_id: string;
  currency: string;
  filter: WalletFilter;
  direction: "in" | "out" | null;
  start: string;
  end: string;
  events: WalletEvent[];
  next_end: string | null;
}

/**
 * Under ["balance-history", accountId] so every existing account invalidation
 * (transactions, transfers, checks) also marks Wallet History stale.
 */
export const walletEventKeys = {
  account: (accountId: string) =>
    [...balanceHistoryKeys.account(accountId), "events"] as const,
  list: (
    accountId: string,
    filter: WalletFilter,
    direction: "in" | "out" | null,
    from: string | null,
  ) =>
    [...walletEventKeys.account(accountId), filter, direction, from] as const,
};

async function fetchWalletEvents(
  accountId: string,
  filter: WalletFilter,
  direction: "in" | "out" | null,
  end: string,
): Promise<WalletEventsPage> {
  const params = new URLSearchParams({ filter, end });
  if (direction) params.set("direction", direction);
  const res = await fetch(
    `/api/accounts/${accountId}/balance/events?${params.toString()}`,
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json();
}

// ---- last-known first page, for opening History offline ----
const CACHE_PREFIX = "wallet-events-";
const CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

const cacheKey = (
  accountId: string,
  filter: WalletFilter,
  direction: "in" | "out" | null,
) => `${CACHE_PREFIX}${accountId}_${filter}_${direction ?? "any"}`;

function readCache(key: string): { page: WalletEventsPage; ts: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.ts > CACHE_MAX_AGE) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key: string, page: WalletEventsPage) {
  try {
    localStorage.setItem(key, JSON.stringify({ page, ts: Date.now() }));
  } catch {
    /* quota exceeded — ignore */
  }
}

export function clearWalletEventsCache(accountId: string) {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`${CACHE_PREFIX}${accountId}`))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

/**
 * Wallet History, newest window first. Each page is a date window; "Older"
 * jumps to the newest earlier date that has a matching event. `from` starts
 * the list at an older date (Transfers' date filter).
 */
export function useWalletEvents(
  accountId: string | undefined,
  filter: WalletFilter,
  direction: "in" | "out" | null = null,
  from: string | null = null,
) {
  // Only the default list (today, no date filter) is kept for offline opening.
  const key = accountId && !from ? cacheKey(accountId, filter, direction) : "";
  return useInfiniteQuery({
    queryKey: walletEventKeys.list(accountId || "", filter, direction, from),
    initialPageParam: from ?? formatDate(new Date()),
    queryFn: async ({ pageParam }) => {
      const page = await fetchWalletEvents(
        accountId!,
        filter,
        direction,
        pageParam,
      );
      if (key && pageParam === formatDate(new Date())) writeCache(key, page);
      return page;
    },
    getNextPageParam: (page) => page.next_end ?? undefined,
    enabled: !!accountId,
    initialData: () => {
      if (typeof window === "undefined" || !key) return undefined;
      const cached = readCache(key);
      if (!cached) return undefined;
      return { pages: [cached.page], pageParams: [cached.page.end] };
    },
    initialDataUpdatedAt: () => {
      if (typeof window === "undefined" || !key) return undefined;
      return readCache(key)?.ts;
    },
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 60,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
}
