"use client";

import DraftsDrawer from "./DraftsDrawer";
import WalletCountReceipt from "./WalletCountReceipt";
import TransferDetailModal from "@/components/activity/TransferDetailModal";
import TransactionDetailModal from "@/components/dashboard/TransactionDetailModal";
import { XIcon } from "@/components/icons/FuturisticIcons";

import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useUser } from "@/contexts/UserContext";
import {
  useWalletEvents,
  walletEventKeys,
  type WalletEvent,
} from "@/features/balance/walletEvents";
import type { Transfer } from "@/features/transfers/hooks";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import {
  groupWalletEvents,
  type WalletTransactionDetail,
} from "@/lib/walletEvents";
import { useQueryClient } from "@tanstack/react-query";
import { format, isToday, isYesterday, parseISO } from "date-fns";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Loader2,
  Plus,
  Scale,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type HistoryView = "all" | "expenses" | "transfers";

const VIEWS: { id: HistoryView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "expenses", label: "Expenses" },
  { id: "transfers", label: "Transfers" },
];

interface HistoryAccountProps {
  accountId: string | undefined;
  accountName?: string;
  currency?: string | null;
  lastCountAt?: string;
  openingCash?: number;
  canExplain?: boolean;
}

interface BalanceHistoryDrawerProps extends HistoryAccountProps {
  countInProgress?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface WalletGapHistoryProps extends HistoryAccountProps {
  accountId: string;
  lastCountAt: string;
}

function dayLabel(date: string): string {
  const d = parseISO(date);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEE d MMM");
}

function money(amount: number, currency: string, sign = true): string {
  const abs = `${getCurrencySymbol(currency)}${Math.abs(amount).toFixed(2)}`;
  if ((!sign && amount >= 0) || Math.abs(amount) < 0.005) return abs;
  return amount > 0 ? `+${abs}` : `−${abs}`;
}

/** What a row says: plain words, the amount on the right. */
function describe(
  event: WalletEvent,
  partner: string,
  openingCash?: number,
): {
  title: string;
  subtitle: string | null;
  amount: string | null;
} {
  if (openingCash != null && (event.statementLabel === "Starting expected cash" || event.statementLabel === "Starting count")) {
    return { title: event.statementLabel, subtitle: money(openingCash, event.currency, false), amount: null };
  }
  if (event.statementLabel && !event.check) {
    return {
      title: event.title,
      subtitle:
        event.title === event.statementLabel ? null : event.statementLabel,
      amount: money(event.amount, event.currency),
    };
  }
  if (event.kind === "check" && event.check) {
    const { check } = event;
    if (event.statementLabel === "Starting expected cash")
      return {
        title: event.statementLabel,
        subtitle: check.expected == null ? null : money(check.expected, event.currency, false),
        amount: null,
      };
    if (check.change_type === "cash_observed")
      return {
        title: "Cash counted",
        subtitle: [
          check.counted != null && `Counted ${money(check.counted, event.currency, false)}`,
          check.expected != null && `Expected ${money(check.expected, event.currency, false)}`,
        ].filter(Boolean).join(" · "),
        amount: null,
      };
    if (check.change_type === "cash_matched" || check.change_type === "cash_observation_undone")
      return {
        title: check.change_type === "cash_matched" ? "Marked as matching" : "Count undone",
        subtitle: null,
        amount: null,
      };
    const figure = money(
      check.counted ?? check.new_balance,
      event.currency,
      false,
    );
    if (event.statementLabel === "Starting count")
      return { title: "Starting count", subtitle: figure, amount: null };
    if (check.change_type === "initial_set") {
      return { title: "Balance set", subtitle: figure, amount: null };
    }
    if (check.is_match) {
      return { title: "Balance matched", subtitle: figure, amount: null };
    }
    return {
      title: "Balance corrected",
      subtitle: [`Counted ${figure}`, check.note].filter(Boolean).join(" · "),
      amount: money(event.amount, event.currency),
    };
  }
  if (event.kind === "transfer" && event.transfer) {
    const t = event.transfer;
    const other =
      event.direction === "out"
        ? `To ${t.to_account_name}`
        : `From ${t.from_account_name}`;
    return {
      title: t.description || "Transfer",
      subtitle:
        t.transfer_type === "household"
          ? t.is_owner
            ? `To ${partner}`
            : `From ${partner}`
          : other,
      amount: money(event.amount, event.currency),
    };
  }
  if (event.transaction) {
    const t = event.transaction;
    const category = t.subcategory ?? t.category;
    return {
      title: t.description || category || "Expense",
      subtitle: event.paidDraft
        ? "Paid / Needs category"
        : t.description
          ? category
          : null,
      amount: money(event.amount, event.currency),
    };
  }
  return {
    title: event.title,
    subtitle: event.subtitle,
    amount: money(event.amount, event.currency),
  };
}

type ThemeClasses = ReturnType<typeof useThemeClasses>;

function RowIcon({ event, tc }: { event: WalletEvent; tc: ThemeClasses }) {
  const box = cn(
    "size-8 shrink-0 rounded-full flex items-center justify-center",
    tc.bgSurface,
    tc.text,
  );
  if (event.kind === "check") {
    return event.check?.is_match ||
      event.check?.change_type === "initial_set" ? (
      <div className={cn(box, "bg-emerald-500/15")}>
        <Check className="w-4 h-4 text-emerald-400" />
      </div>
    ) : (
      <div className={cn(box, "bg-amber-500/15")}>
        <Scale className="w-4 h-4 text-amber-400" />
      </div>
    );
  }
  if (event.kind === "transfer") {
    return (
      <div className={box}>
        {event.direction === "in" ? (
          <ArrowDownLeft className="size-4" />
        ) : (
          <ArrowUpRight className="size-4" />
        )}
      </div>
    );
  }
  if (event.kind === "income") {
    return (
      <div className={cn(box, "bg-emerald-500/15")}>
        <Plus className="w-4 h-4 text-emerald-400" />
      </div>
    );
  }
  const color = event.transaction?.category_color || tc.defaultAccentColor;
  return (
    <div className={box}>
      <span
        className="w-2.5 h-2.5 rounded-full"
        style={{ backgroundColor: color }}
      />
    </div>
  );
}

function Row({
  tc,
  event,
  partner,
  onOpen,
  openingCash,
}: {
  tc: ThemeClasses;
  event: WalletEvent;
  partner: string;
  onOpen?: (button: HTMLButtonElement) => void;
  openingCash?: number;
}) {
  const secondaryText = tc.isPink ? tc.text : tc.textMuted;
  const detail = describe(event, partner, openingCash);
  const { title, amount } = detail;
  const recordedLater =
    event.key.startsWith("statement:") &&
    event.date !== format(parseISO(event.at), "yyyy-MM-dd");
  const subtitle = [
    detail.subtitle,
    recordedLater ? "Dated " + format(parseISO(event.date), "d MMM") : null,
  ]
    .filter(Boolean)
    .join(" / ");
  const content = (
    <>
      <RowIcon event={event} tc={tc} />
      <div className="flex-1 min-w-0">
        <p
          className={cn(
            "text-sm font-medium leading-snug break-words",
            tc.textHighlight,
          )}
        >
          {title}
        </p>
        {subtitle && (
          <p
            className={cn(
              "mt-1 text-xs leading-snug break-words",
              secondaryText,
            )}
          >
            {subtitle}
          </p>
        )}
      </div>
      {amount && (
        <p
          className={cn(
            "max-w-[43vw] break-words text-right text-sm font-semibold tabular-nums",
            event.amount > 0.005 ? tc.textActive : tc.textHighlight,
          )}
        >
          {amount}
        </p>
      )}
    </>
  );
  const className =
    "grid min-h-14 w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left";
  if (!onOpen) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      onClick={(click) => onOpen(click.currentTarget)}
      className={cn(
        className,
        tc.bgHover,
        "transition-colors focus-visible:outline-offset-[-2px]",
      )}
    >
      {content}
    </button>
  );
}

export function WalletGapHistory(props: WalletGapHistoryProps) {
  const viewer = useUser()?.id;
  return viewer ? (
    <WalletHistory key={`${viewer}:${props.accountId}:${props.lastCountAt}`} {...props} inline />
  ) : null;
}

export default function BalanceHistoryDrawer(props: BalanceHistoryDrawerProps) {
  return <WalletHistory {...props} />;
}

function WalletHistory({
  accountId,
  accountName,
  currency,
  lastCountAt,
  openingCash,
  countInProgress,
  canExplain = false,
  open = true,
  onOpenChange,
  inline = false,
}: HistoryAccountProps & {
  countInProgress?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  inline?: boolean;
}) {
  const themeClasses = useThemeClasses();
  const secondaryText = themeClasses.isPink
    ? themeClasses.text
    : themeClasses.textMuted;
  const action = cn(
    "flex min-h-11 w-full items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold focus-visible:outline-2 disabled:opacity-50",
    themeClasses.bgSurface,
    themeClasses.border,
    themeClasses.textHighlight,
    themeClasses.bgHover,
  );
  const household = useHouseholdMembers();
  const partner =
    household.data?.members.find((member) => !member.isCurrentUser)
      ?.displayName || "partner";
  const queryClient = useQueryClient();
  const [view, setView] = useState<HistoryView>("all");
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [transaction, setTransaction] =
    useState<WalletTransactionDetail | null>(null);

  const [movement, setMovement] = useState<WalletEvent | null>(null);
  const [older, setOlder] = useState(false);
  const [activeCheck, setActiveCheck] = useState<WalletEvent | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const receiptTrigger = useRef<HTMLButtonElement | null>(null);
  const detailOpen = !!(
    transfer ||
    transaction ||
    activeCheck ||
    draftId ||
    movement
  );
  useEffect(() => {
    if (!inline && !detailOpen && scroller.current)
      scroller.current.scrollTop = offset.current;
  }, [detailOpen, inline]);
  const events = useWalletEvents(
    open ? accountId : undefined,
    view,
    null,
    null,
    older ? null : lastCountAt,
  );
  const days = useMemo(() => {
    const seen = new Set<string>();
    const list: WalletEvent[] = [];
    for (const page of events.data?.pages ?? []) {
      for (const event of page.events) {
        if (seen.has(event.key)) continue;
        seen.add(event.key);
        list.push(event);
      }
    }
    return groupWalletEvents(list, (event) =>
      event.key.startsWith("statement:")
        ? format(parseISO(event.at), "yyyy-MM-dd")
        : event.date,
    );
  }, [events.data]);

  const openDetail = (event: WalletEvent, button: HTMLButtonElement) => {
    offset.current = scroller.current?.scrollTop ?? 0;
    receiptTrigger.current = button;
    if (event.transfer) setTransfer(event.transfer as Transfer);
    else if (event.paidDraft && event.transaction?.is_owner)
      setDraftId(event.transaction.id);
    else if (event.transaction) setTransaction(event.transaction);
    else if (event.check) setActiveCheck(event);
    else setMovement(event);
  };

  const closeDetail = useCallback(() => {
    setMovement(null);
    setTransfer(null);
    setTransaction(null);
    setActiveCheck(null);
    setDraftId(null);
    if (inline) {
      requestAnimationFrame(() => receiptTrigger.current?.focus({ preventScroll: true }));
    }
    if (accountId) {
      void queryClient.invalidateQueries({
        queryKey: walletEventKeys.account(accountId),
      });
    }
  }, [accountId, inline, queryClient]);

  const movementList = (
    <div
      ref={scroller}
      className={inline
        ? "space-y-3"
        : "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"}
    >
      {events.isLoading && days.length === 0 ? (
        <div className="flex justify-center py-12">
          <Loader2
            className={cn("size-6 animate-spin", secondaryText)}
          />
        </div>
      ) : events.isError && days.length === 0 ? (
        <p className="p-4">History unavailable</p>
      ) : days.length === 0 ? (
        <p className={cn("py-12 text-center text-sm", secondaryText)}>
          Nothing yet
        </p>
      ) : (
        days.map((day) => (
          <section
            key={day.date}
            className={cn(
              "overflow-hidden rounded-2xl border",
              themeClasses.border,
              themeClasses.surfaceBg,
            )}
          >
            <div
              className={cn(
                "flex items-baseline justify-between gap-3 border-b px-3 py-2.5",
                themeClasses.border,
              )}
            >
              <p
                className={cn(
                  "text-sm font-semibold",
                  themeClasses.textHighlight,
                )}
              >
                {dayLabel(day.date)}
              </p>
              {day.events.length > 1 &&
                day.total != null &&
                Math.abs(day.total) >= 0.005 && (
                  <p
                    className={cn(
                      "text-xs tabular-nums",
                      secondaryText,
                    )}
                  >
                    {money(day.total, day.events[0].currency)}
                  </p>
                )}
            </div>
            <div>
              {day.events.map((event) => (
                <Row
                  key={event.key}
                  tc={themeClasses}
                  partner={partner}
                  openingCash={openingCash}
                  event={event}
                  onOpen={
                    event.check?.change_type === "cash_observation_undone"
                      ? undefined
                      : event.transfer ||
                    event.transaction ||
                    event.check ||
                    event.key.startsWith("statement:")
                      ? (button) => openDetail(event, button)
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
        ))
      )}
      {!inline && lastCountAt && !older && (
        <button
          type="button"
          className={action}
          onClick={() => setOlder(true)}
        >
          Earlier history
        </button>
      )}
      {events.hasNextPage && (
        <button
          type="button"
          className={action}
          onClick={() => events.fetchNextPage()}
          disabled={events.isFetchingNextPage}
        >
          {events.isFetchingNextPage ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            "Older"
          )}
        </button>
      )}
    </div>
  );

  return (
    <>
      {inline ? (
        <section aria-label="Since count" className="min-w-0 space-y-3">
          <h2 className={cn("text-base font-semibold", themeClasses.textHighlight)}>Since count</h2>
          {movementList}
        </section>
      ) : (
        <Drawer open={open && !detailOpen} onOpenChange={onOpenChange}>
          <DrawerContent
            className={cn(
              "min-h-0 overflow-hidden rounded-t-3xl data-[vaul-drawer-direction=bottom]:max-h-[92dvh] [&>div:first-child]:h-1 [&>div:first-child]:w-11 [&>div:first-child]:bg-current [&>div:first-child]:opacity-35",
              themeClasses.bgPage,
              secondaryText,
              themeClasses.border,
            )}
          >
            <div className="mx-auto w-full max-w-lg flex flex-col min-h-0 flex-1">
              <DrawerHeader className="shrink-0 px-4 pt-2 pb-3">
                <div className="flex items-center justify-between">
                  <DrawerTitle
                    className={cn(
                      "min-w-0 text-left text-lg font-semibold leading-tight",
                      themeClasses.textHighlight,
                    )}
                  >
                    History
                    {accountName && (
                      <span
                        className={cn(
                          "ml-1 text-sm font-normal break-words",
                          secondaryText,
                        )}
                      >
                        · {accountName}
                      </span>
                    )}
                  </DrawerTitle>
                  <DrawerClose asChild>
                    <button
                      type="button"
                      aria-label="Close history"
                      className={cn(
                        "grid size-11 shrink-0 place-items-center rounded-full",
                        themeClasses.text,
                        themeClasses.bgHover,
                      )}
                    >
                      <XIcon className="size-5" />
                    </button>
                  </DrawerClose>
                </div>
                {lastCountAt && !older && (
                  <p className={cn("text-xs text-left", secondaryText)}>
                    {countInProgress ? "Since first count" : "Since last count"}
                  </p>
                )}
                <div
                  role="group"
                  aria-label="History filter"
                  className={cn(
                    "mt-3 grid grid-cols-3 gap-1 rounded-2xl border p-1",
                    themeClasses.surfaceBg,
                    themeClasses.border,
                  )}
                >
                  {VIEWS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={view === v.id}
                      onClick={() => setView(v.id)}
                      className={cn(
                        "min-h-11 min-w-0 rounded-xl border border-transparent text-sm font-medium transition-colors",
                        themeClasses.bgHover,
                        view === v.id && themeClasses.borderActive,
                        view === v.id && themeClasses.bgSurface,
                        view === v.id
                          ? themeClasses.textHighlight
                          : secondaryText,
                      )}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              </DrawerHeader>

              {movementList}
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {movement && (
        <Drawer
          open
          onOpenChange={(value) => {
            if (!value) closeDetail();
          }}
        >
          <DrawerContent
            className={cn(
              "overflow-hidden rounded-t-3xl data-[vaul-drawer-direction=bottom]:max-h-[92dvh] [&>div:first-child]:bg-current [&>div:first-child]:opacity-35",
              themeClasses.bgPage,
              secondaryText,
              themeClasses.border,
            )}
          >
            <div className="mx-auto min-w-0 w-full max-w-md space-y-2 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <DrawerHeader>
                <DrawerTitle
                  className={cn(
                    "break-words text-left",
                    themeClasses.textHighlight,
                  )}
                >
                  {movement.title}
                </DrawerTitle>
              </DrawerHeader>
              <p
                className={cn(
                  "text-2xl font-semibold tabular-nums",
                  themeClasses.textHighlight,
                )}
              >
                {money(movement.amount, movement.currency)}
              </p>
              <p>
                {accountName} &middot; {dayLabel(movement.date)}
              </p>
              <p className={cn("text-sm", secondaryText)}>
                Recorded {format(parseISO(movement.at), "d MMM yyyy, HH:mm")}
              </p>
              <button
                type="button"
                className={cn(
                  action,
                  themeClasses.surfaceBg,
                  "sticky bottom-0",
                )}
                onClick={closeDetail}
              >
                {inline ? "Back" : "Back to History"}
              </button>
            </div>
          </DrawerContent>
        </Drawer>
      )}
      {activeCheck?.check && accountId && (
        <WalletCountReceipt
          open
          accountId={accountId}
          currency={currency}
          checkId={activeCheck.checkId ?? activeCheck.key.slice(2)}
          fallback={{ ...activeCheck.check, date: activeCheck.date }}
          canExplain={canExplain}
          onOpenChange={(value) => {
            if (!value) closeDetail();
          }}
        />
      )}
      {draftId && (
        <DraftsDrawer
          open
          focusId={draftId}
          onOpenChange={(value) => {
            if (!value) closeDetail();
          }}
        />
      )}
      {transfer && (
        <TransferDetailModal transfer={transfer} onClose={closeDetail} />
      )}
      {transaction && (
        <TransactionDetailModal
          transaction={transaction}
          onClose={closeDetail}
          onSave={closeDetail}
          onDelete={closeDetail}
        />
      )}
    </>
  );
}
