"use client";
import { WalletSourceLink } from "@/components/hub/WalletSourceLink";
import {
  WalletExpenseLinks,
  type RelatedWalletReceipt,
} from "@/components/expense/WalletExpenseLinks";

import {
  BillIcon,
  SaveIcon,
  ScanIcon,
  Trash2Icon,
  XIcon,
} from "@/components/icons/FuturisticIcons";
import BlurredAmount from "@/components/ui/BlurredAmount";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { useMyAccounts } from "@/features/accounts/hooks";
import { useCategories } from "@/features/categories/useCategoriesQuery";
import { useTaggableTrips } from "@/features/trips/hooks";
import {
  useDeleteTransaction,
  useUpdateTransaction,
  useSetTransactionSplit,
} from "@/features/transactions/useDashboardTransactions";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { isToday, isYesterday, yyyyMmDd } from "@/lib/utils/date";
import { canRemoveSplit } from "@/lib/utils/splitBill";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const ReceiptSheet = dynamic(
  () => import("@/components/expense/ReceiptSheet"),
  { ssr: false },
);
const WalletCountReceipt = dynamic(
  () => import("@/components/expense/WalletCountReceipt"),
  { ssr: false },
);
const TransferDetailModal = dynamic(
  () => import("@/components/activity/TransferDetailModal"),
  { ssr: false },
);

type EditField =
  | "date"
  | "account"
  | "category"
  | "subcategory"
  | "trip"
  | null;

type Transaction = {
  id: string;
  date: string;
  category: string | null;
  subcategory: string | null;
  amount: number;
  description: string | null;
  account_id: string;
  inserted_at: string;
  account_name?: string;
  user_theme?: string;
  user_id?: string;
  is_owner?: boolean;
  is_private?: boolean;
  is_masked?: boolean;
  receipt_url?: string | null;
  trip_id?: string | null;
  split_requested?: boolean;
  split_completed_at?: string | null;
  collaborator_id?: string | null;
};

type Props = {
  transaction: Transaction;
  onClose: () => void;
  onSave: () => void;
  onDelete: () => void;
  currentUserId?: string;
};

export default function TransactionDetailModal({
  transaction,
  onClose,
  onSave,
  onDelete,
  currentUserId,
}: Props) {
  const themeClasses = useThemeClasses();
  const [isClosing, setIsClosing] = useState(false);
  const [related, setRelated] = useState<RelatedWalletReceipt | null>(null);
  const [editingField, setEditingField] = useState<EditField>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const row = cn(
    "flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-xl px-3 py-2 text-left",
    themeClasses.surfaceBg,
    themeClasses.text,
    themeClasses.hoverBgSubtle,
  );
  const options = cn(
    "mt-2 grid min-w-0 grid-cols-1 gap-2 rounded-xl border p-2 sm:grid-cols-2",
    themeClasses.border,
    themeClasses.bgPage,
  );
  const option = (selected: boolean) =>
    cn(
      "min-h-11 min-w-0 break-words rounded-lg border px-3 py-2 text-left text-sm font-medium",
      selected
        ? [
            themeClasses.borderActive,
            themeClasses.bgSurface,
            themeClasses.textHighlight,
          ]
        : [
            themeClasses.border,
            themeClasses.surfaceBg,
            themeClasses.text,
            themeClasses.hoverBgSubtle,
          ],
    );
  const [showReceiptSheet, setShowReceiptSheet] = useState(false);
  const [receiptPath, setReceiptPath] = useState<string | null>(
    transaction.receipt_url ?? null,
  );
  const [receiptThumbUrl, setReceiptThumbUrl] = useState<string | null>(null);

  // Generate a signed URL for thumbnail preview via server route (bypasses Storage RLS)
  useEffect(() => {
    if (!receiptPath) {
      setReceiptThumbUrl(null);
      return;
    }
    fetch(`/api/receipts/signed-url?path=${encodeURIComponent(receiptPath)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setReceiptThumbUrl(json?.signedUrl ?? null));
  }, [receiptPath]);

  // Helper to format date display
  const humanDate = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    if (isToday(d)) return "Today";
    if (isYesterday(d)) return "Yesterday";
    return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
  };

  // Animated close handler
  const handleClose = useCallback(() => {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
    }, 250); // Match the close animation duration
  }, [onClose]);

  // Check if current user owns this transaction
  const isOwner =
    transaction.is_owner ??
    (!currentUserId ||
      !transaction.user_id ||
      transaction.user_id === currentUserId);

  // The partner's private transaction: the amount is shown blurred and the
  // details are withheld (already redacted server-side). Always hidden,
  // regardless of the global privacy toggle.
  const isMasked = transaction.is_masked === true;

  const deleteMutation = useDeleteTransaction();
  const updateMutation = useUpdateTransaction();
  const splitMutation = useSetTransactionSplit();

  const [formData, setFormData] = useState({
    date: transaction.date,
    amount: transaction.amount.toString(),
    description: transaction.description || "",
    account_id: transaction.account_id,
    category_id: "",
    subcategory_id: "",
    trip_id: transaction.trip_id ?? "",
  });
  const { data: taggableTrips = [] } = useTaggableTrips(transaction.trip_id);
  const [selectedAccount, setSelectedAccount] = useState<string | undefined>(
    transaction.account_id,
  );

  const handleSave = () => {
    // Close modal with animation, then trigger mutation
    setIsClosing(true);
    setTimeout(() => {
      onClose();
      // Optimistic update - mutation hook handles cache updates
      updateMutation.mutate(
        {
          id: transaction.id,
          date: formData.date,
          amount: parseFloat(formData.amount),
          description: formData.description,
          account_id: formData.account_id,
          category_id: formData.category_id || null,
          subcategory_id: formData.subcategory_id || null,
          // Only sent when changed, so an unrelated edit never re-validates the tag.
          ...(formData.trip_id !== (transaction.trip_id ?? "")
            ? { trip_id: formData.trip_id || null }
            : {}),
        },
        {
          onSuccess: () => {
            onSave();
          },
        },
      );
    }, 200);
  };

  const handleDelete = () => {
    if (!confirm("Delete this transaction?")) return;

    // Close modal with animation, then trigger mutation
    setIsClosing(true);
    setTimeout(() => {
      onClose();
      // Optimistic delete - mutation hook handles cache updates
      deleteMutation.mutate(transaction.id, {
        onSuccess: () => {
          onDelete();
        },
      });
    }, 200);
  };

  // Load accounts and categories
  const { data: accounts } = useMyAccounts();
  const { data: categories } = useCategories(selectedAccount ?? undefined);

  // Build category lists (support DB-flat and default nested shapes)
  const topCategories: Array<{
    id: string;
    name: string;
    sub: Array<{ id: string; name: string }>;
  }> = [];
  if (categories && Array.isArray(categories)) {
    const anyHasParent = (categories as any[]).some((c) =>
      Object.prototype.hasOwnProperty.call(c, "parent_id"),
    );
    if (anyHasParent) {
      // DB-flat shape: group by parent_id
      const byId: Record<string, any> = {};
      for (const c of categories as any[]) byId[c.id] = c;
      const parents = (categories as any[]).filter((c) => !c.parent_id);
      for (const p of parents) {
        const subs = (categories as any[]).filter((s) => s.parent_id === p.id);
        topCategories.push({
          id: p.id,
          name: p.name,
          sub: subs.map((s) => ({ id: s.id, name: s.name })),
        });
      }
    } else {
      // Default nested shape
      for (const c of categories as any[]) {
        topCategories.push({
          id: c.id,
          name: c.name,
          sub: (c.subcategories || []).map((s: any) => ({
            id: s.id,
            name: s.name,
          })),
        });
      }
    }
  }

  // When categories/account load, try to map the current transaction names to ids
  // Use effect to pre-select category/subcategory when possible
  useEffect(() => {
    if (!categories) return;
    if (transaction.category) {
      const found = (categories as any[]).find(
        (c) => c.name === transaction.category || c.id === transaction.category,
      );
      if (found) {
        setFormData((prev) => ({ ...prev, category_id: found.id }));
        if (transaction.subcategory) {
          // try nested
          const subFound = (found.subcategories || []).find(
            (s: any) =>
              s.name === transaction.subcategory ||
              s.id === transaction.subcategory,
          );
          if (subFound)
            setFormData((prev) => ({ ...prev, subcategory_id: subFound.id }));
          else {
            // try flat children
            const child = (categories as any[]).find(
              (c) =>
                c.parent_id === found.id &&
                (c.name === transaction.subcategory ||
                  c.id === transaction.subcategory),
            );
            if (child)
              setFormData((prev) => ({ ...prev, subcategory_id: child.id }));
          }
        }
      }
    }
    // map account id
    if (transaction.account_id) {
      setFormData((prev) => ({ ...prev, account_id: transaction.account_id }));
      setSelectedAccount(transaction.account_id);
    }
  }, [categories, transaction]);

  // Use portal to render modal at document.body level, escaping any scroll containers
  if (typeof document === "undefined") return null;
  if (related && "count" in related)
    return (
      <WalletCountReceipt
        open
        canExplain
        accountId={related.count.account_id}
        checkId={related.count.id}
        currency={related.count.currency}
        onOpenChange={(open) => {
          if (!open) setRelated(null);
        }}
      />
    );
  if (related && "transfer" in related)
    return (
      <TransferDetailModal
        transfer={related.transfer}
        currentUserId={currentUserId}
        onClose={() => setRelated(null)}
      />
    );

  if (showReceiptSheet)
    return (
      <ReceiptSheet
        open
        onClose={() => setShowReceiptSheet(false)}
        transactionId={isOwner ? transaction.id : undefined}
        currentReceiptPath={receiptPath}
        onUploaded={(path) => {
          setReceiptPath(path);
          setShowReceiptSheet(false);
        }}
        onRemoved={() => {
          setReceiptPath(null);
          setReceiptThumbUrl(null);
          setShowReceiptSheet(false);
        }}
      />
    );

  return createPortal(
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogPrimitive.Overlay className="fixed inset-0 z-[9999] bg-black/50" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeRef.current?.focus({ preventScroll: true });
        }}
        className={cn(
          "fixed inset-x-0 bottom-0 z-[10000] mx-auto flex max-h-[92dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-3xl border-t shadow-lg sm:max-w-lg",
          themeClasses.bgPage,
          themeClasses.border,
          themeClasses.text,
        )}
        style={{
          animation: isClosing
            ? "modalSlideDown 0.25s ease-in forwards"
            : "modalSlideUp 0.25s ease-out forwards",
        }}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-2 pb-2">
          <DialogPrimitive.Title
            className={cn("text-xl font-semibold", themeClasses.text)}
          >
            {isOwner ? "Transaction Details" : "View Transaction"}
          </DialogPrimitive.Title>
          <button
            ref={closeRef}
            type="button"
            onClick={handleClose}
            aria-label="Close expense receipt"
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-xl focus-visible:outline-none",
              themeClasses.surfaceBg,
              themeClasses.textMuted,
              themeClasses.hoverBgSubtle,
              themeClasses.buttonFocus,
            )}
          >
            <XIcon className="size-5" aria-hidden />
          </button>
        </header>

        {/* Content */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Amount - Big & Central */}
          <div className="text-center py-3">
            {isOwner ? (
              <div
                className={cn(
                  "inline-flex max-w-full items-center gap-2 rounded-2xl border px-4",
                  themeClasses.formControlBg,
                )}
              >
                <span
                  className={cn(
                    "shrink-0 text-2xl font-semibold",
                    themeClasses.textHighlight,
                  )}
                >
                  $
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  aria-label="Expense amount"
                  value={formData.amount}
                  onChange={(e) =>
                    setFormData({ ...formData, amount: e.target.value })
                  }
                  className={cn(
                    "h-14 w-36 max-w-full border-0 bg-transparent p-0 text-center text-3xl font-semibold tabular-nums shadow-none md:text-3xl",
                    themeClasses.text,
                  )}
                />
              </div>
            ) : (
              <p
                className={cn(
                  "text-4xl font-semibold tabular-nums",
                  themeClasses.textHighlight,
                )}
              >
                {isMasked ? (
                  <span
                    className="blur-[10px] select-none"
                    aria-hidden="true"
                    title="Private — hidden"
                  >
                    ${transaction.amount.toFixed(2)}
                  </span>
                ) : (
                  <BlurredAmount>
                    ${transaction.amount.toFixed(2)}
                  </BlurredAmount>
                )}
              </p>
            )}
            {isMasked && (
              <p
                className={cn(
                  "mx-auto mt-1 max-w-xs text-center text-sm",
                  themeClasses.textMuted,
                )}
              >
                Your partner marked this private. The amount is included in your
                shared totals, but the details are hidden.
              </p>
            )}
          </div>

          {/* Compact Fields */}
          <div className="space-y-2">
            {/* Date Row - Tap to expand inline calendar */}
            <div>
              <button
                onClick={() =>
                  isOwner &&
                  setEditingField(editingField === "date" ? null : "date")
                }
                disabled={!isOwner}
                aria-expanded={isOwner ? editingField === "date" : undefined}
                className={row}
              >
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Date
                </span>
                <div className="flex min-w-0 items-center gap-2 break-words text-right">
                  <span className={`text-sm font-medium ${themeClasses.text}`}>
                    {humanDate(formData.date)}
                  </span>
                  {isOwner && (
                    <span
                      className={`${themeClasses.textMuted} transition-transform ${editingField === "date" ? "rotate-90" : ""}`}
                    >
                      ›
                    </span>
                  )}
                </div>
              </button>
              {editingField === "date" && (
                <div
                  className={cn(
                    "mt-2 rounded-xl border p-1",
                    themeClasses.formControlBg,
                  )}
                >
                  <Calendar
                    mode="single"
                    selected={new Date(formData.date + "T00:00:00")}
                    onSelect={(d) => {
                      if (d) {
                        setFormData({ ...formData, date: yyyyMmDd(d) });
                        setEditingField(null);
                      }
                    }}
                    className={cn(
                      "mx-auto max-w-full rounded-lg p-0 [--cell-size:clamp(2rem,calc((100vw-2.75rem)/7),2.75rem)]",
                      themeClasses.bgPage,
                    )}
                  />
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      className={cn(option(false), "flex-1 text-center")}
                      onClick={() => {
                        setFormData({
                          ...formData,
                          date: yyyyMmDd(new Date()),
                        });
                        setEditingField(null);
                      }}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      className={cn(option(false), "flex-1 text-center")}
                      onClick={() => {
                        const y = new Date();
                        y.setDate(y.getDate() - 1);
                        setFormData({ ...formData, date: yyyyMmDd(y) });
                        setEditingField(null);
                      }}
                    >
                      Yesterday
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Account Row - Tap to expand */}
            <div>
              <button
                onClick={() =>
                  isOwner &&
                  setEditingField(editingField === "account" ? null : "account")
                }
                disabled={!isOwner}
                aria-expanded={isOwner ? editingField === "account" : undefined}
                className={row}
              >
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Account
                </span>
                <div className="flex min-w-0 items-center gap-2 break-words text-right">
                  <span className={`text-sm font-medium ${themeClasses.text}`}>
                    {accounts?.find((a: any) => a.id === formData.account_id)
                      ?.name || "—"}
                  </span>
                  {isOwner && (
                    <span
                      className={`${themeClasses.textMuted} transition-transform ${editingField === "account" ? "rotate-90" : ""}`}
                    >
                      ›
                    </span>
                  )}
                </div>
              </button>
              {editingField === "account" && (
                <div className={options}>
                  {(accounts || []).map((a: any) => (
                    <button
                      key={a.id}
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          account_id: a.id,
                          category_id: "",
                          subcategory_id: "",
                        }));
                        setSelectedAccount(a.id);
                        setEditingField(null);
                      }}
                      className={option(formData.account_id === a.id)}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Trip Row - Tap to expand */}
            {(taggableTrips.length > 0 || formData.trip_id) && (
              <div>
                <button
                  onClick={() =>
                    isOwner &&
                    setEditingField(editingField === "trip" ? null : "trip")
                  }
                  disabled={!isOwner}
                  aria-expanded={isOwner ? editingField === "trip" : undefined}
                  className={row}
                >
                  <span className={`text-sm ${themeClasses.textMuted}`}>
                    Trip
                  </span>
                  <div className="flex min-w-0 items-center gap-2 break-words text-right">
                    <span
                      className={`text-sm font-medium ${themeClasses.text}`}
                    >
                      {taggableTrips.find((t) => t.id === formData.trip_id)
                        ?.name || "—"}
                    </span>
                    {isOwner && (
                      <span
                        className={`${themeClasses.textMuted} transition-transform ${editingField === "trip" ? "rotate-90" : ""}`}
                      >
                        ›
                      </span>
                    )}
                  </div>
                </button>
                {editingField === "trip" && (
                  <div className={options}>
                    {taggableTrips.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, trip_id: t.id }));
                          setEditingField(null);
                        }}
                        className={option(formData.trip_id === t.id)}
                      >
                        {t.name}
                      </button>
                    ))}
                    {formData.trip_id && (
                      <button
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, trip_id: "" }));
                          setEditingField(null);
                        }}
                        className={option(false)}
                      >
                        None
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Category Row - Tap to expand */}
            <div>
              <button
                onClick={() =>
                  isOwner &&
                  setEditingField(
                    editingField === "category" ? null : "category",
                  )
                }
                disabled={!isOwner}
                aria-expanded={
                  isOwner ? editingField === "category" : undefined
                }
                className={row}
              >
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Category
                </span>
                <div className="flex min-w-0 items-center gap-2 break-words text-right">
                  <span className={`text-sm font-medium ${themeClasses.text}`}>
                    {topCategories.find((c) => c.id === formData.category_id)
                      ?.name ||
                      transaction.category ||
                      "—"}
                  </span>
                  {isOwner && (
                    <span
                      className={`${themeClasses.textMuted} transition-transform ${editingField === "category" ? "rotate-90" : ""}`}
                    >
                      ›
                    </span>
                  )}
                </div>
              </button>
              {editingField === "category" && (
                <div className={options}>
                  {topCategories.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          category_id: c.id,
                          subcategory_id: "",
                        }));
                        setEditingField(c.sub?.length ? "subcategory" : null);
                      }}
                      className={option(formData.category_id === c.id)}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Subcategory Row - Only if category has subs */}
            {(() => {
              const sel = topCategories.find(
                (tc) => tc.id === formData.category_id,
              );
              if (!sel?.sub?.length) return null;
              return (
                <div>
                  <button
                    onClick={() =>
                      isOwner &&
                      setEditingField(
                        editingField === "subcategory" ? null : "subcategory",
                      )
                    }
                    disabled={!isOwner}
                    aria-expanded={
                      isOwner ? editingField === "subcategory" : undefined
                    }
                    className={row}
                  >
                    <span className={`text-sm ${themeClasses.textMuted}`}>
                      Subcategory
                    </span>
                    <div className="flex min-w-0 items-center gap-2 break-words text-right">
                      <span
                        className={`text-sm font-medium ${themeClasses.text}`}
                      >
                        {sel.sub.find((s) => s.id === formData.subcategory_id)
                          ?.name ||
                          transaction.subcategory ||
                          "—"}
                      </span>
                      {isOwner && (
                        <span
                          className={`${themeClasses.textMuted} transition-transform ${editingField === "subcategory" ? "rotate-90" : ""}`}
                        >
                          ›
                        </span>
                      )}
                    </div>
                  </button>
                  {editingField === "subcategory" && (
                    <div className={options}>
                      {sel.sub.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            setFormData((prev) => ({
                              ...prev,
                              subcategory_id: s.id,
                            }));
                            setEditingField(null);
                          }}
                          className={option(formData.subcategory_id === s.id)}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Note Row - Inline editable */}
            {isOwner ? (
              <div className={cn("rounded-xl", themeClasses.surfaceBg)}>
                <input
                  type="text"
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  aria-label="Expense note"
                  placeholder="Add note"
                  className={cn(
                    "min-h-11 w-full rounded-xl bg-transparent px-3 text-base",
                    themeClasses.text,
                    themeClasses.placeholder,
                  )}
                />
              </div>
            ) : transaction.description ? (
              <div className={row}>
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Note
                </span>
                <span className={`text-sm ${themeClasses.text}`}>
                  {transaction.description}
                </span>
              </div>
            ) : null}

            {/* Owners can also request a split on an existing transaction. */}
            {!isMasked && (isOwner || transaction.split_requested) && (
              <label className={row}>
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Split
                </span>
                <input
                  type="checkbox"
                  checked={transaction.split_requested === true}
                  disabled={
                    !isOwner ||
                    !!transaction.split_completed_at ||
                    splitMutation.isPending ||
                    (transaction.split_requested === true &&
                      !canRemoveSplit({ ...transaction, is_owner: isOwner }))
                  }
                  onChange={(event) => {
                    splitMutation.mutate(
                      {
                        id: transaction.id,
                        split_requested: event.target.checked,
                        ...(transaction.collaborator_id
                          ? { collaborator_id: transaction.collaborator_id }
                          : {}),
                      },
                      {
                        onSuccess: () => {
                          onSave();
                          handleClose();
                        },
                      },
                    );
                  }}
                  className="size-5 shrink-0 accent-[var(--neo-cyan)] disabled:opacity-50"
                />
              </label>
            )}

            <WalletSourceLink transactionId={transaction.id} />
            {isOwner && !isMasked && (
              <WalletExpenseLinks
                id={transaction.id}
                accountId={transaction.account_id}
                onOpen={setRelated}
              />
            )}
            {/* Receipt row */}
            <div>
              <button onClick={() => setShowReceiptSheet(true)} className={row}>
                <span
                  className={`text-sm ${themeClasses.textMuted} flex items-center gap-1.5`}
                >
                  <BillIcon className="w-3.5 h-3.5" />
                  Receipt
                </span>
                {receiptThumbUrl ? (
                  <div className="flex min-w-0 items-center gap-2 break-words text-right">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={receiptThumbUrl}
                      alt="Receipt thumbnail"
                      className={cn(
                        "h-8 w-14 rounded-md border object-cover",
                        themeClasses.border,
                      )}
                    />
                    {isOwner && (
                      <span className={themeClasses.textMuted}>›</span>
                    )}
                  </div>
                ) : receiptPath ? (
                  <div className="flex min-w-0 items-center gap-2 break-words text-right">
                    <span className={`text-xs ${themeClasses.textMuted}`}>
                      Loading…
                    </span>
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-2 break-words text-right">
                    {isOwner ? (
                      <span
                        className={`text-xs ${themeClasses.textMuted} flex items-center gap-1`}
                      >
                        <ScanIcon className="w-3.5 h-3.5" />
                        Attach
                      </span>
                    ) : (
                      <span className={`text-xs ${themeClasses.textMuted}`}>
                        None
                      </span>
                    )}
                  </div>
                )}
              </button>
            </div>
          </div>
        </div>

        {isOwner && (
          <footer
            className={cn(
              "grid shrink-0 grid-cols-2 gap-2 border-t px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
              themeClasses.border,
            )}
          >
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-xl border text-sm font-medium",
                themeClasses.border,
                themeClasses.textMuted,
                themeClasses.hoverBgSubtle,
              )}
            >
              <Trash2Icon className="size-4" aria-hidden />
              {deleteMutation.isPending ? "Deleting..." : "Delete"}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={updateMutation.isPending}
              className="wallet-primary flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-50"
            >
              <SaveIcon className="size-4" aria-hidden />
              {updateMutation.isPending ? "Saving..." : "Save"}
            </button>
          </footer>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Root>,
    document.body,
  );
}
