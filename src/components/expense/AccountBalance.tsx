"use client";

import {
  ArrowRightIcon,
  CalendarIcon,
  Edit2Icon,
  FileTextIcon,
  RefreshIcon,
  SaveIcon,
  XIcon,
} from "@/components/icons/FuturisticIcons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSyncSafe } from "@/contexts/SyncContext";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { isReallyOnline } from "@/lib/connectivityManager";
import {
  CACHE_TIMES,
  getCachedBalance,
  setCachedBalance,
} from "@/lib/queryConfig";
import { useOfflinePendingStore } from "@/lib/stores/offlinePendingStore";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { differenceInDays, formatDistanceToNow, parseISO } from "date-fns";
import { useWalletCheck } from "@/features/balance/useWalletCheck";
import { sameMoney } from "@/lib/walletCash";
import { Check, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import BalanceHistoryDrawer from "./BalanceHistoryDrawer";
import DebtsDrawer from "./DebtsDrawer";
import DraftsDrawer from "./DraftsDrawer";
import FuturePaymentsDrawer from "./FuturePaymentsDrawer";
import OfflinePendingDrawer from "./OfflinePendingDrawer";
import TransferDialog from "./TransferDialog";

interface AccountBalanceProps {
  accountId: string | undefined;
  accountName?: string;
  currency?: string | null;
}

interface Balance {
  account_id: string;
  balance: number;
  updated_at: string;
  balance_set_at?: string;
  pending_drafts?: number;
  draft_count?: number;
  future_payment_total?: number;
  future_payment_count?: number;
  debt_count?: number;
  outstanding_debt?: number;
  // BUD-97 Wallet cash (absent on pre-BUD-97 cached entries)
  initialized?: boolean;
  posted_balance?: number;
  expected_cash?: number;
  paid_draft_total?: number;
  paid_draft_count?: number;
  _fromCache?: boolean;
  _cachedAt?: string;
}

// Last full Wallet figures, so offline shows the last known cash and its age.
const WALLET_CASH_CACHE = "wallet-cash-";

function readWalletCash(accountId: string): Balance | null {
  try {
    const raw = localStorage.getItem(WALLET_CASH_CACHE + accountId);
    return raw ? (JSON.parse(raw) as Balance) : null;
  } catch {
    return null;
  }
}

function writeWalletCash(accountId: string, data: Balance) {
  try {
    localStorage.setItem(
      WALLET_CASH_CACHE + accountId,
      JSON.stringify({ ...data, _cachedAt: new Date().toISOString() }),
    );
  } catch {
    /* quota — ignore */
  }
}

function fromCache(accountId: string): Balance | null {
  const full = readWalletCash(accountId);
  if (full) return { ...full, _fromCache: true };
  const offline = getCachedBalance(accountId);
  if (!offline) return null;
  return {
    account_id: accountId,
    balance: offline.balance,
    updated_at: offline.updatedAt,
    _fromCache: true,
    _cachedAt: offline.updatedAt,
  };
}

// Beyond this many days since the last manual checkpoint, the date glows red.
const RECONCILE_STALE_DAYS = 7;

export default function AccountBalance({
  accountId,
  accountName,
  currency,
}: AccountBalanceProps) {
  const themeClasses = useThemeClasses();
  const currencySymbol = getCurrencySymbol(currency);
  const sync = useSyncSafe();
  const isOffline = sync ? !sync.isOnline : false;
  // Primary source: Zustand store (synchronous, instant updates)
  // Fallback: SyncContext (async IDB reads, may lag behind)
  const zustandCount = useOfflinePendingStore((s) => s.count);
  const contextCount = sync?.offlinePendingCount ?? 0;
  const offlinePendingCount = Math.max(zustandCount, contextCount);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const openHistory = () => setShowHistory(true);
  const [showDebts, setShowDebts] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [showFuturePayments, setShowFuturePayments] = useState(false);
  const [showOfflinePending, setShowOfflinePending] = useState(false);

  // Listen for the custom event dispatched by the due-date toast "View" button
  useEffect(() => {
    const handler = () => setShowFuturePayments(true);
    window.addEventListener("open-future-payments", handler);
    return () => window.removeEventListener("open-future-payments", handler);
  }, []);

  // Get cached balance for instant display
  const cachedBalance = accountId ? getCachedBalance(accountId) : null;

  // Fetch balance with smart caching
  // Balance will be fetched:
  // 1. First time (no cache)
  // 2. When cache expires (5 minutes)
  // 3. When explicitly invalidated after mutations
  // 4. When window regains focus (for multi-device sync)
  const {
    data: balance,
    isLoading,
    isFetching,
    error,
  } = useQuery<Balance>({
    queryKey: ["account-balance", accountId],
    queryFn: async () => {
      if (!accountId) return null;
      // Don't fetch when offline — return cached data silently
      // Use real connectivity check to detect silent WiFi drops
      const actuallyOffline = !isReallyOnline();
      if (actuallyOffline) {
        const offline = fromCache(accountId);
        if (offline) return offline;
        throw new Error("Offline – no cached balance");
      }
      try {
        const res = await fetch(`/api/accounts/${accountId}/balance`);
        if (!res.ok) {
          const errorData = await res
            .json()
            .catch(() => ({ error: "Failed to fetch balance" }));
          throw new Error(errorData.error || "Failed to fetch balance");
        }
        const data = await res.json();
        // Cache to localStorage for instant next load
        setCachedBalance(accountId, data.balance);
        writeWalletCash(accountId, data);
        return data;
      } catch (err) {
        // Network failure (connected → lost internet): fall back to cached balance
        if (
          err instanceof TypeError ||
          (err instanceof Error &&
            /network|failed to fetch|load failed/i.test(err.message))
        ) {
          const offline = fromCache(accountId);
          if (offline) return offline;
        }
        throw err;
      }
    },
    enabled: !!accountId,
    retry: (failureCount) => {
      // Don't retry when offline — use cached/placeholder silently
      if (!isReallyOnline()) return false;
      return failureCount < 1;
    },
    // OPTIMIZED: Use cached data, refetch when stale
    staleTime: CACHE_TIMES.BALANCE, // 5 minutes
    // Only force-refetch on mount when online; offline uses restored cache
    refetchOnMount: isOffline ? false : "always",
    refetchOnWindowFocus: !isOffline, // Don't try to sync when offline
    // Last full figures first, so the card never flashes a different number
    // (the shared legacy cache holds `balance`, which also subtracts scheduled
    // payments and every draft).
    placeholderData: () => {
      const full = accountId ? readWalletCash(accountId) : null;
      if (full) return full;
      return cachedBalance
        ? {
            account_id: accountId!,
            balance: cachedBalance.balance,
            updated_at: cachedBalance.updatedAt,
          }
        : undefined;
    },
  });

  // Handle errors with useEffect (new React Query pattern)
  // Suppress error toasts when offline — cached data is shown instead
  useEffect(() => {
    if (error && !isOffline) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to load balance. Please refresh.",
      );
    }
  }, [error, isOffline]);

  // Edit = count: the number you type is what the account really holds. Equal
  // to the shown figure records a check; otherwise only the difference posts.
  const walletCheck = useWalletCheck(accountId, currency);

  if (!accountId) {
    return null;
  }

  if (error && !isOffline && !balance && !cachedBalance) {
    // Only show error when online AND we have no cached data to display
    return (
      <div
        className={`neo-card ${themeClasses.surfaceBg} border-yellow-500/20 p-4 mb-4`}
      >
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <Label className="text-sm font-medium text-yellow-400">
              Account Balance - Setup Required
            </Label>
            <p className="text-xs text-yellow-300/70 mt-1">
              Database table not found. Please run the migration script to
              enable balance tracking.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={cn("neo-card p-4 mb-4", themeClasses.cardBg)}>
        <div className="animate-pulse">
          <div
            className={cn("h-4 rounded w-24 mb-2", themeClasses.bgSurface)}
          ></div>
          <div className={cn("h-8 rounded w-32", themeClasses.bgSurface)}></div>
        </div>
      </div>
    );
  }

  const currentBalance = balance?.balance || 0;
  // The card shows cash after drafts already paid; old cached figures fall back.
  const hasCash = balance?.expected_cash !== undefined;
  const expectedCash = balance?.expected_cash ?? currentBalance;
  const postedBalance = balance?.posted_balance ?? currentBalance;
  const cachedAt = balance?._fromCache ? balance._cachedAt : undefined;
  const counted = parseFloat(editValue);
  const difference =
    isEditing && !isNaN(counted) ? Math.round((counted - expectedCash) * 100) / 100 : 0;

  const handleEdit = () => {
    setEditValue(expectedCash.toFixed(2));
    setIsEditing(true);
  };

  const handleCancel = () => {
    setIsEditing(false);
    setEditValue("");
  };

  // The balance is right: log a check, nothing moves (Undo in the toast).
  const handleMatch = () =>
    walletCheck.check.mutate({
      mode: "match",
      seen: { posted: postedBalance, expected: expectedCash },
    });

  const handleSave = () => {
    if (isNaN(counted)) {
      toast.error("Enter a number");
      return;
    }
    const match = sameMoney(counted, expectedCash);
    walletCheck.check.mutate(
      {
        mode: match ? "match" : "correct",
        counted: match ? undefined : counted,
        seen: { posted: postedBalance, expected: expectedCash },
      },
      { onSuccess: handleCancel },
    );
  };

  // When offline, hide actions that require network (edit balance, transfer)
  const showActions = !isOffline;
  const saving = walletCheck.check.isPending;
  const isReconciliationOverdue = balance?.balance_set_at
    ? differenceInDays(new Date(), parseISO(balance.balance_set_at)) >
      RECONCILE_STALE_DAYS
    : false;

  return (
    <div
      className={cn(
        "neo-card p-2.5 shadow-lg relative",
        themeClasses.cardBg,
        isOffline
          ? "border border-dashed border-white/15"
          : themeClasses.border,
      )}
    >
      {/* Offline hint badge — last known figure and its age */}
      {isOffline && (
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/5">
          <WifiOff className="w-3 h-3 text-white/25" />
          <span className="text-[9px] text-white/25 font-medium">
            Cached
            {cachedAt &&
              ` · ${formatDistanceToNow(parseISO(cachedAt), { addSuffix: true })}`}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <Label
            className={cn(
              "text-[10px] font-medium uppercase tracking-wider",
              isOffline ? "text-white/30" : themeClasses.textHighlight,
            )}
          >
            {accountName || "Account"} Balance
          </Label>
          {isEditing ? (
            <div className="flex flex-col gap-2 mt-1.5">
              <div className="flex items-center gap-2">
                <Input
                  type="text"
                  inputMode="decimal"
                  step="0.01"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  className={cn(
                    "h-8 w-32 text-lg font-bold text-white focus:ring-2",
                    themeClasses.inputBg,
                    themeClasses.border,
                    themeClasses.focusBorder,
                    themeClasses.focusRing,
                  )}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSave();
                    if (e.key === "Escape") handleCancel();
                  }}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 bg-[#14b8a6]/20 hover:bg-[#14b8a6]/30 border border-[#14b8a6]/30"
                  onClick={handleSave}
                  disabled={saving}
                >
                  <SaveIcon className="h-4 w-4 text-[#14b8a6] drop-shadow-[0_0_6px_rgba(20,184,166,0.5)]" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30"
                  onClick={handleCancel}
                  disabled={saving}
                >
                  <XIcon className="h-4 w-4 text-red-400 drop-shadow-[0_0_6px_rgba(248,113,113,0.5)]" />
                </Button>
              </div>
              {difference !== 0 && (
                <span className="text-xs tabular-nums text-white/50">
                  {difference > 0 ? "+" : "−"}
                  {currencySymbol}
                  {Math.abs(difference).toFixed(2)}
                </span>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5 mt-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => openHistory()}
                  className={cn(
                    "text-2xl font-bold tabular-nums bg-gradient-to-r bg-clip-text text-transparent cursor-pointer hover:opacity-80 transition-opacity",
                    isOffline
                      ? "from-white/30 to-white/20" // Greyed out gradient when offline
                      : themeClasses.titleGradient,
                    !isOffline && themeClasses.glow,
                    isFetching && "opacity-70",
                  )}
                  title="History"
                >
                  {currencySymbol}
                  {expectedCash.toFixed(2)}
                </button>
                {/* Subtle loading indicator while syncing */}
                {isFetching && (
                  <div
                    className={cn("animate-spin", themeClasses.textHighlight)}
                  >
                    <RefreshIcon className="h-3.5 w-3.5" />
                  </div>
                )}
                {showActions && hasCash && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn(
                      "h-7 w-7 rounded-lg active:scale-95 transition-all",
                      themeClasses.bgActive,
                      themeClasses.bgHover,
                      themeClasses.inputBorder,
                    )}
                    onClick={handleEdit}
                    title="Edit balance"
                  >
                    <Edit2Icon
                      className={cn(
                        "h-3.5 w-3.5",
                        themeClasses.textHighlight,
                        themeClasses.glow,
                      )}
                    />
                  </Button>
                )}
                {showActions && (
                  <TransferDialog
                    defaultFromAccountId={accountId}
                    trigger={
                      <Button
                        size="icon"
                        variant="ghost"
                        className={cn(
                          "h-7 w-7 rounded-lg active:scale-95 transition-all",
                          themeClasses.bgActive,
                          themeClasses.bgHover,
                          themeClasses.inputBorder,
                        )}
                        title="Move money"
                      >
                        <ArrowRightIcon
                          className={cn(
                            "h-3.5 w-3.5",
                            themeClasses.textHighlight,
                            themeClasses.glow,
                          )}
                        />
                      </Button>
                    }
                  />
                )}
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                {showActions && hasCash && (
                  <button
                    type="button"
                    onClick={handleMatch}
                    disabled={saving}
                    className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-[11px] font-medium text-emerald-300 active:scale-95 transition-transform disabled:opacity-50"
                  >
                    <Check className="w-3 h-3" />
                    Matches
                  </button>
                )}
                {balance?.balance_set_at && (
                  <button
                    onClick={() => openHistory()}
                    className={cn(
                      "text-[10px] leading-none text-left transition-colors",
                      isReconciliationOverdue
                        ? "text-red-400 glow-pulse-danger"
                        : "text-white/25 hover:text-white/40",
                    )}
                    title="History"
                  >
                    Checked{" "}
                    {formatDistanceToNow(parseISO(balance.balance_set_at), {
                      addSuffix: true,
                    })}
                  </button>
                )}
              </div>
              {/* Offline pending transactions — always visible like drafts */}
              {isOffline && (
                <button
                  onClick={() => setShowOfflinePending(true)}
                  className={cn(
                    "text-xs font-medium text-left transition-colors",
                    offlinePendingCount > 0
                      ? "text-amber-400/70 hover:text-amber-400"
                      : "text-white/25 hover:text-white/40",
                  )}
                >
                  {offlinePendingCount} pending offline{" "}
                  {offlinePendingCount === 1 ? "transaction" : "transactions"}
                </button>
              )}
              {!isOffline && offlinePendingCount > 0 && (
                <button
                  onClick={() => setShowOfflinePending(true)}
                  className="text-xs font-medium text-amber-400/50 hover:text-amber-400/70 text-left transition-colors"
                >
                  {offlinePendingCount} pending offline{" "}
                  {offlinePendingCount === 1 ? "transaction" : "transactions"}
                </button>
              )}
              {/* Open debts info */}
              {balance?.debt_count && balance.debt_count > 0 ? (
                <button
                  onClick={() => setShowDebts(true)}
                  className="text-xs font-medium text-orange-400/90 drop-shadow-[0_0_6px_rgba(251,146,60,0.3)] hover:text-orange-300 transition-colors text-left"
                >
                  {balance.debt_count} open debt
                  {balance.debt_count !== 1 ? "s" : ""}
                  {` (${currencySymbol}${(balance.outstanding_debt ?? 0).toFixed(2)} owed)`}
                </button>
              ) : null}
            </div>
          )}
        </div>
        {!isEditing && (
          <div className="flex flex-col items-end gap-1 shrink-0 ml-2">
            {/* Drafts icon pill — amber, only when drafts > 0 */}
            {(balance?.draft_count ?? 0) > 0 && (
              <button
                onClick={() => setShowDrafts(true)}
                className="relative active:scale-95 transition-transform"
                title="View pending drafts"
              >
                <div
                  className={cn(
                    "w-7 h-7 rounded-full flex items-center justify-center",
                    "bg-amber-500/15 border border-amber-500/30",
                    isOffline && "opacity-40",
                  )}
                >
                  <FileTextIcon
                    size={13}
                    className="text-amber-400 drop-shadow-[0_0_5px_rgba(251,191,36,0.4)]"
                  />
                </div>
                <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] flex items-center justify-center rounded-full bg-amber-500 text-[8px] font-bold text-black leading-none px-0.5">
                  {balance!.draft_count}
                </span>
              </button>
            )}
            {/* Future payments icon pill — blue, only when count > 0 */}
            {(balance?.future_payment_count ?? 0) > 0 && (
              <button
                onClick={() => setShowFuturePayments(true)}
                className="relative active:scale-95 transition-transform"
                title="View future payments"
              >
                <div
                  className={cn(
                    "w-7 h-7 rounded-full flex items-center justify-center",
                    "bg-blue-500/15 border border-blue-500/30",
                    isOffline && "opacity-40",
                  )}
                >
                  <CalendarIcon
                    size={13}
                    className="text-blue-400 drop-shadow-[0_0_5px_rgba(96,165,250,0.4)]"
                  />
                </div>
                <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] flex items-center justify-center rounded-full bg-blue-500 text-[8px] font-bold text-white leading-none px-0.5">
                  {balance!.future_payment_count}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Balance History Drawer */}
      {accountId && (
        <BalanceHistoryDrawer
          accountId={accountId}
          accountName={accountName}
          currency={currency}
          open={showHistory}
          onOpenChange={setShowHistory}
        />
      )}

      {/* Debts Drawer */}
      <DebtsDrawer open={showDebts} onOpenChange={setShowDebts} />

      {/* Drafts Drawer */}
      <DraftsDrawer open={showDrafts} onOpenChange={setShowDrafts} />

      {/* Future Payments Drawer */}
      <FuturePaymentsDrawer
        open={showFuturePayments}
        onOpenChange={setShowFuturePayments}
        accountId={accountId}
        currency={currency}
      />

      {/* Offline Pending Drawer */}
      <OfflinePendingDrawer
        open={showOfflinePending}
        onOpenChange={setShowOfflinePending}
      />
    </div>
  );
}
