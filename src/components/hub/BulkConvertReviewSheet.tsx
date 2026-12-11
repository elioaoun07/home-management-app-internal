// src/components/hub/BulkConvertReviewSheet.tsx
"use client";

import { CheckIcon, SaveIcon, XIcon } from "@/components/icons/FuturisticIcons";
import styles from "./WalletChat.module.css";
import { Input } from "@/components/ui/input";
import type { HubMessage } from "@/features/hub/hooks";
import { useCreateMessageAction } from "@/features/hub/messageActions";
import type { WalletThread } from "@/features/hub/useWalletThread";
import { useCreateReminder, itemsKeys } from "@/features/items/useItems";
import { useAddTransaction } from "@/features/transactions/useDashboardTransactions";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { parseMessageForTransaction } from "@/lib/nlp/messageTransactionParser";
import { parseSmartText } from "@/lib/smartTextParser";
import { qk } from "@/lib/queryKeys";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { safeFetch } from "@/lib/safeFetch";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ToastIcons } from "@/lib/toastIcons";
import { cn } from "@/lib/utils";
import { localToISO, yyyyMmDd } from "@/lib/utils/date";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

// Same taxonomy as AddReminderFromMessageModal + smartTextParser's parseCategories
const REMINDER_CATEGORIES = [
  { id: "personal", name: "Personal", color_hex: "#8B5CF6" },
  { id: "home", name: "Home", color_hex: "#1E90FF" },
  { id: "family", name: "Family", color_hex: "#FFA500" },
  { id: "community", name: "Community", color_hex: "#22C55E" },
  { id: "friends", name: "Friends", color_hex: "#EC4899" },
  { id: "work", name: "Work", color_hex: "#FF3B30" },
] as const;

type BudgetRow = {
  messageId: string;
  content: string;
  amount: string;
  description: string;
  categoryId: string;
  subcategoryId: string;
  date: string;
  confirmed: boolean;
};

type ReminderRow = {
  messageId: string;
  content: string;
  title: string;
  dueDate: string;
  dueTime: string;
  categoryIds: string[];
  confirmed: boolean;
};

type CreatedRecord =
  | { kind: "wallet"; id: string; version:number }
  | { kind: "transaction"; id: string; messageActionId: string }
  | { kind: "draft"; id: string; messageActionId: string }
  | { kind: "item"; id: string; messageActionId: string };

interface Props {
  privateSource: boolean;
  wallet?: WalletThread;
  messages: HubMessage[];
  purpose: "budget" | "reminder";
  categories: any[];
  accounts: any[];
  defaultAccountId?: string;
  onClose: () => void;
  onComplete: (messageIds: string[]) => void;
}

export default function BulkConvertReviewSheet({
  privateSource,
  wallet,
  messages,
  purpose,
  categories,
  accounts,
  defaultAccountId,
  onClose,
  onComplete,
}: Props) {
  const tc = useThemeClasses();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);

  const addTransaction = useAddTransaction();
  const createReminder = useCreateReminder();
  const createAction = useCreateMessageAction();

  const [accountId, setAccountId] = useState(
    defaultAccountId || accounts[0]?.id || "",
  );

  // Build category dropdown options (handles both DB-flat and nested shapes)
  // — computed up front since the initial budgetRows state and the
  // completeness check below both need it.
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
      const parents = (categories as any[]).filter((c: any) => !c.parent_id);
      for (const p of parents) {
        const subs = (categories as any[]).filter(
          (s: any) => s.parent_id === p.id,
        );
        topCategories.push({
          id: p.id,
          name: p.name,
          sub: subs.map((s: any) => ({ id: s.id, name: s.name })),
        });
      }
    } else {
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

  // A budget row is "complete" — eligible to be auto-confirmed — only when
  // it has an amount, a category, and (if that category has subcategories)
  // a subcategory too. Anything less must be saved as a draft, never
  // silently treated as a finished transaction.
  const isBudgetRowComplete = (row: {
    amount: string;
    categoryId: string;
    subcategoryId: string;
  }): boolean => {
    const amt = parseFloat(row.amount);
    if (isNaN(amt) || amt <= 0) return false;
    if (!row.categoryId) return false;
    const sel = topCategories.find((c) => c.id === row.categoryId);
    if (sel && sel.sub.length > 0 && !row.subcategoryId) return false;
    return true;
  };

  const [budgetRows, setBudgetRows] = useState<BudgetRow[]>(() =>
    purpose === "budget"
      ? messages.map((msg) => {
          const parsed = parseMessageForTransaction(
            msg.content || "",
            categories as any[],
          );
          const row = {
            amount: parsed.amount !== null ? String(parsed.amount) : "",
            categoryId: parsed.categoryId || "",
            subcategoryId: parsed.subcategoryId || "",
          };
          return {
            messageId: msg.id,
            content: msg.content || "",
            ...row,
            description: msg.content || "",
            // Default to the day the message was actually sent in chat, not
            // today — e.g. converting a 10-day-old message should default
            // the transaction date to that day, not the conversion day.
            date: parsed.date || yyyyMmDd(new Date(msg.created_at)),
            confirmed: isBudgetRowComplete(row),
          };
        })
      : [],
  );

  const [reminderRows, setReminderRows] = useState<ReminderRow[]>(() =>
    purpose === "reminder"
      ? messages.map((msg) => {
          const parsed = parseSmartText(msg.content || "");
          return {
            messageId: msg.id,
            content: msg.content || "",
            title: parsed.title || msg.content || "Untitled",
            dueDate: parsed.dueDate || parsed.startDate || "",
            dueTime: parsed.dueTime || parsed.startTime || "",
            categoryIds: parsed.categoryIds || [],
            confirmed: true,
          };
        })
      : [],
  );

  const updateBudgetRow = (index: number, patch: Partial<BudgetRow>) => {
    setBudgetRows((rows) =>
      rows.map((r, i) => {
        if (i !== index) return r;
        const merged = { ...r, ...patch };
        const wasComplete = isBudgetRowComplete(r);
        const isComplete = isBudgetRowComplete(merged);
        // Incomplete rows can never carry "confirmed", regardless of how the
        // patch got here (field edit or the manual toggle).
        if (!isComplete) return { ...merged, confirmed: false };
        // A field edit (not the manual toggle) that just made the row
        // complete should auto-flip it to Confirmed — the user shouldn't
        // have to click the toggle a second time after filling in the
        // missing field.
        const isManualToggle = Object.keys(patch).length === 1 && "confirmed" in patch;
        if (!wasComplete && !isManualToggle) {
          return { ...merged, confirmed: true };
        }
        return merged;
      }),
    );
  };

  const updateReminderRow = (index: number, patch: Partial<ReminderRow>) => {
    setReminderRows((rows) =>
      rows.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  };

  const today = yyyyMmDd(new Date());

  const handleSaveAll = async () => {
    if (wallet && (!wallet.ready || !wallet.view?.manualReady)) { toast.error("Wallet conversion unavailable"); return; }
    if (purpose === "budget" && !accountId) {
      toast.error("Please select an account");
      return;
    }

    setIsSaving(true);
    const processedIds: string[] = [];
    const created: CreatedRecord[] = [];
    let createdCount = 0;
    let draftCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    if (purpose === "budget") {
      for (const row of budgetRows) {
        const amt = parseFloat(row.amount);
        if (isNaN(amt) || amt <= 0) {
          skippedCount++;
          continue;
        }
        const isFuture = row.date > today;
        const isDraft = !row.confirmed || isFuture || !isBudgetRowComplete(row);

        try {
          if(wallet) {
            const account=accounts.find(a=>a.id===accountId);
            const receipt=await wallet.act(row.messageId,0,isDraft?"convert_draft":"convert_post",{
              account_id:accountId,amount:amt,currency:account?.currency||"USD",description:row.description||"Expense",
              date:row.date,category_id:row.categoryId||null,subcategory_id:row.subcategoryId||null,scheduled_date:isFuture?row.date:null,
            });
            if(!receipt) break;
            created.push({kind:"wallet",id:row.messageId,version:receipt.version});
            processedIds.push(row.messageId);
            if(isDraft) draftCount++; else createdCount++;
            continue;
          }
          if (isDraft) {
            const res = await safeFetch("/api/drafts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                amount: amt,
                description: row.description,
                date: row.date,
                account_id: accountId,
                category_id: row.categoryId || null,
                subcategory_id: row.subcategoryId || null,
                scheduled_date: isFuture ? row.date : undefined,
                is_private: privateSource,
              }),
            });
            if (!res.ok) throw new Error("Failed to create draft");
            const { draft } = await res.json();
            const action = await createAction.mutateAsync({
              messageId: row.messageId,
              actionType: "transaction",
              transactionId: draft.id,
            });
            created.push({
              kind: "draft",
              id: draft.id,
              messageActionId: action.id,
            });
            draftCount++;
          } else {
            const tx = await addTransaction.mutateAsync({
              is_private: privateSource,
              amount: amt,
              description: row.description,
              date: row.date,
              account_id: accountId,
              category_id: row.categoryId || null,
              subcategory_id: row.subcategoryId || null,
            });
            const action = await createAction.mutateAsync({
              messageId: row.messageId,
              actionType: "transaction",
              transactionId: tx.id,
            });
            created.push({
              kind: "transaction",
              id: tx.id,
              messageActionId: action.id,
            });
            createdCount++;
          }
          processedIds.push(row.messageId);
        } catch {
          failedCount++;
        }
      }
    } else {
      for (const row of reminderRows) {
        const title = row.title.trim() || row.content.trim() || "Untitled";
        const dueAt = row.dueDate
          ? localToISO(row.dueDate, row.dueTime || "09:00")
          : undefined;
        const isDraft = !row.confirmed;

        try {
          const item = await createReminder.mutateAsync({
            type: "reminder",
            title,
            priority: "normal",
            is_public: false,
            status: isDraft ? "draft" : "pending",
            due_at: dueAt,
            category_ids: row.categoryIds.length
              ? row.categoryIds
              : undefined,
          });
          const action = await createAction.mutateAsync({
            messageId: row.messageId,
            actionType: "reminder",
            metadata: { item_id: item?.id, item_type: "reminder", isDraft },
          });
          if (item?.id) {
            created.push({
              kind: "item",
              id: item.id,
              messageActionId: action.id,
            });
          }
          if (isDraft) draftCount++;
          else createdCount++;
          processedIds.push(row.messageId);
        } catch {
          failedCount++;
        }
      }
    }

    setIsSaving(false);

    if (processedIds.length === 0) {
      toast.error("Nothing to save");
      return;
    }

    // The draft-transaction path posts directly to /api/drafts via safeFetch,
    // bypassing useAddTransaction/useCreateReminder's own onSuccess invalidation —
    // so the drafts badge/drawer and account balance need an explicit refresh here.
    if (purpose === "budget") {
      invalidateAccountData(queryClient, accountId);
      queryClient.invalidateQueries({ queryKey: qk.drafts() });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    } else {
      queryClient.invalidateQueries({ queryKey: itemsKeys.all });
    }

    const parts: string[] = [];
    if (createdCount > 0)
      parts.push(
        `${createdCount} ${purpose === "budget" ? "transaction" : "reminder"}${createdCount > 1 ? "s" : ""}`,
      );
    if (draftCount > 0)
      parts.push(`${draftCount} draft${draftCount > 1 ? "s" : ""}`);
    if (skippedCount > 0)
      parts.push(`${skippedCount} skipped (no amount)`);
    if (failedCount > 0) parts.push(`${failedCount} failed`);

    toast.success(parts.join(" · "), {
      icon: ToastIcons.create,
      duration: 4000,
      action: {
        label: "Undo",
        onClick: async () => {
          try {
            for (const rec of created) {
                if(rec.kind==="wallet" && wallet) {
                  const undone=await wallet.act(rec.id,rec.version,"undo",{});
                  if(!undone) throw new Error("Undo pending");
                  continue;
                }
                if(rec.kind==="wallet") throw new Error("Wallet unavailable");
                const link = await safeFetch(
                  `/api/hub/message-actions/${rec.messageActionId}`,
                  { method: "DELETE" },
                );
                if (!link.ok) throw new Error("Link could not be removed");
                if (rec.kind === "transaction") {
                  const result=await safeFetch(`/api/transactions/${rec.id}`, {
                    method: "DELETE",
                  });
                  if(!result.ok) throw new Error("Expense could not be reversed");
                } else if (rec.kind === "draft") {
                  const result=await safeFetch(`/api/drafts/${rec.id}`, {
                    method: "DELETE",
                  });
                  if(!result.ok) throw new Error("Draft could not be removed");
                } else {
                  const {error}=await supabaseBrowser().from("items").delete().eq(
                    "id",
                    rec.id,
                  );
                  if(error) throw error;
                }
            }
            queryClient.invalidateQueries({ queryKey: ["hub", "messages"] });
            queryClient.invalidateQueries({
              queryKey: ["hub", "message-actions"],
            });
            queryClient.invalidateQueries({ queryKey: ["transactions"] });
            invalidateAccountData(queryClient, accountId);
            queryClient.invalidateQueries({ queryKey: qk.drafts() });
            queryClient.invalidateQueries({ queryKey: itemsKeys.all });
            toast.success("Undone", { icon: ToastIcons.delete });
          } catch {
            toast.error("Failed to undo some items");
          }
        },
      },
    });

    onComplete(processedIds);
  };

  const isPending =
    isSaving ||
    addTransaction.isPending ||
    createReminder.isPending ||
    createAction.isPending;

  if (typeof document === "undefined") return null;

  const field = `${styles.control} ${styles.category} min-w-0 text-start`;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-end justify-center overflow-hidden md:items-center">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />

      <div
        role="dialog" aria-modal="true" aria-labelledby="bulk-convert-title"
        className={cn(
          tc.bgPage, tc.border, tc.labelText,
          "relative flex w-full min-w-0 max-w-md flex-col overflow-hidden rounded-t-3xl border shadow-2xl md:rounded-2xl",
        )}
        style={{ maxHeight: "calc(100dvh - env(safe-area-inset-top, 0px) - 0.75rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn("flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2", tc.border)}>
          <div className="min-w-0">
            <h2 id="bulk-convert-title" className="text-lg font-semibold">Review {messages.length} {messages.length === 1 ? "message" : "messages"}</h2>
            <p className="text-sm">{purpose === "budget" ? "Choose which expenses to post." : "Choose which items to schedule."}</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={styles.control}>
            <XIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
          {purpose === "budget" && (
            <div className="grid min-w-0 gap-1">
              <label htmlFor="wallet-bulk-account" className="text-sm font-semibold">Account for all messages</label>
              <select
                id="wallet-bulk-account" value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={field}
              >
                <option value="">Select account</option>
                {(accounts || []).map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.currency && ` · ${a.currency}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {purpose === "budget"
            ? budgetRows.map((row, index) => {
                const amt = parseFloat(row.amount);
                const hasAmount = !isNaN(amt) && amt > 0;
                const sel = topCategories.find(
                  (tc) => tc.id === row.categoryId,
                );
                const isComplete = isBudgetRowComplete(row);
                const missingReason = !hasAmount
                  ? null
                  : !row.categoryId
                    ? "Missing category — will be saved as draft"
                    : sel && sel.sub.length > 0 && !row.subcategoryId
                      ? "Missing subcategory — will be saved as draft"
                      : null;
                return (
                  <div
                    key={row.messageId}
                    className={cn("min-w-0 space-y-3 rounded-xl border bg-[var(--bg-dark)] p-3", tc.border)}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 flex-[1_1_7rem] break-words text-sm font-semibold">
                        “{row.content}”
                      </p>
                      <button type="button" aria-pressed={row.confirmed && isComplete} disabled={!isComplete}
                        onClick={() => {
                          if (!isComplete) return;
                          updateBudgetRow(index, {
                            confirmed: !row.confirmed,
                          });
                        }}
                        className={styles.control}
                      >
                        {row.confirmed && isComplete ? (
                          <CheckIcon className="w-3 h-3" />
                        ) : null}
                        {!isComplete
                          ? "Incomplete"
                          : row.confirmed
                            ? "Confirmed"
                            : "Save as draft"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2 min-[370px]:grid-cols-2">
                      <div>
                        <label htmlFor={`amount-${row.messageId}`} className="mb-1 block text-sm font-semibold">Amount</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          id={`amount-${row.messageId}`} value={row.amount}
                          onChange={(e) =>
                            updateBudgetRow(index, {
                              amount: e.target.value,
                            })
                          }
                          placeholder="0.00"
                          className={field}
                        />
                        {!hasAmount && (
                          <p className="text-xs font-semibold mt-1">
                            No amount — will be skipped
                          </p>
                        )}
                      </div>
                      <div>
                        <label htmlFor={`date-${row.messageId}`} className="mb-1 block text-sm font-semibold">Date</label>
                        <input
                          type="date"
                          id={`date-${row.messageId}`} value={row.date}
                          onChange={(e) =>
                            updateBudgetRow(index, { date: e.target.value })
                          }
                          className={field}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 min-[370px]:grid-cols-2">
                      <select
                        aria-label="Category" value={row.categoryId}
                        onChange={(e) =>
                          updateBudgetRow(index, {
                            categoryId: e.target.value,
                            subcategoryId: "",
                          })
                        }
                        className={field}
                      >
                        <option value="">Category</option>
                        {topCategories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Subcategory" value={row.subcategoryId}
                        onChange={(e) =>
                          updateBudgetRow(index, {
                            subcategoryId: e.target.value,
                          })
                        }
                        disabled={!sel || sel.sub.length === 0}
                        className={field}
                      >
                        <option value="">Subcategory</option>
                        {(sel?.sub || []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {missingReason && (
                      <p className="text-xs font-semibold">
                        {missingReason}
                      </p>
                    )}
                  </div>
                );
              })
            : reminderRows.map((row, index) => (
                <div
                  key={row.messageId}
                  className="rounded-xl bg-white/5 p-3 space-y-2 border border-white/5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-white/40 italic line-clamp-2 flex-1">
                      “{row.content}”
                    </p>
                    <button
                      onClick={() =>
                        updateReminderRow(index, {
                          confirmed: !row.confirmed,
                        })
                      }
                      className={cn(
                        "shrink-0 px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition-all",
                        row.confirmed
                          ? "bg-emerald-500/20 text-emerald-400"
                          : "bg-amber-500/20 text-amber-300",
                      )}
                    >
                      {row.confirmed ? (
                        <CheckIcon className="w-3 h-3" />
                      ) : null}
                      {row.confirmed ? "Confirmed" : "Save as draft"}
                    </button>
                  </div>

                  <Input
                    type="text"
                    value={row.title}
                    onChange={(e) =>
                      updateReminderRow(index, { title: e.target.value })
                    }
                    placeholder="Title"
                    className="bg-white/5 border-white/10 text-white"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="date"
                      value={row.dueDate}
                      onChange={(e) =>
                        updateReminderRow(index, {
                          dueDate: e.target.value,
                        })
                      }
                      className="bg-white/5 border-white/10 text-white"
                    />
                    <Input
                      type="time"
                      value={row.dueTime}
                      onChange={(e) =>
                        updateReminderRow(index, {
                          dueTime: e.target.value,
                        })
                      }
                      disabled={!row.dueDate}
                      className="bg-white/5 border-white/10 text-white disabled:opacity-40"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {REMINDER_CATEGORIES.map((cat) => {
                      const active = row.categoryIds.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          onClick={() =>
                            updateReminderRow(index, {
                              categoryIds: active
                                ? row.categoryIds.filter(
                                    (id) => id !== cat.id,
                                  )
                                : [...row.categoryIds, cat.id],
                            })
                          }
                          className={cn(
                            "px-2.5 py-1 rounded-full text-xs font-medium transition-all",
                            active
                              ? "text-white border"
                              : "bg-white/5 text-white/60 hover:bg-white/10 border border-transparent",
                          )}
                          style={
                            active
                              ? {
                                  backgroundColor: `${cat.color_hex}20`,
                                  borderColor: cat.color_hex,
                                }
                              : undefined
                          }
                        >
                          {cat.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
        </div>

        <div className={cn("flex shrink-0 gap-2 border-t px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]", tc.border)}>
          <button type="button"
            onClick={onClose}
            className={`${styles.control} flex-1`}
            disabled={isPending}
          >
            Cancel
          </button>
          <button type="button"
            onClick={handleSaveAll}
            disabled={isPending || messages.length === 0}
            className={`${styles.control} wallet-primary flex-1`}
          >
            <SaveIcon className="h-4 w-4 shrink-0" />
            {isPending ? "Saving..." : `Save ${messages.length}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
