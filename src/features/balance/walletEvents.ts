// src/features/balance/walletEvents.ts
"use client";

import { useUser } from "@/contexts/UserContext";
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
  receipt: (accountId: string, checkId: string, viewer: string | null, canExplain: boolean) =>
    [...walletEventKeys.account(accountId), "cash-observation-v1", checkId, viewer, canExplain] as const,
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
  since?: string | null,
): Promise<WalletEventsPage> {
  const params = new URLSearchParams(/^\d+$/.test(end) ? { filter, before:end } : { filter, end });
  if (since) params.set("since", since);
  if (direction) params.set("direction", direction);
  const res = await fetch(
    `/api/accounts/${accountId}/balance/events?${params.toString()}`,
  );
  if (!res.ok) {
    const text = await res.text();
    throw Object.assign(new Error(text || `HTTP ${res.status}`), {status:res.status});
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
  since: string | null = null,
) {
  // Only the default list (today, no date filter) is kept for offline opening.
  const viewer = useUser()?.id;
  const key = viewer && accountId && !from ? cacheKey(accountId, filter, direction) + "_viewer_" + viewer + "_" + (since ?? "all") : "";
  const query = useInfiniteQuery({
    queryKey: [...walletEventKeys.list(accountId || "", filter, direction, from), viewer, since],
    initialPageParam: from ?? formatDate(new Date()),
    queryFn: async ({ pageParam }) => {
      const page = await fetchWalletEvents(
        accountId!,
        filter,
        direction,
        pageParam,
        since,
      ).catch(error => {
        if ([401,403,404].includes(error.status)) clearWalletEventsCache(accountId!);
        throw error;
      });
      if (key && pageParam === formatDate(new Date())) writeCache(key, page);
      return page;
    },
    getNextPageParam: (page) => page.next_end ?? undefined,
    enabled: !!accountId && !!viewer,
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
    retry: (attempt,error) => ![401,403,404].includes((error as Error & {status?:number}).status ?? 0) && attempt < 2,
  });
  const denied = [401,403,404].includes((query.error as Error & {status?:number} | null)?.status ?? 0);
  return { ...query, data: denied ? undefined : query.data };
}
