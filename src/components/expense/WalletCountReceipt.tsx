"use client";

import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/shared/Sheet";
import { XIcon } from "@/components/icons/FuturisticIcons";
import { useUser } from "@/contexts/UserContext";
import {
  sendWalletCheck,
  WalletCheckRefusedError,
} from "@/features/balance/useWalletCheck";
import { walletEventKeys } from "@/features/balance/walletEvents";
import { useCategories } from "@/features/categories/useCategoriesQuery";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import { ToastIcons } from "@/lib/toastIcons";
import { cn } from "@/lib/utils";
import { pendingWalletOperation } from "@/lib/walletOperation";
import { isObservationChange } from "@/lib/walletEvents";
import type { WalletObservation } from "@/lib/walletObservation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

type Candidate = {
  kind: "existing_expense" | "transfer";
  source_id: string;
  date: string;
  description: string;
  amount: number;
};
type LinkReceipt = {
  operation_id: string;
  kind: string;
  description: string;
  date: string;
  covered: number;
  undone: boolean;
};
type CountDetail = {
  count: WalletObservation & {
    previous_date: string | null;
    opening: boolean;
  };
  links: LinkReceipt[];
  candidates: Candidate[];
};
type Explanation =
  | {
      kind: "new_expense";
      amount: number;
      date: string;
      description: string;
      category_id?: string;
    }
  | { kind: "existing_expense" | "transfer"; source_id: string };
type Fallback = {
  change_type?: string;
  expected?: number | null;
  counted?: number | null;
  new_balance?: number | null;
  date?: string;
  note?: string | null;
};
export type CountExpensePrefill = {
  amount: number;
  date: string;
  description?: string;
  category_id?: string | null;
  subcategory_id?: string | null;
  trip_id?: string | null;
  lbp_change_received?: number | null;
  is_private?: boolean;
  split_requested?: boolean;
  total_bill_amount?: number | null;
};

interface Props {
  accountId: string;
  checkId: string;
  currency?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canExplain: boolean;
  fallback?: Fallback;
  prefill?: CountExpensePrefill;
  frozenOperationId?: string;
  onExplained?: (sourceId: string) => void;
}

export default function WalletCountReceipt(props: Props) {
  const tc = useThemeClasses();
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side="bottom"
        className={cn(
          "z-[110] gap-0 overflow-hidden rounded-t-3xl p-0 [&>button:last-child]:hidden",
          tc.bgPage,
          tc.border,
          tc.textHighlight,
        )}
      >
        <div className="mx-auto flex min-h-0 w-full max-w-lg flex-col overflow-hidden">
          <SheetHeader
            className={cn(
              "shrink-0 flex-row items-center justify-between gap-3 border-b px-4 py-2",
              tc.border,
            )}
          >
            <SheetTitle className={cn("text-lg", tc.textHighlight)}>
              Cash count
            </SheetTitle>
            <SheetClose asChild>
              <button
                type="button"
                aria-label="Close cash count"
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-full",
                  tc.text,
                  tc.bgHover,
                )}
              >
                <XIcon className="size-5" />
              </button>
            </SheetClose>
          </SheetHeader>
          {props.open && <ReceiptBody key={props.checkId} {...props} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ReceiptBody({
  accountId,
  checkId,
  currency,
  canExplain,
  fallback,
  prefill,
  frozenOperationId,
  onExplained,
}: Props) {
  const viewer = useUser()?.id;
  const tc = useThemeClasses();
  const secondaryText = tc.isPink ? tc.text : tc.textMuted;
  const client = useQueryClient();
  const url = `/api/accounts/${accountId}/balance/check/${checkId}/explain`;
  const detail = useQuery({
    queryKey: walletEventKeys.receipt(accountId, checkId, viewer ?? null, canExplain),
    enabled: !!viewer,
    queryFn: async () => {
      const response = await fetch(url, { cache: "no-store" });
      if (
        response.status === 404 &&
        fallback &&
        !isObservationChange(fallback.change_type ?? "")
      )
        return null;
      if (!response.ok) throw new Error("Cash count unavailable");
      return (await response.json()) as CountDetail;
    },
    retry: false,
    gcTime: 0,
  });
  const [selection, setSelection] = useState(prefill ? "new" : "");
  const [amount, setAmount] = useState(prefill ? String(prefill.amount) : "");
  const [date, setDate] = useState(prefill?.date ?? "");
  const [description, setDescription] = useState(prefill?.description ?? "");
  const [category, setCategory] = useState(prefill?.category_id ?? "");
  const [beforeCount, setBeforeCount] = useState(false);
  const [partial, setPartial] = useState(false);
  const count = detail.data?.count;
  const candidates = detail.data?.candidates ?? [];
  const resolveLegacy =
    canExplain &&
    (!!prefill || candidates.length > 0) &&
    count?.kind === "legacy" &&
    !count.closed &&
    !count.undone;
  const categories = useCategories(
    selection === "new" && resolveLegacy ? accountId : undefined,
  );
  const remaining = count?.remaining ?? 0;
  const selected = candidates.find((c) => selection === c.kind + c.source_id);
  const leg = selection === "new" ? -Number(amount) : selected?.amount;
  const selectedDate = date || count?.date || "";
  const oversized = leg !== undefined && Math.abs(leg) > Math.abs(remaining);
  const covered =
    leg === undefined
      ? 0
      : Math.sign(remaining) * Math.min(Math.abs(leg), Math.abs(remaining));
  const net = (selection === "new" ? (leg ?? 0) : 0) - covered;
  const money = (n: number, signed = false) =>
    `${n < 0 ? "−" : signed && n > 0 ? "+" : ""}${getCurrencySymbol(currency)}${Math.abs(n).toFixed(2)}`;
  const refresh = () => {
    invalidateAccountData(client, accountId);
    for (const queryKey of [
      walletEventKeys.account(accountId),
      qk.drafts(),
      qk.todayTransactions(),
      qk.transactionHistory(),
    ]) {
      void client.invalidateQueries({ queryKey });
    }
  };
  const undo = useMutation({
    mutationFn: (operation_id: string) =>
      sendWalletCheck(url, "DELETE", { operation_id }),
    onSettled: refresh,
    onError: (error: Error) =>
      toast.error(error.message, { icon: ToastIcons.error }),
  });
  const undoCount = useMutation({
    mutationFn: () =>
      sendWalletCheck(`/api/accounts/${accountId}/balance/check`, "DELETE", {
        check_id: checkId,
      }),
    onSettled: refresh,
    onError: (error: Error) =>
      toast.error(error.message, { icon: ToastIcons.error }),
  });
  const save = useMutation({
    mutationFn: async (entry: Explanation) => {
      if (!resolveLegacy || !viewer)
        throw new Error("Legacy correction unavailable");
      const extras =
        prefill && entry.kind === "new_expense"
          ? {
              is_private: prefill.is_private,
              trip_id: prefill.trip_id,
              lbp_change_received: prefill.lbp_change_received,
              subcategory_id:
                category === prefill.category_id
                  ? prefill.subcategory_id
                  : null,
              split_requested: prefill.split_requested,
              total_bill_amount: prefill.total_bill_amount,
            }
          : {};
      const input = {
        ...entry,
        ...extras,
        before_count: true,
        allow_partial: oversized && partial,
      };
      const op = frozenOperationId
        ? { id: frozenOperationId, finish() {} }
        : await pendingWalletOperation(
            viewer,
            `explain-${accountId}-${checkId}`,
            input,
          );
      try {
        const result = await sendWalletCheck<{
          operation_id: string;
          source_id: string;
        }>(url, "POST", { ...input, operation_id: op.id });
        op.finish();
        return result;
      } catch (error) {
        if (error instanceof WalletCheckRefusedError) op.finish();
        throw error;
      }
    },
    onSuccess: (result) => {
      setSelection("");
      setAmount("");
      setDescription("");
      setCategory("");
      setDate("");
      toast.success("Difference explained", {
        icon: ToastIcons.update,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () => undo.mutate(result.operation_id),
        },
      });
      onExplained?.(result.source_id);
    },
    onSettled: refresh,
    onError: (error: Error) =>
      toast.error(error.message, { icon: ToastIcons.error }),
  });
  const choose = (value: string) => {
    setSelection(value);
    setBeforeCount(false);
    setPartial(false);
  };
  const busy = save.isPending || undo.isPending;
  const enterNew = selection === "new";
  const validAmount = /^\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
  const validDate =
    count &&
    selectedDate >= (count.previous_date ?? count.date) &&
    selectedDate <= count.date;
  const valid =
    beforeCount &&
    (!oversized || partial) &&
    (enterNew ? validDate && description.trim() && validAmount : !!selected);
  function submit() {
    if (!valid || busy) return;
    if (enterNew)
      save.mutate({
        kind: "new_expense",
        date: selectedDate,
        amount: Number(amount),
        description: description.trim(),
        ...(category && { category_id: category }),
      });
    else if (selected)
      save.mutate({ kind: selected.kind, source_id: selected.source_id });
  }
  const field = cn(
    "mt-1 block min-h-11 min-w-0 w-full rounded-xl border px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-1",
    tc.bgPage,
    tc.border,
    tc.textHighlight,
  );
  const button = cn(
    "inline-flex min-h-11 items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold focus-visible:outline-2 disabled:opacity-50",
    tc.border,
    tc.textHighlight,
    tc.bgHover,
  );
  if (detail.isPending)
    return (
      <p role="status" className={cn("p-4", secondaryText)}>
        Loading count
      </p>
    );
  if (detail.isError)
    return (
      <div className="p-4">
        <button
          type="button"
          className={button}
          onClick={() => void detail.refetch()}
        >
          Retry count
        </button>
      </div>
    );
  if (count?.kind === "observation" || count?.kind === "match") {
    return (
      <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <ObservationSummary
          count={count}
          currency={currency ?? count.currency}
        />
        {count.can_undo && !count.undone && (
          <button
            type="button"
            className={button}
            disabled={undoCount.isPending}
            onClick={() => undoCount.mutate()}
          >
            {count.kind === "match" ? "Undo Matches" : "Undo count"}
          </button>
        )}
      </div>
    );
  }
  const counted = count?.counted ?? fallback?.counted ?? fallback?.new_balance;
  const expected = count?.expected ?? fallback?.expected;
  return (
    <div
      className="flex min-h-0 flex-col overflow-hidden"
      style={{ colorScheme: tc.isFrost ? "light" : "dark" }}
    >
      <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {(count?.at || fallback?.date) && (
          <p className={cn("text-sm", secondaryText)}>
            {count?.at ? new Date(count.at).toLocaleString() : fallback?.date}
          </p>
        )}
        <dl
          className={cn(
            "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-sm tabular-nums",
            tc.surfaceBg,
            tc.border,
            secondaryText,
          )}
        >
          {expected != null && (
            <>
              <dt>Expected</dt>
              <dd className={cn("text-right font-medium", tc.textHighlight)}>
                {money(expected)}
              </dd>
            </>
          )}
          {counted != null && (
            <>
              <dt className={cn("font-semibold", tc.textHighlight)}>Counted</dt>
              <dd
                className={cn(
                  "text-right text-lg font-semibold leading-tight",
                  tc.textHighlight,
                )}
              >
                {money(counted)}
              </dd>
            </>
          )}
          {!!remaining && (
            <>
              <dt className={cn("border-t pt-2", tc.border)}>
                {count?.closed ? "Difference at close" : "Unexplained"}
              </dt>
              <dd
                className={cn(
                  "border-t pt-2 text-right font-semibold",
                  tc.border,
                  tc.textActive,
                )}
              >
                {money(remaining, true)}
              </dd>
            </>
          )}
        </dl>
        {fallback?.note && <p className="text-sm">{fallback.note}</p>}
        {count?.undone && <p>Count undone</p>}
        {count?.closed_at && (
          <p>
            Marked as matching · {new Date(count.closed_at).toLocaleString()}
          </p>
        )}
        {detail.data?.links.map((link) => (
          <div
            key={link.operation_id}
            className={cn(
              "flex items-center justify-between gap-2 border-t pt-2",
              tc.border,
            )}
          >
            <span className="min-w-0 break-words">
              {link.description}
              <small className={cn("mt-1 block text-xs", secondaryText)}>
                {link.date} · {money(link.covered, true)}
                {link.undone ? " · Undone" : ""}
              </small>
            </span>
            {canExplain && count?.kind === "legacy" && !link.undone && (
              <button
                type="button"
                className={cn(button, "shrink-0")}
                disabled={busy}
                onClick={() => undo.mutate(link.operation_id)}
              >
                Undo
              </button>
            )}
          </div>
        ))}
        {resolveLegacy && !!remaining && (
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <legend
              className={cn("mb-2 text-sm font-semibold", tc.textHighlight)}
            >
              Explain difference
            </legend>
            <div className="grid gap-2">
              {!prefill &&
                candidates
                  .filter((c) => !selection || selected === c)
                  .map((c) => (
                    <button
                      type="button"
                      key={c.kind + c.source_id}
                      aria-pressed={selected === c}
                      className={cn(
                        button,
                        "justify-between gap-3",
                        selected === c && tc.bgSurface,
                        selected === c && tc.borderActive,
                      )}
                      onClick={() => choose(c.kind + c.source_id)}
                    >
                      <span className="min-w-0 break-words text-left">
                        {c.description ||
                          (c.kind === "transfer" ? "Transfer" : "Purchase")}
                        <small className={cn("block text-xs", secondaryText)}>
                          {c.date}
                        </small>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {money(c.amount, true)}
                      </span>
                    </button>
                  ))}
              {!prefill && selection && candidates.length > 0 && (
                <button
                  type="button"
                  className={cn(button, "justify-self-start")}
                  onClick={() => choose("")}
                >
                  Change receipt
                </button>
              )}
            </div>
            {enterNew && (
              <div
                className={cn(
                  "grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-x-3 gap-y-3 text-sm",
                  secondaryText,
                )}
              >
                <label className="col-span-2">
                  Purchase
                  <input
                    className={field}
                    maxLength={500}
                    readOnly={!!frozenOperationId && !!prefill?.description}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
                <label>
                  Amount
                  <input
                    className={field}
                    type="text"
                    inputMode="decimal"
                    readOnly={!!frozenOperationId}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <label>
                  Date
                  <input
                    className={field}
                    type="date"
                    min={count?.previous_date ?? undefined}
                    max={count?.date}
                    readOnly={!!frozenOperationId}
                    value={selectedDate}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <label className="col-span-2">
                  Category
                  <select
                    className={field}
                    disabled={!!frozenOperationId}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    {!prefill?.split_requested && (
                      <option value="">Categorize later</option>
                    )}
                    {categories.data
                      ?.filter((c) => !c.parent_id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
            )}
            {(enterNew || selected) && (
              <>
                <label
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-xl px-2 text-sm leading-snug",
                    tc.textHighlight,
                    tc.bgSurface,
                  )}
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-[var(--neo-accent)]"
                    checked={beforeCount}
                    onChange={(e) => setBeforeCount(e.target.checked)}
                  />
                  Occurred between these counts
                </label>
                {oversized && (
                  <label
                    className={cn(
                      "flex min-h-11 items-center gap-3 rounded-xl px-2 text-sm leading-snug",
                      tc.textHighlight,
                      tc.bgSurface,
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-[var(--neo-accent)]"
                      checked={partial}
                      onChange={(e) => setPartial(e.target.checked)}
                    />
                    Cover {money(Math.abs(covered))} of{" "}
                    {money(Math.abs(leg ?? 0))}
                  </label>
                )}
              </>
            )}
          </fieldset>
        )}
      </div>
      {resolveLegacy && !!remaining && (enterNew || selected) && (
        <footer
          className={cn(
            "shrink-0 space-y-2 border-t px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
            tc.bgPage,
            tc.border,
          )}
        >
          {leg != null && leg !== 0 && Number.isFinite(leg) && (
            <div
              className={cn(
                "flex justify-between gap-3 text-sm",
                secondaryText,
              )}
            >
              <span>Wallet change</span>
              <span
                className={cn("font-medium tabular-nums", tc.textHighlight)}
              >
                {money(net, true)}
              </span>
            </div>
          )}
          <button
            type="button"
            className="wallet-primary min-h-11 w-full rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-50"
            disabled={!valid || busy}
            onClick={submit}
          >
            {busy ? "Saving" : "Explain difference"}
          </button>
        </footer>
      )}
    </div>
  );
}

export function ObservationSummary({
  count,
  currency,
}: {
  count: WalletObservation;
  currency?: string | null;
}) {
  const tc = useThemeClasses();
  const money = (value: number, signed = false) =>
    `${value < 0 ? "−" : signed && value > 0 ? "+" : ""}${getCurrencySymbol(currency)}${Math.abs(value).toFixed(2)}`;
  const historical = count.superseded || count.undone;
  const fields = [
    ["First counted", money(count.initial_counted)],
    ["Expected at first count", money(count.initial_expected)],
    ["Original gap", money(count.original_gap, true)],
    ...(count.counted !== count.initial_counted
      ? [["Last counted", money(count.counted)]]
      : []),
    [
      historical
        ? "Expected then"
        : count.closed
          ? "Expected at close"
          : "Expected now",
      money(count.current_expected),
    ],
    [
      historical ? "Gap then" : count.closed ? "Gap at close" : "Remaining gap",
      money(count.remaining, true),
    ],
  ];
  const status = count.undone
    ? "Undone"
    : count.superseded
      ? "Count updated"
      : count.closed
        ? "Marked as matching"
        : "Open count";
  return (
    <>
      <div className="space-y-1">
        <p className={cn("text-base font-semibold", tc.textHighlight)}>
          {status}
        </p>
        <p className={cn("text-sm", tc.isPink ? tc.text : tc.textMuted)}>
          Counted {new Date(count.at).toLocaleString()}
        </p>
        {count.closed_at && (
          <p className={cn("text-sm", tc.isPink ? tc.text : tc.textMuted)}>
            Closed {new Date(count.closed_at).toLocaleString()}
          </p>
        )}
      </div>
      <dl
        className={cn(
          "divide-y rounded-2xl border px-3 py-1",
          tc.surfaceBg,
          tc.border,
        )}
      >
        {fields.map(([label, value]) => (
          <div
            key={label}
            className={cn(
              "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2",
              tc.border,
            )}
          >
            <dt className={cn("text-sm", tc.isPink ? tc.text : tc.textMuted)}>
              {label}
            </dt>
            <dd
              className={cn(
                "break-all text-right font-semibold tabular-nums",
                tc.textHighlight,
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
