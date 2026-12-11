"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useUser } from "@/contexts/UserContext";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { ArrowUpLeft, Link2, Plus, ReceiptText } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  durableTransferWrite,
  transferKeys,
  useCreateTransfer,
  type Transfer,
} from "@/features/transfers/hooks";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import { ToastIcons } from "@/lib/toastIcons";

import { format } from "date-fns";

type Mode = "return" | "purchase" | "fee" | "link" | null;
type Purchase = {
  id: string;
  date: string;
  amount: number;
  description: string;
};
type Handoff = {
  seen_at?: string | null;
  candidates: Purchase[];
  linked: (Purchase & { link_id: string; created_purchase: boolean })[];
  categories: { id: string; name: string }[];
  returns: { id: string; date: string; amount: number }[];
};

export default function HandoffActions({
  transfer,
  onOpen,
}: {
  transfer: Transfer;
  onOpen: (row: Transfer) => void;
}) {
  const tc = useThemeClasses();
  const action = cn(
    "flex min-h-11 min-w-0 items-center gap-2 rounded-xl border px-3 text-left text-sm font-medium focus-visible:outline-none",
    tc.border,
    tc.surfaceBg,
    tc.text,
    tc.buttonFocus,
    tc.hoverBgSubtle,
  );
  const field = cn(
    "mt-1 h-11 w-full min-w-0 max-w-full rounded-lg border px-3 text-base",
    tc.formControlBg,
    tc.text,
  );
  const viewer = useUser()?.id;
  const qc = useQueryClient();
  const create = useCreateTransfer();
  const [mode, setMode] = useState<Mode>(null);
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [operation, setOperation] = useState(() => crypto.randomUUID());
  const endpoint = `/api/transfers/${transfer.id}`;
  const wallet = transfer.is_recipient
    ? transfer.to_account_id
    : transfer.from_account_id;
  const walletName = transfer.is_recipient
    ? transfer.to_account_name
    : transfer.from_account_name;
  const currency = transfer.is_recipient
    ? transfer.to_account_currency
    : transfer.from_account_currency;
  const query = useQuery({
    queryKey: transferKeys.handoff(transfer.id, viewer ?? "", date),
    enabled: !!viewer,
    queryFn: async (): Promise<Handoff> => {
      const response = await fetch(
        `${endpoint}?handoff=1&before=${encodeURIComponent(date)}`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error("Receipts unavailable");
      return response.json();
    },
  });
  const refreshed = () => {
    void qc.invalidateQueries({ queryKey: transferKeys.all });
    void qc.invalidateQueries({ queryKey: qk.transactionHistory() });
    void qc.invalidateQueries({ queryKey: qk.todayTransactions() });
    invalidateAccountData(qc, wallet);
  };
  function choose(next: Mode) {
    setMode(next);
    setError("");
    setSelection("");
    setAmount("");
    setOperation(crypto.randomUUID());
    setNote(next === "fee" ? "Transfer fee" : "");
  }
  async function openRelated(id: string) {
    try {
      const response = await fetch(`/api/transfers/${id}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Receipt unavailable");
      onOpen(await response.json());
    } catch {
      setError("Receipt unavailable");
    }
  }
  async function undo(linkId: string) {
    setBusy(true);
    try {
      await durableTransferWrite(
        endpoint,
        "POST",
        { id: linkId, actor_id: viewer, undo: true },
        "Undo purchase link",
      );
      refreshed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Undo pending");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!viewer || busy) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "return") {
        await create.mutateAsync({
          id: operation,
          from_account_id: transfer.to_account_id,
          to_account_id: transfer.from_account_id,
          transfer_type: "household",
          recipient_user_id: transfer.user_id,
          amount: Number(amount),
          date,
          return_of: transfer.id,
        });
      } else {
        const entry =
          mode === "link"
            ? { transaction_id: selection }
            : {
                amount: Number(amount),
                date,
                description: note,
                category_id: selection,
              };
        await durableTransferWrite(
          endpoint,
          "POST",
          { actor_id: viewer, id: operation, entry },
          "Purchase receipt",
        );
        toast.success(mode === "link" ? "Purchase linked" : "Purchase logged", {
          icon: ToastIcons.create,
          duration: 4000,
          action: { label: "Undo", onClick: () => void undo(operation) },
        });
      }
      refreshed();
      choose(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Receipt pending");
    } finally {
      setBusy(false);
    }
  }
  const positive = /^\d+(\.\d+)?$/.test(amount) && Number(amount) > 0;
  const ready =
    mode === "link"
      ? !!selection
      : positive && !!date && (mode === "return" || !!selection);
  const canSpend =
    (transfer.is_recipient
      ? transfer.to_account_type
      : transfer.from_account_type) === "expense";
  return (
    <div className="space-y-3">
      {query.data?.seen_at && (
        <p className={cn("mt-3 text-xs", tc.textMuted)}>
          Seen · {new Date(query.data.seen_at).toLocaleDateString()}
        </p>
      )}
      {transfer.return_of && (
        <button
          type="button"
          className={action}
          onClick={() => void openRelated(transfer.return_of!)}
        >
          Original handoff
        </button>
      )}
      {query.data?.returns.map((row) => (
        <button
          type="button"
          className={action}
          key={row.id}
          onClick={() => void openRelated(row.id)}
        >
          Return · {row.amount} {currency} · {row.date}
        </button>
      ))}
      {query.data?.linked.map((row) => (
        <div
          key={row.link_id}
          className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
        >
          <a
            className={cn(action, "break-words")}
            href={`/dashboard?openId=${row.id}`}
          >
            {row.description || "Purchase"} · {row.amount} {currency}
          </a>
          <button
            type="button"
            className={action}
            disabled={busy}
            onClick={() => void undo(row.link_id)}
          >
            {row.created_purchase ? "Undo purchase" : "Unlink"}
          </button>
        </div>
      ))}
      {!mode && (
        <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
          {transfer.is_recipient && !transfer.return_of && (
            <button
              type="button"
              className={action}
              onClick={() => choose("return")}
            >
              <ArrowUpLeft
                className={cn("size-4 shrink-0", tc.textHighlight)}
                aria-hidden
              />{" "}
              Return cash
            </button>
          )}
          {canSpend && (
            <>
              <button
                type="button"
                className={action}
                onClick={() => choose("purchase")}
              >
                <Plus
                  className={cn("size-4 shrink-0", tc.textHighlight)}
                  aria-hidden
                />{" "}
                Log purchase
              </button>
              <button
                type="button"
                className={action}
                onClick={() => choose("link")}
              >
                <Link2
                  className={cn("size-4 shrink-0", tc.textHighlight)}
                  aria-hidden
                />{" "}
                Link purchase
              </button>
              <button
                type="button"
                className={action}
                onClick={() => choose("fee")}
              >
                <ReceiptText
                  className={cn("size-4 shrink-0", tc.textHighlight)}
                  aria-hidden
                />{" "}
                Log fee
              </button>
            </>
          )}
        </div>
      )}
      {mode && (
        <div className={cn("space-y-3 rounded-xl border p-3", tc.border)}>
          <p className={cn("text-sm font-medium", tc.textHighlight)}>
            {walletName} · {currency}
          </p>
          <label className={cn("block min-w-0 text-sm", tc.textMuted)}>
            {mode === "link" ? "On or before" : "Date"}
            <Input
              className={field}
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setSelection("");
              }}
            />
          </label>
          {mode !== "link" && (
            <label className={cn("block min-w-0 text-sm", tc.textMuted)}>
              Amount
              <Input
                className={field}
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          )}
          {(mode === "purchase" || mode === "fee") && (
            <>
              <label className={cn("block min-w-0 text-sm", tc.textMuted)}>
                Description
                <Input
                  className={field}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                />
              </label>
              <label className={cn("block min-w-0 text-sm", tc.textMuted)}>
                Category
                <select
                  className={field}
                  value={selection}
                  onChange={(e) => setSelection(e.target.value)}
                >
                  <option value="">Choose category</option>
                  {query.data?.categories.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {mode === "link" && (
            <label className={cn("block min-w-0 text-sm", tc.textMuted)}>
              Purchase
              <select
                className={field}
                value={selection}
                onChange={(e) => setSelection(e.target.value)}
              >
                <option value="">Choose receipt</option>
                {query.data?.candidates.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.date} · {t.description || "Purchase"} · {t.amount}{" "}
                    {currency}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={cn(
                "min-h-11 rounded-xl px-3 text-sm font-semibold disabled:opacity-50",
                "wallet-primary",
              )}
              disabled={busy || !ready}
              onClick={() => void save()}
            >
              {busy
                ? "Saving…"
                : mode === "link"
                  ? "Link"
                  : mode === "return"
                    ? "Return"
                    : "Save"}
            </button>
            <button
              type="button"
              className={cn(action, "justify-center")}
              disabled={busy}
              onClick={() => choose(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {(error || query.isError) && (
        <p role="alert" className={cn("text-sm", tc.textMuted)}>
          {error || "Receipts unavailable"}
        </p>
      )}
    </div>
  );
}
