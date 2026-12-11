"use client";

import {
  ChevronDownIcon,
  ChevronUpIcon,
} from "@/components/icons/FuturisticIcons";
import BlurredAmount from "@/components/ui/BlurredAmount";
import { useDeleteTransfer, useTransfers } from "@/features/transfers/hooks";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { format, isToday, isTomorrow, isYesterday, parseISO } from "date-fns";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import SwipeableItem from "./SwipeableItem";
import TransferDetailModal from "./TransferDetailModal";

type UserFilter = "all" | "mine" | "partner";

type Props = {
  startDate: string;
  endDate: string;
  currentUserId?: string;
  userFilter?: UserFilter;
};

export default function TransferListView({
  startDate,
  endDate,
  currentUserId,
  userFilter = "all",
}: Props) {
  const themeClasses = useThemeClasses();
  const { data: household } = useHouseholdMembers();
  const partnerName =
    household?.members.find((member) => !member.isCurrentUser)?.displayName ||
    "Partner";
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(
    null,
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const { data: rawTransfers = [], isLoading } = useTransfers({
    start: startDate,
    end: endDate,
  });

  const transfers = useMemo(() => {
    if (userFilter === "all") return rawTransfers;
    return rawTransfers.filter((t) =>
      userFilter === "mine" ? t.is_owner : !t.is_owner,
    );
  }, [rawTransfers, userFilter]);

  const isSingleDay = startDate === endDate;

  const dayGroups = useMemo(() => {
    if (isSingleDay) return null;
    const sorted = [...transfers].sort((a, b) => b.date.localeCompare(a.date));
    const map: Record<string, typeof transfers> = {};
    for (const t of sorted) {
      (map[t.date] ??= []).push(t);
    }
    return Object.entries(map).sort(([a], [b]) => b.localeCompare(a));
  }, [transfers, isSingleDay]);

  const allDayKeys = useMemo(
    () => (dayGroups ? dayGroups.map(([k]) => k) : []),
    [dayGroups],
  );
  const allCollapsed =
    allDayKeys.length > 0 && allDayKeys.every((k) => collapsed.has(k));

  const toggleSection = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleAllDays = useCallback(() => {
    setCollapsed(allCollapsed ? new Set() : new Set(allDayKeys));
  }, [allCollapsed, allDayKeys]);

  const deleteMutation = useDeleteTransfer();

  const selectedTransfer = useMemo(() => {
    if (!selectedTransferId) return null;
    return rawTransfers.find((t) => t.id === selectedTransferId) || null;
  }, [selectedTransferId, rawTransfers]);

  const handleDelete = (id: string) => {
    deleteMutation.mutate(id);
  };

  const handleEdit = (id: string) => {
    setSelectedTransferId(id);
  };

  const handleClick = (id: string) => {
    setSelectedTransferId(id);
  };

  if (isLoading && transfers.length === 0) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-[68px] neo-card rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (transfers.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <RefreshCw
          className={cn("mx-auto mb-3 size-12", themeClasses.textMuted)}
        />
        <p className={`text-sm font-medium ${themeClasses.text}`}>
          No transfers
        </p>
      </div>
    );
  }

  const renderTransferRow = (transfer: (typeof transfers)[0]) => {
    const isOwner = transfer.is_owner;
    const isHousehold = transfer.transfer_type === "household";
    const showPeople = isHousehold && (isOwner || transfer.is_recipient);
    const ownColor = themeClasses.isPink ? "text-pink-400" : "text-blue-400";
    const partnerColor = themeClasses.isPink
      ? "text-blue-400"
      : "text-pink-400";

    return (
      <SwipeableItem
        key={transfer.id}
        itemId={transfer.id}
        isOwner={isOwner}
        onEdit={handleEdit}
        onDelete={handleDelete}
        onClick={handleClick}
      >
        <div
          className={cn(
            "min-h-14 rounded-xl border p-3",
            themeClasses.surfaceBg,
            themeClasses.border,
            themeClasses.hoverBgSubtle,
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={cn(
                    "truncate text-sm font-semibold",
                    showPeople
                      ? isOwner
                        ? ownColor
                        : partnerColor
                      : themeClasses.text,
                  )}
                >
                  {showPeople
                    ? isOwner
                      ? "You"
                      : partnerName
                    : transfer.from_account_name}
                </span>
                <ArrowRight
                  className={cn("size-3.5 shrink-0", themeClasses.textMuted)}
                />
                <span
                  className={cn(
                    "truncate text-sm font-semibold",
                    showPeople
                      ? isOwner
                        ? partnerColor
                        : ownColor
                      : themeClasses.text,
                  )}
                >
                  {showPeople
                    ? isOwner
                      ? partnerName
                      : "You"
                    : transfer.to_account_name}
                </span>
              </div>
              {transfer.description && (
                <p
                  className={`text-xs truncate ${themeClasses.textMuted} mt-0.5`}
                >
                  {transfer.description}
                </p>
              )}
              <div
                className={cn(
                  "mt-1 flex flex-wrap items-center gap-x-2 text-xs",
                  themeClasses.textMuted,
                )}
              >
                <span>
                  {format(new Date(transfer.date + "T00:00:00"), "MMM d")}
                </span>
                <span>·</span>
                <span>
                  {transfer.return_of
                    ? "Cash return"
                    : isHousehold
                      ? "Handoff"
                      : "Transfer"}
                </span>
                {transfer.fee_amount > 0 && (
                  <>
                    <span>·</span>
                    <span className={themeClasses.textMuted}>
                      Fee {getCurrencySymbol(transfer.from_account_currency)}
                      {transfer.fee_amount.toFixed(2)}
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="text-right">
              <BlurredAmount blurIntensity="sm">
                <p
                  className={cn(
                    "text-base font-semibold tabular-nums",
                    themeClasses.textHighlight,
                  )}
                >
                  {transfer.amount.toFixed(2)}{" "}
                  {transfer.from_account_currency ?? "USD"}
                </p>
                {transfer.to_amount != null && (
                  <p
                    className={cn(
                      "mt-0.5 text-xs tabular-nums",
                      themeClasses.textMuted,
                    )}
                  >
                    → {transfer.to_amount.toFixed(2)}{" "}
                    {transfer.to_account_currency ?? "USD"}
                  </p>
                )}
              </BlurredAmount>
            </div>
          </div>
        </div>
      </SwipeableItem>
    );
  };

  return (
    <>
      <div className="space-y-3">
        {dayGroups && dayGroups.length > 1 ? (
          <>
            <button
              onClick={toggleAllDays}
              className={cn(
                "flex items-center gap-1.5 px-2 py-1 rounded-lg min-h-11 text-xs font-medium transition-colors ml-auto",
                themeClasses.textMuted,
                themeClasses.hoverBgSubtle,
              )}
            >
              {allCollapsed ? (
                <>
                  <ChevronDownIcon className="w-3 h-3" />
                  Expand all
                </>
              ) : (
                <>
                  <ChevronUpIcon className="w-3 h-3" />
                  Collapse all
                </>
              )}
            </button>
            {dayGroups.map(([dayKey, dayTransfers]) => {
              const dayDate = parseISO(dayKey);
              let dayLabel: string;
              if (isToday(dayDate)) dayLabel = "Today";
              else if (isYesterday(dayDate)) dayLabel = "Yesterday";
              else if (isTomorrow(dayDate)) dayLabel = "Tomorrow";
              else dayLabel = format(dayDate, "EEE, MMM d");
              // One total per day only when every row is in one currency;
              // mixed-currency days show none (BUD-96).
              const dayCurrencies = new Set(
                dayTransfers.map((t) => t.from_account_currency ?? "USD"),
              );
              const dayCurrency =
                dayCurrencies.size === 1 ? [...dayCurrencies][0] : null;
              const dayTotal = dayTransfers.reduce((s, t) => s + t.amount, 0);
              const isDayCollapsed = collapsed.has(dayKey);
              return (
                <div key={dayKey}>
                  <button
                    onClick={() => toggleSection(dayKey)}
                    className="flex min-h-11 items-center gap-2 w-full px-1 py-1.5"
                  >
                    <span
                      className={cn(
                        "text-[11px] font-semibold uppercase tracking-wider",
                        isToday(dayDate)
                          ? themeClasses.textActive
                          : themeClasses.textMuted,
                      )}
                    >
                      {dayLabel}
                    </span>
                    <span
                      className={`text-[10px] ${themeClasses.textMuted} opacity-50`}
                    >
                      {dayTransfers.length}
                    </span>
                    <div
                      className={`flex-1 h-px ${themeClasses.textMuted} opacity-10 bg-current`}
                    />
                    {dayCurrency && (
                      <BlurredAmount blurIntensity="sm">
                        <span
                          className={cn(
                            "text-xs font-medium tabular-nums",
                            themeClasses.textHighlight,
                          )}
                        >
                          {getCurrencySymbol(dayCurrency)}
                          {dayTotal.toFixed(2)}
                        </span>
                      </BlurredAmount>
                    )}
                    {isDayCollapsed ? (
                      <ChevronDownIcon
                        className={`w-3 h-3 ${themeClasses.textMuted} opacity-50`}
                        size={12}
                      />
                    ) : (
                      <ChevronUpIcon
                        className={`w-3 h-3 ${themeClasses.textMuted} opacity-50`}
                        size={12}
                      />
                    )}
                  </button>
                  {!isDayCollapsed && (
                    <div className="space-y-2">
                      {dayTransfers.map(renderTransferRow)}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        ) : (
          <div className="space-y-2">{transfers.map(renderTransferRow)}</div>
        )}
      </div>

      {/* Transfer Detail Modal */}
      {selectedTransfer && (
        <TransferDetailModal
          transfer={selectedTransfer}
          onClose={() => setSelectedTransferId(null)}
          currentUserId={currentUserId}
        />
      )}
    </>
  );
}
