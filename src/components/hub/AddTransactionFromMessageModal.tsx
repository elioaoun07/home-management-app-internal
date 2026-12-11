// src/components/hub/AddTransactionFromMessageModal.tsx
"use client";

import { SaveIcon, XIcon } from "@/components/icons/FuturisticIcons";
import { getCurrencySymbol } from "@/lib/currency";
import styles from "./WalletChat.module.css";
import { useAccounts, useMyAccounts } from "@/features/accounts/hooks";
import { useCategories } from "@/features/categories/useCategoriesQuery";
import { useCreateMessageAction } from "@/features/hub/messageActions";
import type { WalletThread } from "@/features/hub/useWalletThread";
import { ToastIcons } from "@/lib/toastIcons";
import { useAddTransaction } from "@/features/transactions/useDashboardTransactions";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { safeFetch } from "@/lib/safeFetch";
import { yyyyMmDd } from "@/lib/utils/date";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

interface Props {
  messageId: string;
  privateSource: boolean;
  wallet?: WalletThread;
  initialAmount: number;
  initialDescription: string;
  initialCategoryId: string | null;
  initialSubcategoryId: string | null;
  initialDate: string | null;
  onClose: () => void;
  onSuccess: (messageId: string) => void;
}

export default function AddTransactionFromMessageModal({
  messageId,
  privateSource,
  wallet,
  initialAmount,
  initialDescription,
  initialCategoryId,
  initialSubcategoryId,
  initialDate,
  onClose,
  onSuccess,
}: Props) {
  const themeClasses = useThemeClasses();
  const [isClosing, setIsClosing] = useState(false);
  const addMutation = useAddTransaction();
  const createActionMutation = useCreateMessageAction();

  const { data: accounts = [] } = useAccounts();
  const { data: ownAccounts = [] } = useMyAccounts();
  const defaultAccount = ownAccounts.find((a: any) => a.is_default);
  const [selectedAccount, setSelectedAccount] = useState<string | undefined>(
    defaultAccount?.id,
  );

  // Get categories for selected account
  const { data: categories = [] } = useCategories(selectedAccount);

  // Form state
  const [formData, setFormData] = useState({
    amount: initialAmount.toString(),
    description: initialDescription,
    date: initialDate || yyyyMmDd(new Date()),
    account_id: defaultAccount?.id || "",
    category_id: initialCategoryId || "",
    subcategory_id: initialSubcategoryId || "",
  });

  // Update account when defaultAccount loads
  useEffect(() => {
    if (defaultAccount && !formData.account_id) {
      setFormData((prev) => ({ ...prev, account_id: defaultAccount.id }));
      setSelectedAccount(defaultAccount.id);
    }
  }, [defaultAccount, formData.account_id]);

  // Animated close handler
  const handleClose = useCallback(() => {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
    }, 250);
  }, [onClose]);

  // Handle save
  const handleSave = async () => {
    if (!formData.amount || parseFloat(formData.amount) <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }

    if (!formData.account_id) {
      toast.error("Please select an account");
      return;
    }

    // Auto-detect future payment: if the selected date is in the future, create as draft
    const today = yyyyMmDd(new Date());
    const isFutureDatePayment = formData.date > today;
    if(wallet && (!wallet.ready || !wallet.view?.manualReady)) {toast.error("Wallet conversion unavailable");return;}
    if(wallet) {
      const account=ownAccounts.find(a=>a.id===formData.account_id);
      if (!account) {toast.error("Choose your own account");return;}
      try {
        const receipt=await wallet.act(messageId,0,isFutureDatePayment?"convert_draft":"convert_post",{
          account_id:account.id,currency:account.currency||"USD",amount:Number(formData.amount),
          date:formData.date,description:formData.description || "Expense",category_id:formData.category_id||null,
          subcategory_id:formData.subcategory_id||null,scheduled_date:isFutureDatePayment ? formData.date:null,
        });
        if(receipt) toast.success("Expense saved",{icon:ToastIcons.create,duration:4000,action:{label:"Undo",onClick:()=>{
          void wallet.act(messageId,receipt.version,"undo",{}).catch(e=>toast.error(e.message));
        }}});
        onClose();
      } catch(e) {toast.error(e instanceof Error?e.message:"Review receipt");}
      return;
    }

    if (isFutureDatePayment) {
      setIsClosing(true);
      setTimeout(async () => {
        try {
          const res = await safeFetch("/api/drafts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              amount: parseFloat(formData.amount),
              description: formData.description,
              date: formData.date,
              account_id: formData.account_id,
              category_id: formData.category_id || null,
              subcategory_id: formData.subcategory_id || null,
              scheduled_date: formData.date,
              is_private: privateSource,
            }),
          });

          if (!res.ok) throw new Error("Failed to create future payment");
          const { draft } = await res.json();

          // Create message action linking to draft
          try {
            await createActionMutation.mutateAsync({
              messageId,
              actionType: "transaction",
              transactionId: draft.id,
            });
          } catch {
            // Non-critical
          }

          toast.success(`Future payment scheduled for ${formData.date}`);
          onSuccess(messageId);
          onClose();
        } catch {
          toast.error("Failed to create future payment");
          onClose();
        }
      }, 200);
      return;
    }

    // Close modal with animation, then create transaction
    setIsClosing(true);
    setTimeout(() => {
      addMutation.mutate(
        {
          amount: parseFloat(formData.amount),
          is_private: privateSource,
          description: formData.description,
          date: formData.date,
          account_id: formData.account_id,
          category_id: formData.category_id || null,
          subcategory_id: formData.subcategory_id || null,
        },
        {
          onSuccess: async (transaction) => {
            // Create message action linking to transaction (await it)
            try {
              await createActionMutation.mutateAsync({
                messageId,
                actionType: "transaction",
                transactionId: transaction.id,
              });
            } catch (err) {
              toast.error(
                "Expense saved. Chat link pending.",
              );
            }

            // Toast is now handled by the hook with Undo
            onSuccess(messageId);
            onClose();
          },
          onError: (error) => {
            toast.error("Failed to add transaction");
            onClose();
          },
        },
      );
    }, 200);
  };

  // Build category lists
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
      // DB-flat shape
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

  // Lock body scroll
  useEffect(() => {
    const originalStyle = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalStyle;
    };
  }, []);

  if (typeof document === "undefined") return null;

  const field = `${styles.control} ${styles.category} min-w-0 text-start`;
  const amountCurrency = accounts.find((a) => a.id === formData.account_id)?.currency;
  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-end md:items-center justify-center overflow-hidden"
      onClick={handleClose}
      style={{
        animation: isClosing
          ? "modalBackdropFadeOut 0.25s ease-in forwards"
          : "modalBackdropFadeIn 0.2s ease-out forwards",
      }}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        style={{
          animation: isClosing
            ? "modalBackdropFadeOut 0.25s ease-in forwards"
            : "modalBackdropFadeIn 0.2s ease-out forwards",
        }}
      />

      {/* Modal Panel */}
      <div
        role="dialog" aria-modal="true" aria-labelledby="wallet-convert-title"
        className={`relative flex w-full min-w-0 max-w-md flex-col overflow-hidden rounded-t-3xl border shadow-2xl md:rounded-2xl ${themeClasses.bgPage} ${themeClasses.border} ${themeClasses.labelText}`}
        style={{
          maxHeight: "calc(100dvh - env(safe-area-inset-top, 0px) - 0.75rem)",
          animation: isClosing
            ? "modalSlideDown 0.25s cubic-bezier(0.4, 0, 1, 1) forwards"
            : "modalSlideUp 0.45s cubic-bezier(0.16, 1, 0.3, 1) forwards",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-2">
          <h2 id="wallet-convert-title" className="text-lg font-semibold">Add transaction</h2>
          <button type="button" aria-label="Close" onClick={handleClose} className={styles.control}>
            <XIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4">
          <label className="grid gap-1 text-sm font-semibold">
            Amount{amountCurrency && ` (${getCurrencySymbol(amountCurrency)})`}
            <input type="text" inputMode="decimal" value={formData.amount}
              onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
              className={`${field} tabular-nums`} />
          </label>
          {/* Date */}
          <div className="grid min-w-0 gap-1">
            <label htmlFor="wallet-convert-date" className="text-sm font-semibold">Date</label>
            <input
              type="date"
              id="wallet-convert-date" value={formData.date}
              onChange={(e) =>
                setFormData({ ...formData, date: e.target.value })
              }
              className={field}
            />
          </div>

          {/* Account */}
          <div className="grid min-w-0 gap-1">
            <label htmlFor="wallet-convert-account" className="text-sm font-semibold">Account</label>
            <select
              id="wallet-convert-account" value={formData.account_id}
              onChange={(e) => {
                setFormData({
                  ...formData,
                  account_id: e.target.value,
                  category_id: "",
                  subcategory_id: "",
                });
                setSelectedAccount(e.target.value);
              }}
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

          {/* Category - Always shown */}
          <div className="grid min-w-0 gap-1">
            <label htmlFor="wallet-convert-category" className="text-sm font-semibold">Category</label>
            <select
              id="wallet-convert-category" value={formData.category_id}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  category_id: e.target.value,
                  subcategory_id: "",
                })
              }
              className={field}
            >
              <option value="">Select category</option>
              {topCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Subcategory */}
          {(() => {
            const sel = topCategories.find(
              (tc) => tc.id === formData.category_id,
            );
            if (!sel?.sub?.length) return null;
            return (
              <div className="grid min-w-0 gap-1">
                <label htmlFor="wallet-convert-subcategory" className="text-sm font-semibold">Subcategory</label>
                <select
                  id="wallet-convert-subcategory" value={formData.subcategory_id}
                  onChange={(e) =>
                    setFormData({ ...formData, subcategory_id: e.target.value })
                  }
                  className={field}
                >
                  <option value="">Select subcategory</option>
                  {sel.sub.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })()}

          {/* Description */}
          <div className="grid min-w-0 gap-1">
            <label htmlFor="wallet-convert-description" className="text-sm font-semibold">Description</label>
            <input
              type="text"
              id="wallet-convert-description" value={formData.description}
              onChange={(e) =>
                setFormData({ ...formData, description: e.target.value })
              }
              placeholder="Add note..."
              className={field}
            />
          </div>
        </div>

        {/* Footer */}
        <div className={`flex shrink-0 gap-2 border-t px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${themeClasses.border}`}>
          <button type="button"
            onClick={handleClose}
            className={`${styles.control} flex-1`}
            disabled={addMutation.isPending}
          >
            Cancel
          </button>
          <button type="button"
            onClick={handleSave}
            disabled={addMutation.isPending}
            className={`${styles.control} wallet-primary flex-1`}
          >
            <SaveIcon className="h-4 w-4 shrink-0" />
            {addMutation.isPending ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
