"use client";

import {
  CheckIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "@/components/icons/FuturisticIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccounts } from "@/features/accounts/hooks";
import { useCategories } from "@/features/categories/useCategoriesQuery";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { safeFetch } from "@/lib/safeFetch";
import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  differenceInDays,
  format,
  formatDistanceToNow,
  isPast,
  isToday,
  isTomorrow,
} from "date-fns";
import { useState } from "react";
import { toast } from "sonner";

interface FuturePaymentsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId?: string;
  currency?: string | null;
}

interface FuturePayment {
  id: string;
  date: string;
  scheduled_date: string;
  amount: number;
  description: string;
  category_id: string | null;
  subcategory_id: string | null;
  account_id: string;
  accounts?: { name: string };
  category?: { name: string } | null;
}

export default function FuturePaymentsDrawer({
  open,
  onOpenChange,
  accountId,
  currency,
}: FuturePaymentsDrawerProps) {
  const themeClasses = useThemeClasses();
  const currencySymbol = getCurrencySymbol(currency);
  const queryClient = useQueryClient();

  const { data: payments = [], isLoading } = useQuery<FuturePayment[]>({
    queryKey: ["future-payments", accountId],
    queryFn: async () => {
      const url = accountId
        ? `/api/future-payments?account_id=${accountId}`
        : "/api/future-payments";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch future payments");
      const data = await res.json();
      return data.payments || [];
    },
    enabled: open,
  });

  // Confirm a future payment (convert draft to real transaction)
  const confirmMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      const res = await fetch(`/api/future-payments/${paymentId}/confirm`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to confirm payment");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["future-payments"] });
      queryClient.invalidateQueries({ queryKey: ["account-balance"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      toast.success("Payment confirmed!");
    },
    onError: () => {
      toast.error("Failed to confirm payment");
    },
  });

  // Delete future payment
  const deleteMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      const res = await fetch(`/api/drafts/${paymentId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete payment");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["future-payments"] });
      queryClient.invalidateQueries({ queryKey: ["account-balance"] });
      toast.success("Future payment deleted");
    },
    onError: () => {
      toast.error("Failed to delete payment");
    },
  });

  // Separate due and upcoming
  const duePayments = payments.filter(
    (p) =>
      isPast(new Date(p.scheduled_date)) || isToday(new Date(p.scheduled_date)),
  );
  const upcomingPayments = payments.filter(
    (p) =>
      !isPast(new Date(p.scheduled_date)) &&
      !isToday(new Date(p.scheduled_date)),
  );

  return (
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
              <svg
                className={cn("size-5", themeClasses.text)}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <path d="M16 2v4M8 2v4M3 10h18" />
              </svg>
              Scheduled payments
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
          {/* Summary bar */}
          {payments.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="w-2 h-2 rounded-full bg-current" />
                <span className={themeClasses.text}>
                  {duePayments.length} due
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="w-2 h-2 rounded-full bg-current" />
                <span className={themeClasses.text}>
                  {upcomingPayments.length} upcoming
                </span>
              </div>
              <div className={cn("ml-auto text-xs", themeClasses.text)}>
                Total: {currencySymbol}
                {payments.reduce((s, p) => s + p.amount, 0).toFixed(2)}
              </div>
            </div>
          )}
        </DrawerHeader>

        <div className="overflow-y-auto p-4 space-y-4 min-h-0 overscroll-contain">
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className={cn(
                    "h-20 rounded-xl animate-pulse",
                    themeClasses.bgSurface,
                  )}
                />
              ))}
            </div>
          ) : payments.length === 0 ? (
            <div className="text-center py-10">
              <svg
                className={cn("w-12 h-12 mx-auto mb-3", themeClasses.text)}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <path d="M16 2v4M8 2v4M3 10h18" />
                <path d="M9 16l2 2 4-4" />
              </svg>
              <p className={cn("text-sm font-medium", themeClasses.text)}>
                No scheduled payments
              </p>
            </div>
          ) : (
            <>
              {/* Due Now Section */}
              {duePayments.length > 0 && (
                <div>
                  <h3
                    className={cn(
                      "mb-2 flex items-center gap-1.5 text-xs font-semibold",
                      themeClasses.textHighlight,
                    )}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    Due Now
                  </h3>
                  <div className="space-y-2">
                    {duePayments.map((payment) => (
                      <PaymentCard
                        key={payment.id}
                        payment={payment}
                        isDue
                        onConfirm={() => confirmMutation.mutate(payment.id)}
                        onDelete={() => deleteMutation.mutate(payment.id)}
                        isConfirming={confirmMutation.isPending}
                        currency={currency}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Upcoming Section */}
              {upcomingPayments.length > 0 && (
                <div>
                  <h3
                    className={cn(
                      "mb-2 flex items-center gap-1.5 text-xs font-semibold",
                      themeClasses.text,
                    )}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    Upcoming
                  </h3>
                  <div className="space-y-2">
                    {upcomingPayments.map((payment) => (
                      <PaymentCard
                        key={payment.id}
                        payment={payment}
                        isDue={false}
                        onConfirm={() => confirmMutation.mutate(payment.id)}
                        onDelete={() => deleteMutation.mutate(payment.id)}
                        isConfirming={confirmMutation.isPending}
                        currency={currency}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function PaymentCard({
  payment,
  isDue,
  onConfirm,
  onDelete,
  isConfirming,
  currency,
}: {
  payment: FuturePayment;
  isDue: boolean;
  onConfirm: () => void;
  onDelete: () => void;
  isConfirming: boolean;
  currency?: string | null;
}) {
  const themeClasses = useThemeClasses();
  const currencySymbol = getCurrencySymbol(currency);
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    amount: "",
    description: "",
    category_id: "",
    subcategory_id: "",
    scheduled_date: "",
  });

  const { data: accounts = [] } = useAccounts();
  const { data: categories = [] } = useCategories(
    isEditing ? payment.account_id : undefined,
  );
  const parentCategories = (categories as any[]).filter((c) => !c.parent_id);
  const subcategories = editForm.category_id
    ? (categories as any[]).filter((c) => c.parent_id === editForm.category_id)
    : [];

  const updateMutation = useMutation({
    mutationFn: async (values: typeof editForm) => {
      const res = await safeFetch(`/api/future-payments/${payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: parseFloat(values.amount),
          description: values.description || null,
          category_id: values.category_id || null,
          subcategory_id: values.subcategory_id || null,
          scheduled_date: values.scheduled_date,
        }),
      });
      if (!res.ok) throw new Error("Failed to update payment");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["future-payments"] });
      queryClient.invalidateQueries({ queryKey: ["account-balance"] });
      setIsEditing(false);
    },
    onError: () => toast.error("Failed to update payment"),
  });

  const startEditing = () => {
    setEditForm({
      amount: payment.amount.toString(),
      description: payment.description || "",
      category_id: payment.category_id || "",
      subcategory_id: payment.subcategory_id || "",
      scheduled_date: payment.scheduled_date
        ? payment.scheduled_date.split("T")[0]
        : "",
    });
    setIsEditing(true);
  };

  const cancelEditing = () => setIsEditing(false);

  const scheduledDate = new Date(payment.scheduled_date);
  const daysAway = differenceInDays(scheduledDate, new Date());

  // Smart relative label
  const getTimeLabel = () => {
    if (isToday(scheduledDate)) return "Today";
    if (isTomorrow(scheduledDate)) return "Tomorrow";
    if (isPast(scheduledDate))
      return `${formatDistanceToNow(scheduledDate)} overdue`;
    if (daysAway <= 7) return `in ${daysAway} day${daysAway !== 1 ? "s" : ""}`;
    return `in ${formatDistanceToNow(scheduledDate)}`;
  };

  return (
    <div
      className={cn(
        "relative rounded-xl border overflow-hidden transition-all",
        isDue ? themeClasses.borderActive : themeClasses.border,
        "bg-bg-medium",
      )}
    >
      {/* Colored left accent */}
      <div
        className={cn(
          "absolute left-0 top-0 bottom-0 w-1",
          isDue ? themeClasses.progressFill : themeClasses.progressBg,
        )}
      />

      <div className="pl-4 pr-3 py-3">
        <div className="flex items-start justify-between gap-3">
          {/* Left: details */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "font-bold text-base",
                  themeClasses.textHighlight,
                )}
              >
                {currencySymbol}
                {payment.amount.toFixed(2)}
              </span>
              {isDue && (
                <Badge
                  variant="outline"
                  className={cn(
                    "px-1.5 py-0 text-xs",
                    themeClasses.border,
                    themeClasses.text,
                  )}
                >
                  {isPast(scheduledDate) && !isToday(scheduledDate)
                    ? "OVERDUE"
                    : "DUE"}
                </Badge>
              )}
            </div>
            <p className={cn("text-sm truncate mt-0.5", themeClasses.text)}>
              {payment.description || "No description"}
            </p>
            <div
              className={cn(
                "mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs",
                themeClasses.text,
              )}
            >
              {payment.category && (
                <>
                  <span className={themeClasses.text}>
                    {payment.category.name}
                  </span>
                  <span>•</span>
                </>
              )}
              <span>{payment.accounts?.name}</span>
              <span>•</span>
              <span>{format(scheduledDate, "MMM d, yyyy")}</span>
            </div>
          </div>

          {/* Right: time label + edit/close button */}
          <div className="flex flex-col items-end gap-1 shrink-0">
            <div className="flex items-center gap-1">
              <button
                onClick={isEditing ? cancelEditing : startEditing}
                className={cn(
                  "grid size-11 place-items-center rounded-lg",
                  themeClasses.text,
                  themeClasses.bgHover,
                )}
                title={isEditing ? "Cancel edit" : "Edit payment"}
              >
                {isEditing ? (
                  <XIcon className={cn("w-3.5 h-3.5", themeClasses.text)} />
                ) : (
                  <PencilIcon
                    className={cn(
                      "w-3.5 h-3.5",
                      themeClasses.text,
                      themeClasses.textHover,
                    )}
                  />
                )}
              </button>
            </div>
            {!isEditing && (
              <p
                className={cn(
                  "text-xs font-semibold",
                  isDue ? themeClasses.textHighlight : themeClasses.text,
                )}
              >
                {getTimeLabel()}
              </p>
            )}
          </div>
        </div>

        {/* Edit form */}
        {isEditing ? (
          <div
            className={cn(
              "mt-3 pt-3 border-t space-y-2.5",
              themeClasses.border,
            )}
          >
            {/* Amount */}
            <div>
              <Label className={cn("text-xs", themeClasses.text)}>Amount</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={editForm.amount}
                onChange={(e) =>
                  setEditForm({ ...editForm, amount: e.target.value })
                }
                className={cn(
                  "mt-1 min-h-11 text-base",
                  themeClasses.formControlBg,
                  themeClasses.textHighlight,
                )}
              />
            </div>

            {/* Scheduled date */}
            <div>
              <Label className={cn("text-xs", themeClasses.text)}>
                Scheduled Date
              </Label>
              <Input
                type="date"
                value={editForm.scheduled_date}
                onChange={(e) =>
                  setEditForm({ ...editForm, scheduled_date: e.target.value })
                }
                className={cn(
                  "mt-1 min-h-11 text-base",
                  themeClasses.formControlBg,
                  themeClasses.textHighlight,
                )}
              />
            </div>

            {/* Category */}
            <div>
              <Label className={cn("text-xs", themeClasses.text)}>
                Category
              </Label>
              <Select
                value={editForm.category_id}
                onValueChange={(v) =>
                  setEditForm({
                    ...editForm,
                    category_id: v,
                    subcategory_id: "",
                  })
                }
              >
                <SelectTrigger
                  className={cn(
                    "mt-1 min-h-11 text-base",
                    themeClasses.formControlBg,
                    themeClasses.textHighlight,
                  )}
                >
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {parentCategories.map((cat) => (
                    <SelectItem
                      className="min-h-11"
                      key={cat.id}
                      value={cat.id}
                    >
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Subcategory */}
            {subcategories.length > 0 && (
              <div>
                <Label className={cn("text-xs", themeClasses.text)}>
                  Subcategory
                </Label>
                <Select
                  value={editForm.subcategory_id}
                  onValueChange={(v) =>
                    setEditForm({ ...editForm, subcategory_id: v })
                  }
                >
                  <SelectTrigger
                    className={cn(
                      "mt-1 min-h-11 text-base",
                      themeClasses.formControlBg,
                      themeClasses.textHighlight,
                    )}
                  >
                    <SelectValue placeholder="Select subcategory" />
                  </SelectTrigger>
                  <SelectContent>
                    {subcategories.map((sub) => (
                      <SelectItem
                        className="min-h-11"
                        key={sub.id}
                        value={sub.id}
                      >
                        {sub.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Description */}
            <div>
              <Label className={cn("text-xs", themeClasses.text)}>
                Description
              </Label>
              <Input
                value={editForm.description}
                onChange={(e) =>
                  setEditForm({ ...editForm, description: e.target.value })
                }
                placeholder="Optional description"
                className={cn(
                  "mt-1 min-h-11 text-base",
                  themeClasses.formControlBg,
                  themeClasses.textHighlight,
                )}
              />
            </div>

            {/* Save button */}
            <Button
              onClick={() => updateMutation.mutate(editForm)}
              disabled={
                updateMutation.isPending ||
                !editForm.amount ||
                !editForm.scheduled_date
              }
              className="wallet-primary w-full min-h-11 rounded-xl text-sm font-semibold"
            >
              {updateMutation.isPending ? (
                <div className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin" />
              ) : (
                <>
                  <CheckIcon className="w-3.5 h-3.5 mr-1" />
                  Save Changes
                </>
              )}
            </Button>
          </div>
        ) : (
          /* Action buttons */
          <div className="flex gap-2 mt-2.5">
            <Button
              onClick={onConfirm}
              size="sm"
              disabled={isConfirming}
              className="wallet-primary flex-1 min-h-11 rounded-xl text-sm font-semibold"
            >
              {isConfirming ? (
                <svg
                  className="w-3.5 h-3.5 animate-spin mr-1"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="3"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
              ) : (
                <svg
                  className="w-3.5 h-3.5 mr-1"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path d="M5 13l4 4L19 7" />
                </svg>
              )}
              {isConfirming ? "Confirming..." : "Confirm"}
            </Button>
            <Button
              aria-label="Delete payment"
              onClick={onDelete}
              size="sm"
              variant="ghost"
              className="size-11 rounded-lg p-0"
            >
              <Trash2Icon className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
