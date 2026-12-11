"use client";

import { Trash2Icon, XIcon } from "@/components/icons/FuturisticIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { DebtStatus } from "@/features/debts/types";
import {
  useDebts,
  useDeleteDebt,
  useUnarchiveDebt,
} from "@/features/debts/useDebts";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { CheckCircle2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { toast } from "sonner";

const DebtSettlementModal = dynamic(
  () => import("@/components/expense/DebtSettlementModal"),
  { ssr: false },
);

interface DebtsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function DebtsDrawer({ open, onOpenChange }: DebtsDrawerProps) {
  const themeClasses = useThemeClasses();
  const [activeTab, setActiveTab] = useState<"open" | "archived" | "closed">(
    "open",
  );
  const { data: debts = [], isLoading } = useDebts(activeTab, {
    enabled: open,
  });
  const deleteDebt = useDeleteDebt();
  const unarchiveDebt = useUnarchiveDebt();

  // Settlement modal state
  const [settlementData, setSettlementData] = useState<{
    debtId: string;
    debtorName: string;
    originalAmount: number;
    returnedAmount: number;
    accountId: string;
  } | null>(null);

  const handleDelete = (debtId: string) => {
    deleteDebt.mutate(debtId, {
      onSuccess: () => toast.success("Debt deleted"),
      onError: () => toast.error("Failed to delete debt"),
    });
  };

  const handleUnarchive = (debtId: string) => {
    unarchiveDebt.mutate(debtId, {
      onSuccess: () => toast.success("Debt unarchived"),
      onError: () => toast.error("Failed to unarchive debt"),
    });
  };

  const getStatusBadge = (status: DebtStatus) => {
    switch (status) {
      case "open":
        return (
          <Badge className="bg-orange-500/20 text-orange-400 border-orange-400/30 text-xs">
            Open
          </Badge>
        );
      case "archived":
        return (
          <Badge
            className={cn(
              "text-xs",
              themeClasses.bgSurface,
              themeClasses.text,
              themeClasses.border,
            )}
          >
            Archived
          </Badge>
        );
      case "closed":
        return (
          <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-400/30 text-xs">
            Settled
          </Badge>
        );
    }
  };

  return (
    <>
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className={cn(
            "data-[vaul-drawer-direction=bottom]:max-h-[90dvh] border-t pb-[env(safe-area-inset-bottom)] [&>div:first-child]:bg-current/20",
            themeClasses.textHighlight,
            themeClasses.modalBg,
            themeClasses.border,
          )}
        >
          <DrawerHeader className={cn("border-b pb-3", themeClasses.border)}>
            <div className="flex items-center justify-between">
              <DrawerTitle
                className={cn(
                  "flex items-center gap-2",
                  themeClasses.textHighlight,
                )}
              >
                <span className="text-orange-400">💸</span> Debts
              </DrawerTitle>
              <button
                aria-label="Close"
                onClick={() => onOpenChange(false)}
                className={cn(
                  "grid size-11 place-items-center rounded-xl",
                  themeClasses.text,
                  themeClasses.bgHover,
                )}
              >
                <XIcon className={cn("w-5 h-5", themeClasses.text)} />
              </button>
            </div>

            {/* Tabs */}
            <div
              className={cn(
                "flex gap-1 mt-3 rounded-xl p-1",
                themeClasses.bgSurface,
              )}
            >
              {(["open", "archived", "closed"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={cn(
                    "min-h-11 flex-1 py-2 px-2 rounded-lg text-sm font-medium transition-all",
                    activeTab === tab
                      ? tab === "open"
                        ? "bg-orange-500/20 text-orange-400"
                        : tab === "closed"
                          ? "bg-emerald-500/20 text-emerald-400"
                          : cn(
                              themeClasses.bgSurface,
                              themeClasses.textHighlight,
                            )
                      : cn(themeClasses.text, themeClasses.bgHover),
                  )}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>
          </DrawerHeader>

          <div className="min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3">
            {isLoading ? (
              <div className={cn("text-center py-8", themeClasses.text)}>
                Loading...
              </div>
            ) : debts.length === 0 ? (
              <div className="text-center py-8">
                <div className="text-3xl mb-2">
                  {activeTab === "open" ? (
                    "🎉"
                  ) : activeTab === "archived" ? (
                    "📦"
                  ) : (
                    <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                  )}
                </div>
                <p className={cn("text-sm", themeClasses.text)}>
                  {activeTab === "open"
                    ? "No open debts"
                    : activeTab === "archived"
                      ? "No archived debts"
                      : "No settled debts"}
                </p>
              </div>
            ) : (
              debts.map((debt: any) => {
                const remaining = debt.original_amount - debt.returned_amount;
                const progress =
                  debt.original_amount > 0
                    ? (debt.returned_amount / debt.original_amount) * 100
                    : 0;

                return (
                  <div
                    key={debt.id}
                    className={cn(
                      "p-4 rounded-xl border transition-all",
                      debt.status === "open"
                        ? "bg-orange-500/5 border-orange-400/20"
                        : debt.status === "closed"
                          ? "bg-emerald-500/5 border-emerald-400/20"
                          : cn("bg-bg-medium", themeClasses.border),
                    )}
                  >
                    {/* Top Row */}
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "font-medium truncate",
                              themeClasses.textHighlight,
                            )}
                          >
                            {debt.debtor_name}
                          </span>
                          {getStatusBadge(debt.status)}
                        </div>
                        {debt.notes && (
                          <p
                            className={cn(
                              "text-xs mt-1 truncate",
                              themeClasses.text,
                            )}
                          >
                            {debt.notes}
                          </p>
                        )}
                        <p className={cn("text-xs mt-1", themeClasses.text)}>
                          {format(new Date(debt.created_at), "MMM d, yyyy")}
                        </p>
                      </div>
                      <div className="text-right ml-3">
                        <span
                          className={cn(
                            "text-lg font-bold",
                            debt.status === "closed"
                              ? "text-emerald-400"
                              : "text-orange-400",
                          )}
                        >
                          ${debt.original_amount.toFixed(2)}
                        </span>
                        {debt.returned_amount > 0 &&
                          debt.status !== "closed" && (
                            <p className="text-xs text-emerald-400/70">
                              -${debt.returned_amount.toFixed(2)} returned
                            </p>
                          )}
                      </div>
                    </div>

                    {/* Progress Bar (for open/archived with partial returns) */}
                    {debt.returned_amount > 0 && debt.status !== "closed" && (
                      <div className="mt-3">
                        <div
                          className={cn(
                            "w-full h-1.5 rounded-full overflow-hidden",
                            themeClasses.bgSurface,
                          )}
                        >
                          <div
                            className="h-full bg-gradient-to-r from-orange-500 to-amber-400 rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(progress, 100)}%` }}
                          />
                        </div>
                        <p className={cn("text-xs mt-1", themeClasses.text)}>
                          ${remaining.toFixed(2)} remaining
                        </p>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex gap-2 mt-3">
                      {debt.status === "open" && (
                        <Button
                          onClick={() => {
                            onOpenChange(false);
                            setTimeout(() => {
                              setSettlementData({
                                debtId: debt.id,
                                debtorName: debt.debtor_name,
                                originalAmount: debt.original_amount,
                                returnedAmount: debt.returned_amount,
                                accountId: debt.transaction?.account_id || "",
                              });
                            }, 300);
                          }}
                          size="sm"
                          variant="outline"
                          className="min-h-11 flex-1"
                        >
                          Settle
                        </Button>
                      )}
                      {debt.status === "archived" && (
                        <>
                          <Button
                            onClick={() => handleUnarchive(debt.id)}
                            size="sm"
                            variant="outline"
                            className="min-h-11 flex-1"
                          >
                            Unarchive & Settle
                          </Button>
                        </>
                      )}
                      <Button
                        aria-label="Delete debt"
                        onClick={() => handleDelete(debt.id)}
                        size="sm"
                        variant="ghost"
                        className="size-11"
                      >
                        <Trash2Icon className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Settlement Modal */}
      {settlementData && (
        <DebtSettlementModal
          {...settlementData}
          onClose={() => setSettlementData(null)}
        />
      )}
    </>
  );
}
