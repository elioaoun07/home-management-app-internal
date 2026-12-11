"use client";

import { XIcon } from "@/components/icons/FuturisticIcons";

import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useUser } from "@/contexts/UserContext";
import { useSyncSafe } from "@/contexts/SyncContext";
import { useAccounts } from "@/features/accounts/hooks";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import type { OfflineOperation } from "@/lib/offlineQueue";
import { cn } from "@/lib/utils";
import type { Account } from "@/types/domain";
import PendingPurchaseReview from "./PendingPurchaseReview";
import { ToastIcons } from "@/lib/toastIcons";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  MessageCircle,
  CheckSquare,
  Pin,
  RefreshCw,
  Trash2,
  Wallet,
  WifiOff,
} from "lucide-react";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

interface OfflinePendingDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// Queued ops span every feature (transactions, shopping list, ...), so a
// pending transaction's currency has to be resolved from its own
// account_id — not assumed to match whichever account is on screen.
function currencySymbolForOp(
  op: Pick<OfflineOperation, "body">,
  accounts: Account[],
): string {
  const accountId = op.body?.account_id;
  const account =
    typeof accountId === "string"
      ? accounts.find((a) => a.id === accountId)
      : undefined;
  return getCurrencySymbol(account?.currency);
}

export default function OfflinePendingDrawer({
  open,
  onOpenChange,
}: OfflinePendingDrawerProps) {
  const themeClasses = useThemeClasses();
  const secondaryText = themeClasses.isPink
    ? themeClasses.text
    : themeClasses.textMuted;
  const sync = useSyncSafe();
  const viewer = useUser()?.id;
  const { data: accounts = [] } = useAccounts();
  const canSeeEvidence = (op: OfflineOperation) =>
    !!viewer &&
    (op.feature !== "transaction" ||
      op.body.actor_id === viewer ||
      (!op.body.actor_id &&
        accounts.some(
          (a) =>
            a.id === op.body.account_id && a.user_id === viewer && !a.is_public,
        )));
  const pendingOps = (sync?.offlinePendingOps ?? []).filter(
    (op) => !!viewer && (!op.body.actor_id || op.body.actor_id === viewer),
  );
  const [reviewing, setReviewing] = useState<OfflineOperation | null>(null);
  const [dismiss, setDismiss] = useState<OfflineOperation[] | null>(null);
  const [message, setMessage] = useState("");
  const action = cn(
    "inline-flex min-h-11 items-center justify-center rounded-xl border px-3 text-sm font-semibold focus-visible:outline-2 disabled:opacity-50",
    themeClasses.textHighlight,
    themeClasses.border,
    themeClasses.bgHover,
  );
  const dismissLocal = useCallback(
    async (ops: OfflineOperation[]) => {
      if (!sync) return;
      const removed: OfflineOperation[] = [];
      try {
        for (const op of ops) {
          await sync.removeOfflineOperation(op.id);
          removed.push(op);
        }
        setDismiss(null);
      } catch {
        setMessage("Some local requests are still pending");
      }
      if (!removed.length) return;
      toast.success(
        removed.length === 1
          ? "Local request dismissed"
          : "Local requests dismissed",
        {
          icon: ToastIcons.update,
          duration: 4000,
          action: {
            label: "Undo",
            onClick: async () => {
              try {
                for (const op of removed)
                  await sync.queueOperation({
                    ...op,
                    reviewRequired:
                      op.feature === "transaction" || op.reviewRequired,
                  });
              } catch {
                setMessage("Could not restore local request");
              }
            },
          },
        },
      );
    },
    [sync],
  );
  if (reviewing && viewer)
    return (
      <PendingPurchaseReview
        key={reviewing.id}
        op={reviewing}
        viewer={viewer}
        currency={
          accounts.find((a) => a.id === reviewing.body.account_id)?.currency
        }
        onClose={() => setReviewing(null)}
        onResolve={async () => {
          if (sync) {
            await sync.removeOfflineOperation(reviewing.id);
            setReviewing(null);
          }
        }}
      />
    );
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        className={cn(
          "min-h-0 overflow-hidden rounded-t-3xl border-t data-[vaul-drawer-direction=bottom]:max-h-[92dvh] [&>div:first-child]:h-1 [&>div:first-child]:w-11 [&>div:first-child]:bg-current [&>div:first-child]:opacity-35",
          themeClasses.bgPage,
          secondaryText,
          themeClasses.border,
        )}
      >
        <DrawerHeader
          className={cn(
            "mx-auto w-full max-w-lg shrink-0 border-b px-4 py-2",
            themeClasses.border,
          )}
        >
          <div className="flex items-center justify-between">
            <DrawerTitle
              className={cn(
                "flex min-w-0 items-center gap-2 text-left text-lg font-semibold",
                themeClasses.textHighlight,
              )}
            >
              <WifiOff className={cn("size-4 shrink-0", themeClasses.text)} />
              Pending sync
            </DrawerTitle>
            <div className="flex items-center gap-1">
              {pendingOps.length > 1 && pendingOps.every(canSeeEvidence) && (
                <button
                  type="button"
                  className={action}
                  onClick={() => setDismiss(pendingOps)}
                >
                  Dismiss all
                </button>
              )}
              <button
                onClick={() => onOpenChange(false)}
                aria-label="Close pending sync"
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-full",
                  themeClasses.text,
                  themeClasses.bgHover,
                )}
              >
                <XIcon className="size-5" />
              </button>
            </div>
          </div>
          {message && <p role="alert">{message}</p>}
          {dismiss && (
            <div className="space-y-2">
              <p>Dismiss from this phone? Wallet history stays saved.</p>
              <button
                type="button"
                className={action}
                onClick={() => void dismissLocal(dismiss)}
              >
                Dismiss local request
              </button>
              <button
                type="button"
                className={cn(action, "ml-2")}
                onClick={() => setDismiss(null)}
              >
                Keep
              </button>
            </div>
          )}
        </DrawerHeader>

        <div className="mx-auto min-h-0 w-full max-w-lg space-y-3 overflow-y-auto overscroll-contain px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {pendingOps.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mb-2" />
              <p className={cn("text-sm", secondaryText)}>
                No pending operations
              </p>
            </div>
          ) : (
            <AnimatePresence mode="popLayout">
              {pendingOps.map((op) => (
                <motion.div
                  key={op.id}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className={cn(
                    "rounded-2xl border p-3",
                    themeClasses.surfaceBg,
                    themeClasses.border,
                  )}
                >
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
                    <div className="mt-0.5">{getFeatureIcon(op.feature)}</div>
                    <div className="flex-1 min-w-0">
                      <p
                        className={cn(
                          "break-words text-sm font-medium leading-snug",
                          themeClasses.textHighlight,
                        )}
                      >
                        {!canSeeEvidence(op)
                          ? "Unidentified purchase"
                          : op.metadata?.label ||
                            `${op.operation} ${op.feature}`}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Clock className={cn("size-3", secondaryText)} />
                        <span className={cn("text-xs", secondaryText)}>
                          {formatTimeAgo(new Date(op.createdAt))}
                        </span>
                        {canSeeEvidence(op) &&
                          typeof op.body?.amount === "number" && (
                            <span
                              className={cn(
                                "text-sm font-semibold tabular-nums",
                                themeClasses.textHighlight,
                              )}
                            >
                              {currencySymbolForOp(op, accounts)}
                              {(op.body.amount as number).toFixed(2)}
                            </span>
                          )}
                      </div>
                      {canSeeEvidence(op) &&
                        typeof op.body?.description === "string" &&
                        op.body.description &&
                        op.body.description !== op.metadata?.label && (
                          <p
                            className={cn(
                              "mt-1 break-words text-sm",
                              secondaryText,
                            )}
                          >
                            {op.body.description}
                          </p>
                        )}
                    </div>
                    <div
                      className={cn(
                        "col-span-2 flex flex-wrap justify-end gap-2 border-t pt-2",
                        themeClasses.border,
                      )}
                    >
                      {viewer &&
                        op.feature === "transaction" &&
                        op.operation === "create" &&
                        op.endpoint === "/api/transactions" && (
                          <button
                            type="button"
                            className={cn(action, themeClasses.bgSurface)}
                            onClick={() => setReviewing(op)}
                          >
                            Review
                          </button>
                        )}
                      <button
                        disabled={!canSeeEvidence(op)}
                        onClick={() => setDismiss([op])}
                        className={cn(action, "w-11 px-0")}
                        title="Dismiss local request"
                        aria-label="Dismiss local request"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function getFeatureIcon(feature: string): ReactNode {
  switch (feature) {
    case "transaction":
      return <Wallet className="w-4 h-4 text-emerald-400" />;
    case "item":
      return <ClipboardList className="w-4 h-4 text-gray-400" />;
    case "hub-message":
      return <MessageCircle className="w-4 h-4 text-blue-400" />;
    case "subtask":
      return <CheckSquare className="w-4 h-4 text-emerald-400" />;
    case "recurring":
      return <RefreshCw className="w-4 h-4 text-blue-400" />;
    default:
      return <Pin className="w-4 h-4 text-blue-400" />;
  }
}

function formatTimeAgo(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

  if (seconds < 5) return "Just now";
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  return date.toLocaleDateString();
}
