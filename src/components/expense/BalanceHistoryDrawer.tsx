"use client";

import TransferDetailModal from "@/components/activity/TransferDetailModal";
import TransactionDetailModal from "@/components/dashboard/TransactionDetailModal";
import { XIcon } from "@/components/icons/FuturisticIcons";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  useWalletEvents,
  walletEventKeys,
  type WalletEvent,
} from "@/features/balance/walletEvents";
import type { Transfer } from "@/features/transfers/hooks";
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

interface BalanceHistoryDrawerProps {
  accountId: string | undefined;
  accountName?: string;
  currency?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function dayLabel(date: string): string {
  const d = parseISO(date);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEE d MMM");
}

function money(amount: number, currency: string, sign = true): string {
  const abs = `${getCurrencySymbol(currency)}${Math.abs(amount).toFixed(2)}`;
  if (!sign || Math.abs(amount) < 0.005) return abs;
  return amount > 0 ? `+${abs}` : `−${abs}`;
}

/** What a row says: plain words, the amount on the right. */
function describe(event: WalletEvent): {
  title: string;
  subtitle: string | null;
  amount: string | null;
} {
  if (event.kind === "check" && event.check) {
    const { check } = event;
    const figure = money(check.counted ?? check.new_balance, event.currency, false);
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
    const household = t.transfer_type === "household" ? " · Household" : "";
    return {
      title: t.description || "Transfer",
      subtitle: other + household,
      amount: money(event.amount, event.currency),
    };
  }
  if (event.transaction) {
    const t = event.transaction;
    const category = t.subcategory ?? t.category;
    return {
      title: t.description || category || "Expense",
      subtitle: t.description ? category : null,
      amount: money(event.amount, event.currency),
    };
  }
  return {
    title: event.title,
    subtitle: event.subtitle,
    amount: money(event.amount, event.currency),
  };
}

function RowIcon({ event }: { event: WalletEvent }) {
  const box = "w-9 h-9 rounded-full flex items-center justify-center shrink-0";
  if (event.kind === "check") {
    return event.check?.is_match || event.check?.change_type === "initial_set" ? (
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
      <div className={cn(box, "bg-cyan-500/15")}>
        {event.direction === "in" ? (
          <ArrowDownLeft className="w-4 h-4 text-cyan-300" />
        ) : (
          <ArrowUpRight className="w-4 h-4 text-cyan-300" />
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
  const color = event.transaction?.category_color || "rgba(255,255,255,0.35)";
  return (
    <div className={cn(box, "bg-white/5")}>
      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
    </div>
  );
}

function Row({ event, onOpen }: { event: WalletEvent; onOpen?: () => void }) {
  const { title, subtitle, amount } = describe(event);
  const content = (
    <>
      <RowIcon event={event} />
      <div className="flex-1 min-w-0">
        <p className="text-sm text-white/90 truncate">{title}</p>
        {subtitle && <p className="text-xs text-white/45 truncate">{subtitle}</p>}
      </div>
      {amount && (
        <p
          className={cn(
            "text-sm font-semibold tabular-nums shrink-0",
            event.amount > 0.005 ? "text-emerald-400" : "text-white/90",
          )}
        >
          {amount}
        </p>
      )}
    </>
  );
  const className = "w-full flex items-center gap-3 px-3 py-2.5 text-left";
  if (!onOpen) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(className, "hover:bg-white/[0.03] active:bg-white/[0.06] transition-colors")}
    >
      {content}
    </button>
  );
}

export default function BalanceHistoryDrawer({
  accountId,
  accountName,
  open,
  onOpenChange,
}: BalanceHistoryDrawerProps) {
  const themeClasses = useThemeClasses();
  const queryClient = useQueryClient();
  const [view, setView] = useState<HistoryView>("all");
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [transaction, setTransaction] =
    useState<WalletTransactionDetail | null>(null);

  // A detail is its own modal: History steps aside while it is open and comes
  // back on the same tab when it closes.
  const returning = useRef(false);
  useEffect(() => {
    if (!open) return;
    if (returning.current) {
      returning.current = false;
      return;
    }
    setView("all");
  }, [open]);

  const events = useWalletEvents(open ? accountId : undefined, view, null, null);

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
    return groupWalletEvents(list);
  }, [events.data]);

  const openDetail = (event: WalletEvent) => {
    if (event.transfer) setTransfer(event.transfer as Transfer);
    else if (event.transaction) setTransaction(event.transaction);
    else return;
    returning.current = true;
    onOpenChange(false);
  };

  const closeDetail = useCallback(() => {
    setTransfer(null);
    setTransaction(null);
    if (accountId) {
      void queryClient.invalidateQueries({
        queryKey: walletEventKeys.account(accountId),
      });
    }
    onOpenChange(true);
  }, [accountId, onOpenChange, queryClient]);

  return (
    <>
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className={cn(
            "max-h-[88vh] rounded-t-2xl",
            themeClasses.surfaceBg,
            themeClasses.border,
          )}
        >
          <div className="mx-auto w-full max-w-lg flex flex-col min-h-0 flex-1">
            <DrawerHeader className="px-4 pb-3">
              <div className="flex items-center justify-between">
                <DrawerTitle className="text-base font-semibold text-white">
                  History
                  {accountName && (
                    <span className="ml-1.5 font-normal text-white/45">· {accountName}</span>
                  )}
                </DrawerTitle>
                <DrawerClose asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8">
                    <XIcon className="w-4 h-4" />
                  </Button>
                </DrawerClose>
              </div>
              <div className="flex gap-1 mt-3 p-1 rounded-xl bg-white/5">
                {VIEWS.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => setView(v.id)}
                    className={cn(
                      "flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors",
                      view === v.id
                        ? "bg-white/10 text-white"
                        : "text-white/45 hover:text-white/70",
                    )}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </DrawerHeader>

            <div className="overflow-y-auto flex-1 px-4 pb-6 space-y-3">
              {events.isLoading && days.length === 0 ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-white/40" />
                </div>
              ) : days.length === 0 ? (
                <p className="text-sm text-center py-12 text-white/40">Nothing yet</p>
              ) : (
                days.map((day) => (
                  <section
                    key={day.date}
                    className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden"
                  >
                    <div className="flex items-center justify-between px-3 pt-2.5 pb-1">
                      <p className="text-xs font-medium text-white/55">
                        {dayLabel(day.date)}
                      </p>
                      {day.events.length > 1 && day.total != null && Math.abs(day.total) >= 0.005 && (
                        <p className="text-xs tabular-nums text-white/40">
                          {money(day.total, day.events[0].currency)}
                        </p>
                      )}
                    </div>
                    <div className="divide-y divide-white/5">
                      {day.events.map((event) => (
                        <Row
                          key={event.key}
                          event={event}
                          onOpen={
                            event.transfer || event.transaction
                              ? () => openDetail(event)
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
              {events.hasNextPage && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full rounded-xl border border-white/10 text-white/60"
                  onClick={() => events.fetchNextPage()}
                  disabled={events.isFetchingNextPage}
                >
                  {events.isFetchingNextPage ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    "Older"
                  )}
                </Button>
              )}
            </div>
          </div>
        </DrawerContent>
      </Drawer>

      {transfer && <TransferDetailModal transfer={transfer} onClose={closeDetail} />}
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
