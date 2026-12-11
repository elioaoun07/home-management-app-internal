"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  CloudUpload,
  HandCoins,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { useSyncSafe } from "@/contexts/SyncContext";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { useWalletCheck } from "@/features/balance/useWalletCheck";
import { useAccounts } from "@/features/accounts/hooks";
import { isReallyOnline } from "@/lib/connectivityManager";
import { getCurrencySymbol } from "@/lib/currency";
import { CACHE_TIMES, queryKeys } from "@/lib/queryConfig";
import { sameMoney } from "@/lib/walletCash";
import type { WalletObservation } from "@/lib/walletObservation";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/shared/Sheet";
import { Input } from "@/components/ui/input";
import BalanceHistoryDrawer, { WalletGapHistory } from "./BalanceHistoryDrawer";
import { useWalletReviewOpening, WalletGapLink } from "./WalletReviewNavigation";
import { countAge, daysSinceMatch } from "./walletStatus";
import WalletCountReceipt from "./WalletCountReceipt";
import TransferDialog from "./TransferDialog";
import { WalletReviewTabs } from "./WalletReviewTabs";
import DebtsDrawer from "./DebtsDrawer";
import FuturePaymentsDrawer from "./FuturePaymentsDrawer";
import OfflinePendingDrawer from "./OfflinePendingDrawer";

interface Props {
  accountId?: string;
  accountName?: string;
  currency?: string | null;
  onChangeAccount?: () => void;
}
type ViewedAccount = { id: string; name: string; currency?: string | null };
interface Snapshot {
  expected_cash: number;
  posted_balance: number;
  initialized: boolean;
  wallet_revision: string | null;
  cash_counts_available?: boolean;
  last_matched_at?: string | null;
  last_count: WalletObservation | null;
  active_observation: WalletObservation | null;
  is_owner: boolean;
  savedAt: number;
}
type CountInput = { value: string; at: string; revision: string };
type AccessDenied = { denied: "signed-out" | "account" };
type Action =
  | "history"
  | "debts"
  | "future"
  | "pending"
  | "transfer";

const reviewActions = [
  { action: "future", label: "Scheduled payments", Icon: CalendarClock },
  { action: "debts", label: "Debts", Icon: HandCoins },
  { action: "pending", label: "Pending sync", Icon: CloudUpload },
] as const;

function stored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
function cache(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
}

export default function AccountBalance(props: Props) {
  const viewer = useUser();
  return props.accountId && viewer?.id ? (
    <WalletHome
      key={viewer.id + props.accountId}
      {...props}
      accountId={props.accountId}
      viewer={viewer.id}
    />
  ) : null;
}

function WalletHome(props: Props & { accountId: string; viewer: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const opening = useWalletReviewOpening();
  const reviewing = opening || !!pathname?.includes("/wallet/");
  const panel = useSearchParams()?.get("panel");
  useEffect(() => {
    if (panel === "wallet" && !reviewing && pathname) {
      // Older bookmarks used a sheet on the expense form.
      router.replace(`${pathname}/wallet/${encodeURIComponent(props.accountId)}`, { scroll: false });
    }
  }, [panel, reviewing, pathname, props.accountId, router]);
  return <WalletCard {...props} paused={reviewing} />;
}

export function WalletGapForm({ accountId }: { accountId: string }) {
  const viewer = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const tc = useThemeClasses();
  const { data: accounts, isError, refetch } = useAccounts();
  if (!viewer?.id) return <p role="status">Sign in to view Wallet</p>;
  if (!accounts) {
    return isError ? (
      <button type="button" className={cn("min-h-11 rounded-lg px-4", tc.textHighlight, tc.bgHover)} onClick={() => void refetch()}>
        Retry accounts
      </button>
    ) : <p role="status">Loading Wallet…</p>;
  }
  const choices = accounts.filter(account => account.visible !== false);
  const account = choices.find(item => item.id === accountId);
  if (!account) return <p role="status">Account unavailable</p>;
  const inspect = (id: string) => {
    const base = pathname?.startsWith("/quick-expense/") ? "/quick-expense" : "/expense";
    const url = new URL(window.location.href);
    url.pathname = `${base}/wallet/${encodeURIComponent(id)}`;
    router.replace(url.pathname + url.search + url.hash, { scroll: false });
  };
  return (
    <WalletReviewTabs key={viewer.id + account.id} accountId={account.id} accountPicker={
      <div className={cn("flex min-h-11 items-center gap-2 px-1", tc.textHighlight)}>
        <Wallet size={17} aria-hidden />
        <WalletAccountPicker accountId={account.id} name={account.name} choices={choices} onInspect={inspect} />
      </div>
    }>
      <WalletCard accountId={account.id} accountName={account.name} currency={account.currency}
        viewer={viewer.id} accounts={choices} gapPage onInspect={inspect} />
    </WalletReviewTabs>
  );
}

function WalletAccountPicker({ accountId, name, choices, onInspect }: {
  accountId: string; name: string; choices: ViewedAccount[]; onInspect?: (id: string) => void;
}) {
  const tc = useThemeClasses();
  if (!onInspect || !choices.some(account => account.id !== accountId))
    return <span className="break-words text-sm font-semibold">{name}</span>;
  return (
    <select aria-label="Wallet account" value={accountId} className={cn("min-h-11 min-w-0 max-w-full rounded-lg bg-bg-medium text-sm font-semibold", tc.textHighlight)}
      onChange={event => onInspect(event.target.value)}>
      {!choices.some(account => account.id === accountId) && <option value={accountId}>{name}</option>}
      {choices.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
    </select>
  );
}

function WalletReview({ onOpen }: { onOpen: (action: Action) => void }) {
  const tc = useThemeClasses();
  const panelClass = cn("overflow-hidden rounded-2xl border bg-bg-medium", tc.border);
  return (
    <details className={panelClass}>
      <summary className={cn("min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold focus-visible:outline-2", tc.text)}>Wallet tools</summary>
      <ul className="px-2 pb-1">
        {reviewActions.map(({ action: next, label, Icon }) => (
          <li key={next}>
            <button
              type="button"
              aria-haspopup="dialog"
              className={cn("flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-start text-sm font-medium focus-visible:outline-2", tc.text, tc.bgHover)}
              data-wallet-action={next}
              onClick={() => onOpen(next)}
            >
              <Icon size={17} aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1">{label}</span>
              <ChevronRight size={15} aria-hidden className="shrink-0" />
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function WalletCard({
  accountId,
  accountName,
  currency,
  onChangeAccount,
  gapPage = false,
  paused = false,
  accounts = [],
  onInspect,
  viewer,
}: Props & {
  accountId: string; viewer: string;
  gapPage?: boolean; paused?: boolean; accounts?: ViewedAccount[];
  onInspect?: (id: string) => void;
}) {
  const tc = useThemeClasses();
  const countDetailsId = useId();
  const sync = useSyncSafe();
  const online = sync?.isOnline ?? isReallyOnline();
  const scope = `wallet-v2:${viewer}:${accountId}`;
  const snapshotKey = scope + ":observations";
  const countKey = scope + ":count";
  const [savedSnapshot, setSavedSnapshot] = useState<Snapshot | null>(null);
  const [entry, setEntry] = useState<CountInput | null>(null);
  const [countOpen, setCountOpen] = useState(false);
  const countTrigger = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Action | "count" | "receipt" | null>(null);
  const gapContent = useRef<HTMLDivElement>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const retryKey = useRef<number | null>(null);
  useEffect(() => {
    if (paused) {
      setCountOpen(false);
      setAction(null);
      setReceipt(null);
      returnTo.current = null;
    }
  }, [paused]);
  useEffect(() => {
    // The server and the first client render must agree before showing phone-local data.
    setSavedSnapshot(stored<Snapshot>(snapshotKey));
    setEntry(stored<CountInput>(countKey));
  }, [snapshotKey, countKey]);
  useEffect(() => {
    if (paused) return;
    const open = () => {
      returnTo.current = null;
      setAction("future");
    };
    window.addEventListener("open-future-payments", open);
    return () => window.removeEventListener("open-future-payments", open);
  }, [paused]);

  const wallet = useQuery<Snapshot | AccessDenied>({
    queryKey: [...queryKeys.accountBalance(accountId), "wallet-observations", viewer],
    queryFn: async () => {
      // Old installed workers may still serve the original URL from their shared cache.
      const query = new URLSearchParams({ view: "wallet-observations-v1", viewer });
      if (retryKey.current !== null) query.set("retry", String(retryKey.current));
      const res = await fetch(`/api/accounts/${accountId}/balance?${query}`, { cache: "no-store" });
      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) {
          cache(snapshotKey, null);
          return { denied: res.status === 401 ? "signed-out" : "account" };
        }
        throw new Error("Could not refresh Wallet");
      }
      const payload = await res.json();
      if (!payload || !Object.hasOwn(payload, "active_observation"))
        throw new Error("Wallet update needed");
      if (
        !Number.isFinite(payload.expected_cash) ||
        !Number.isFinite(payload.posted_balance) ||
        typeof payload.initialized !== "boolean"
      )
        throw new Error("Could not refresh Wallet");
      const {
        expected_cash,
        posted_balance,
        initialized,
        wallet_revision,
        cash_counts_available,
        last_count,
        last_matched_at,
        active_observation,
        is_owner,
      } = payload;
      const snapshot = {
        expected_cash,
        posted_balance,
        initialized,
        wallet_revision,
        cash_counts_available,
        last_count,
        last_matched_at,
        active_observation,
        is_owner,
        savedAt: Date.now(),
      };
      cache(snapshotKey, snapshot);
      return snapshot;
    },
    staleTime: CACHE_TIMES.BALANCE,
    enabled: online && !paused,
    refetchOnMount: "always",
    retry: false,
  });
  const denied = wallet.data && "denied" in wallet.data ? wallet.data.denied : null;
  const data = wallet.data ? ("expected_cash" in wallet.data ? wallet.data : undefined) : savedSnapshot;
  const current = online && wallet.isFetchedAfterMount && !wallet.isError && !wallet.isFetching;
  const countsUnavailable = !!data && (data.cash_counts_available === false || typeof data.wallet_revision !== "string" || !data.wallet_revision);
  const ready = current && !paused && !!data && !countsUnavailable;
  const check = useWalletCheck(accountId, currency, viewer, ready).check;
  const retry = () => {
    retryKey.current = Date.now();
    void wallet.refetch();
  };
  const money = (n: number, compact = false) =>
    getCurrencySymbol(currency) + n.toLocaleString("en-US", {
      minimumFractionDigits: compact ? 0 : 2,
      maximumFractionDigits: 2,
    });
  const gapLabel = (n: number) => {
    if (sameMoney(n, 0)) return money(0, true) + " gap";
    return money(Math.abs(n), true) + (n < 0 ? " short" : " above");
  };
  const gapColor = (n: number) => sameMoney(n, 0) ? undefined
    : n < 0 ? "wallet-gap-short" : "wallet-gap-above";
  const setCount = (next: CountInput | null) => {
    setEntry(next);
    cache(countKey, next);
  };
  const begin = () => {
    returnTo.current = "count";
    if (!entry?.value.trim() && data?.wallet_revision)
      setCount({
        value: "",
        at: new Date().toISOString(),
        revision: data.wallet_revision,
      });
    setCountOpen(true);
  };
  const save = (asMatch: boolean) => {
    if (!data?.wallet_revision || !ready || check.isPending) return;
    const counted = asMatch ? data.expected_cash : Number(entry?.value);
    if (!Number.isFinite(counted) || (!asMatch && !entry?.value.trim())) return;
    check.mutate(
      {
        mode: asMatch ? "match" : "observe",
        counted: asMatch ? undefined : counted,
        observationId: data.active_observation?.id,
        observedAt: asMatch ? new Date().toISOString() : entry?.at,
        seen: {
          posted: data.posted_balance,
          expected: data.expected_cash,
          revision: data.wallet_revision,
        },
      },
      {
        onSuccess: () => {
          setCountOpen(false);
          setCount(null);
        },
      },
    );
  };

  const openAction = (next: Action) => {
    returnTo.current = next;
    setAction(next);
  };
  const closeAction = (open: boolean) => {
    if (open) return;
    setAction(null);
    setReceipt(null);
  };
  const name = accountName || "Wallet";
  const accountLabel = (
    <>
      <Wallet aria-hidden size={16} className={cn("shrink-0", tc.text)} />
      <span className="min-w-0 break-words">{name}</span>
    </>
  );
  const accountHeading = onChangeAccount ? (
    <button
      type="button"
      aria-label={`Change account, ${name}`}
      onClick={onChangeAccount}
      className={cn("flex min-h-11 min-w-0 items-center gap-2 rounded-lg text-start text-sm font-semibold focus-visible:outline-2", tc.bgHover)}
    >
      {accountLabel}
      <ChevronDown size={14} aria-hidden className="shrink-0" />
    </button>
  ) : (
    <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">{accountLabel}</div>
  );
  const retryButton = online && (
    <button
      type="button"
      onClick={retry}
      disabled={wallet.isFetching}
      className={cn("min-h-11 min-w-11 rounded-lg px-2 text-sm font-semibold focus-visible:outline-2 disabled:opacity-50", tc.textHighlight, tc.bgHover)}
    >
      Retry
    </button>
  );
  const deniedMessage = denied && (
      <div className={cn("px-1 text-sm", tc.text)}>
        {denied === "signed-out" ? (
          <a href="/login?redirect=%2Fexpense" className={cn("inline-flex min-h-11 items-center font-semibold", tc.textHighlight)}>
            Sign in to view Wallet
          </a>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p role="status">Account unavailable</p>{retryButton}
          </div>
        )}
      </div>
    );
  const valid =
    entry?.value.trim() && /^-?\d+(\.\d{1,2})?$/.test(entry.value.trim());
  const difference =
    valid && data ? Number(entry!.value) - data.expected_cash : 0;
  const changed = entry && data && entry.revision !== data.wallet_revision;
  const active = data?.active_observation;
  const lastCount = data?.last_count;
  const matchedAt = data?.last_matched_at !== undefined ? data.last_matched_at
    : lastCount?.kind === "match" ? lastCount.recorded_at : undefined;
  const countedAt = lastCount?.counted_at ?? lastCount?.at;
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (paused || (!matchedAt && !countedAt)) return;
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [paused, matchedAt, countedAt]);
  const matchedDays = daysSinceMatch(matchedAt, now);
  const matchAge = countAge(matchedAt, now);
  const age = countAge(countedAt, now);
  let readIssue: string | undefined;
  if (!online) readIssue = "Offline";
  else if (wallet.isError)
    readIssue = wallet.error.message === "Wallet update needed" ? wallet.error.message : "Could not refresh Wallet";
  else if (countsUnavailable) readIssue = "Cash counts need an update";
  const actionClass = cn(
    "inline-flex size-11 shrink-0 items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-current disabled:opacity-45",
    tc.text,
    tc.bgHover,
  );
  const matchDisabled = (!data?.initialized && !lastCount) || !ready || !!entry?.value.trim() || check.isPending;
  const balanceText = data && (data.initialized || lastCount) ? money(data.expected_cash) : "—";
  const balanceClass = "min-w-0 max-w-full break-all text-start text-[clamp(2rem,8vw,2.35rem)] font-semibold leading-tight tracking-tight tabular-nums";
  const matchTime = data && (
    <span title="Last matched" className={cn("flex items-center gap-1 text-xs leading-4 tabular-nums", tc.text)}>
      {matchedDays === 0 ? <Check size={12} aria-hidden /> : <Clock3 size={12} aria-hidden />}
      {matchedAt === null ? "Never matched" : (
        <><span className="sr-only">Last matched </span>
          {matchAge ? <time dateTime={matchedAt ?? undefined}>{matchAge === "now" ? "now" : `${matchAge} ago`}</time>
            : <><span aria-hidden>—</span><span className="sr-only">unavailable</span></>}
        </>
      )}
    </span>
  );
  const gapHint = active && (sameMoney(active.remaining, 0) ? "Ready to match" : gapLabel(active.remaining));
  const reviewLink = (
    <WalletGapLink accountId={accountId}
      preview={data && (
        <div className={cn("rounded-2xl border bg-bg-medium px-4 py-3", tc.border, tc.textHighlight)}>
          <p className="text-sm font-semibold">{name}</p>
          <p className={balanceClass}>{balanceText}</p>
          {matchTime}
          {active && <p className={cn("text-xs font-semibold", gapColor(active.remaining))}>{gapHint}</p>}
        </div>
      )}
      className={cn("ms-auto inline-flex min-h-11 min-w-11 items-center justify-end gap-1 rounded-lg px-1 text-end text-xs focus-visible:outline-2", tc.textHighlight, tc.bgHover)}>
      <span className="sr-only">Open Wallet review. </span>
      {active && <span className={cn("min-w-0 font-semibold", gapColor(active.remaining))}>{gapHint}</span>}
      <ChevronRight size={16} aria-hidden className="shrink-0" />
    </WalletGapLink>
  );
  const cashCard = (summary: boolean) => (
      <div className={cn("rounded-2xl border bg-bg-medium", tc.border)}>
        <div className="flex min-h-11 items-center justify-between gap-3 ps-4 pe-2">
          {summary ? accountHeading : <WalletAccountPicker accountId={accountId} name={name} choices={accounts} onInspect={onInspect} />}
          {summary && (
              <button
                type="button"
                aria-label="Move money"
                title="Move money"
                className={actionClass}
                data-wallet-action="transfer"
                onClick={() => openAction("transfer")}
                disabled={!online}
              >
                <ArrowLeftRight size={18} aria-hidden />
              </button>
          )}
        </div>
        <div className={cn("flex flex-wrap items-center justify-between ps-4 pb-2", summary ? "gap-x-1 pe-2" : "gap-2 pe-4")}>
          <div className="flex min-w-0 max-w-full flex-col items-start">
            <button type="button" data-wallet-action="history" aria-haspopup="dialog"
              aria-label={`${balanceText}, open ${name} history`} title="Wallet history"
              className={cn(balanceClass, "min-h-11 min-w-11 rounded-lg focus-visible:outline-2", tc.bgHover)}
              onClick={() => openAction("history")} disabled={!data}>
              {balanceText}
            </button>
            {matchTime}
          </div>
          {summary ? reviewLink : (
            <div role="group" aria-label="Cash count" className="flex items-center gap-1">
              <button
                ref={countTrigger}
                data-wallet-action="count"
                type="button"
                className="wallet-primary inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 disabled:opacity-45"
                onClick={begin}
                disabled={countsUnavailable || (!data && !entry)}
                aria-haspopup="dialog"
              >
                {entry?.value.trim() ? "Resume" : "Count"}
              </button>
              <button
                type="button"
                aria-label="Matches"
                title="Matches"
                aria-describedby={active ? countDetailsId : undefined}
                className={actionClass}
                disabled={matchDisabled}
                onClick={() => save(true)}
              >
                <Check size={19} aria-hidden />
              </button>
            </div>
          )}
        </div>
        {!summary && lastCount && (
          <div className={cn("flex items-center justify-between gap-2 px-4 pb-2 text-xs", tc.text)}>
            <div className="min-w-0 space-y-0.5 break-words">
              <p>Counted {money(lastCount.counted, true)}
                {age && <> · <time dateTime={countedAt}>{age}</time></>}
              </p>
            </div>
            {!countsUnavailable && (
              <button
                type="button"
                aria-label="Last count receipt"
                title="Last count receipt"
                className={actionClass}
                data-wallet-action="receipt"
                onClick={() => {
                  returnTo.current = "receipt";
                  setReceipt(active?.id ?? lastCount.id);
                }}
              >
                <ReceiptText size={18} aria-hidden />
              </button>
            )}
          </div>
        )}
        {!data && wallet.isLoading && (
          <p role="status" className={cn("px-4 pb-2 text-xs", tc.text)}>Loading Wallet…</p>
        )}
        {readIssue && (
          <div className={cn("flex items-center justify-between gap-2 px-4 pb-1 text-sm", tc.text)}>
            <div role="status">
              <p>{readIssue}</p>
              {data && (!online || wallet.isError) && (
                <p className="text-xs">Last updated {formatDistanceToNow(data.savedAt, { addSuffix: true })}</p>
              )}
            </div>
            {retryButton}
          </div>
        )}
      </div>
  );
  const childOpen = !denied && ((countOpen && !!entry) || !!action || !!receipt);
  useEffect(() => {
    if (!paused && !childOpen && returnTo.current) {
      gapContent.current?.querySelector<HTMLElement>(`[data-wallet-action="${returnTo.current}"]`)?.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [paused, childOpen]);
  const historyAnchor = active?.root_recorded_at ?? active?.recorded_at ?? active?.at
    ?? lastCount?.root_recorded_at ?? lastCount?.recorded_at ?? lastCount?.at;
  return (
    <>
      {!gapPage && (
        <section ref={gapContent} aria-label={name} className={cn("min-w-0", tc.textHighlight)}>
          {denied ? <>{accountHeading}{deniedMessage}</> : cashCard(true)}
        </section>
      )}
      {gapPage && (
        denied ? deniedMessage : (
          <div ref={gapContent} className={cn("min-w-0 space-y-4", tc.textHighlight)}>
            {cashCard(false)}
            {active ? (
              <dl id={countDetailsId} className={cn("grid grid-cols-2 gap-3 rounded-2xl border bg-bg-medium p-4 tabular-nums", tc.border)}>
                <div className="min-w-0">
                  <dt className={cn("mb-1 text-xs", tc.text)}>Starting gap</dt>
                  <dd className={cn("break-words text-base font-semibold", gapColor(active.original_gap))}>{sameMoney(active.original_gap, 0) ? money(0, true) : gapLabel(active.original_gap)}</dd>
                </div>
                <div className={cn("min-w-0 border-s ps-3", tc.border)}>
                  <dt className={cn("mb-1 text-xs", tc.text)}>Remaining gap</dt>
                  <dd className={cn("break-words text-lg font-semibold", gapColor(active.remaining))}>{sameMoney(active.remaining, 0) ? money(0, true) : gapLabel(active.remaining)}</dd>
                </div>
              </dl>
            ) : data && !countsUnavailable && (
              <p role="status" className={cn("px-1 text-sm", tc.text)}>
                {lastCount?.kind === "match" ? "Marked as matching" : "No open gap"}
              </p>
            )}
            {historyAnchor && (
              <WalletGapHistory key={accountId + historyAnchor} accountId={accountId} accountName={name} currency={currency}
                lastCountAt={historyAnchor} openingCash={active?.root_opening_cash ?? lastCount?.root_opening_cash}
                canExplain={!!data?.is_owner} />
            )}
            <WalletReview onOpen={openAction} />
          </div>
        )
      )}
      {!denied && <>
      {entry && countOpen && (
        <Sheet open onOpenChange={setCountOpen}>
          <SheetContent
            side="bottom"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              countTrigger.current?.focus({ preventScroll: true });
            }}
            className={cn(
              "wallet-count-sheet z-[110] gap-0 rounded-t-3xl border-t",
              tc.bgPage,
              tc.border,
              tc.textHighlight,
            )}
          >
            <div className="mx-auto w-full max-w-lg">
              <SheetHeader className="min-h-16 justify-center pe-12">
                <SheetTitle className={cn("text-lg", tc.textHighlight)}>
                  Count
                </SheetTitle>
              </SheetHeader>
              <form
                className="space-y-3 pb-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  save(false);
                }}
              >
                <label
                  className={cn("block text-sm font-medium", tc.text)}
                >
                  Cash counted {currency && <span>({currency})</span>}
                  <Input
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    value={entry.value}
                    className={cn(
                      "mt-1.5 h-14 rounded-xl text-2xl font-semibold tabular-nums md:text-2xl",
                      tc.textHighlight,
                    )}
                    onChange={(e) =>
                      setCount({ ...entry, value: e.target.value })
                    }
                  />
                </label>
                {changed && (
                  <p role="status" className={cn("text-sm", tc.text)}>
                    Wallet changed · expected{" "}
                    {data && money(data.expected_cash)}
                  </p>
                )}
                {valid && data?.initialized && (
                  <p
                    aria-live="polite"
                    className={cn("text-sm font-semibold", gapColor(difference) ?? tc.textHighlight)}
                  >
                    {sameMoney(difference, 0)
                      ? "Matches"
                      : gapLabel(difference)}
                  </p>
                )}
                {!online && (
                  <p className={cn("text-sm", tc.text)}>
                    Count saved on this phone · review when online
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="wallet-primary min-h-12 flex-1 rounded-xl px-4 text-sm font-semibold disabled:opacity-45"
                    disabled={!valid || !ready || check.isPending}
                  >
                    {changed ? "Confirm count" : "Save count"}
                  </button>
                  <button
                    type="button"
                    className={cn(
                      "min-h-12 rounded-xl px-5 text-sm font-medium",
                      tc.text,
                      tc.bgHover,
                    )}
                    onClick={() => {
                      setCountOpen(false);
                      setCount(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </SheetContent>
        </Sheet>
      )}
      {action === "history" && (
        <BalanceHistoryDrawer
          accountId={accountId}
          accountName={accountName}
          currency={currency}
          canExplain={!!data?.is_owner}
          open
          onOpenChange={closeAction}
        />
      )}
      {action === "transfer" && (
        <TransferDialog
          defaultFromAccountId={accountId}
          open
          onOpenChange={closeAction}
        />
      )}
      {action === "debts" && <DebtsDrawer open onOpenChange={closeAction} />}
      {action === "future" && (
        <FuturePaymentsDrawer
          open
          accountId={accountId}
          currency={currency}
          onOpenChange={closeAction}
        />
      )}
      {action === "pending" && (
        <OfflinePendingDrawer open onOpenChange={closeAction} />
      )}
      {receipt && (
        <WalletCountReceipt
          accountId={accountId}
          currency={currency}
          checkId={receipt}
          open
          canExplain={!!data?.is_owner}
          onOpenChange={closeAction}
        />
      )}
      </>}
    </>
  );
}
