"use client";

import { SaveIcon, Trash2Icon } from "@/components/icons/FuturisticIcons";
import HandoffActions from "./HandoffActions";
import BlurredAmount from "@/components/ui/BlurredAmount";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/shared/Sheet";
import { cn } from "@/lib/utils";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import {
  useDeleteTransfer,
  useUpdateTransfer,
  type Transfer,
} from "@/features/transfers/hooks";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { isToday, isYesterday, yyyyMmDd } from "@/lib/utils/date";
import { ArrowRight } from "lucide-react";
import { useState } from "react";

type EditField = "date" | "description" | null;

type Props = {
  transfer: Transfer;
  onClose: () => void;
  currentUserId?: string;
};

export default function TransferDetailModal({
  transfer,
  onClose,
  currentUserId,
}: Props) {
  const themeClasses = useThemeClasses();
  const { data: household } = useHouseholdMembers();
  const partnerName =
    household?.members.find((member) => !member.isCurrentUser)?.displayName ||
    "Partner";
  const viewer = household?.currentUserId ?? currentUserId;
  function endpointLabel(id: string | null) {
    const mine =
      id === viewer ||
      (!viewer &&
        id ===
          (transfer.is_recipient
            ? transfer.recipient_user_id
            : transfer.user_id));
    return (
      <span
        className={
          mine === themeClasses.isPink ? "text-pink-400" : "text-blue-400"
        }
      >
        {mine ? "You" : partnerName}
      </span>
    );
  }
  const [relatedReceipt, setRelatedReceipt] = useState<Transfer | null>(null);
  const [editingField, setEditingField] = useState<EditField>(null);
  const detailRow = cn(
    "flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2",
    themeClasses.surfaceBg,
  );

  const isOwner = transfer.is_owner;
  const isHousehold = transfer.transfer_type === "household";
  // Each leg in its own units: the source sends `amount`, a conversion
  // lands as `to_amount` in the destination's currency (BUD-96 receipt).
  const fromSymbol = getCurrencySymbol(transfer.from_account_currency);
  const isConversion = transfer.to_amount != null;

  const updateMutation = useUpdateTransfer(transfer);
  const deleteMutation = useDeleteTransfer(transfer);

  const [formData, setFormData] = useState({
    amount: transfer.amount.toString(),
    description: transfer.description || "",
    date: transfer.date,
  });

  const humanDate = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    const exact = d.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    if (isToday(d)) return `Today · ${exact}`;
    if (isYesterday(d)) return `Yesterday · ${exact}`;
    return exact;
  };

  const handleSave = () => {
    onClose();
    updateMutation.mutate({
      id: transfer.id,
      expected_updated_at: transfer.updated_at,
      amount: parseFloat(formData.amount),
      description: formData.description || undefined,
      date: formData.date,
    });
  };

  const handleDelete = () => {
    if (!confirm("Delete this transfer?")) return;
    onClose();
    deleteMutation.mutate(transfer.id);
  };

  if (relatedReceipt)
    return (
      <TransferDetailModal
        key={relatedReceipt.id}
        transfer={relatedReceipt}
        currentUserId={currentUserId}
        onClose={() => setRelatedReceipt(null)}
      />
    );

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className={cn(
          "z-[10050] mx-auto flex max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-t-3xl px-0 pb-0 sm:max-w-lg sm:rounded-t-3xl [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-xl",
          themeClasses.bgPage,
          themeClasses.border,
          themeClasses.text,
        )}
      >
        <SheetHeader className="shrink-0 px-4 pt-4 pb-3 pr-16">
          <SheetTitle
            className={cn(
              "break-words text-xl font-semibold",
              themeClasses.text,
            )}
          >
            {isHousehold
              ? transfer.is_owner
                ? `To ${partnerName}`
                : transfer.is_recipient
                  ? `From ${partnerName}`
                  : "Transfer"
              : "Transfer details"}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Amount */}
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
                  {fromSymbol}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  aria-label="Transfer amount"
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
                  "break-words text-4xl font-semibold tabular-nums",
                  themeClasses.textHighlight,
                )}
              >
                <BlurredAmount>
                  {fromSymbol}
                  {transfer.amount.toFixed(2)}
                </BlurredAmount>
              </p>
            )}
          </div>

          {/* Accounts (read-only) */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 py-1">
            <div className="min-w-0 break-words text-center">
              <p className={`text-xs ${themeClasses.textMuted}`}>From</p>
              <p className={`text-sm font-medium ${themeClasses.text}`}>
                {isHousehold && (
                  <>{endpointLabel(transfer.from_account_user_id)} · </>
                )}
                {transfer.from_account_name}
              </p>
            </div>
            <ArrowRight className={cn("size-4", themeClasses.textMuted)} />
            <div className="min-w-0 break-words text-center">
              <p className={`text-xs ${themeClasses.textMuted}`}>To</p>
              <p className={`text-sm font-medium ${themeClasses.text}`}>
                {isHousehold && (
                  <>{endpointLabel(transfer.to_account_user_id)} · </>
                )}
                {transfer.to_account_name}
              </p>
            </div>
          </div>

          {/* Fields */}
          <div className="space-y-1">
            {/* Date Row */}
            <div>
              <button
                onClick={() =>
                  isOwner &&
                  setEditingField(editingField === "date" ? null : "date")
                }
                disabled={!isOwner}
                className={cn(
                  "w-full text-left",
                  detailRow,
                  isOwner && themeClasses.hoverBgSubtle,
                )}
              >
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Date
                </span>
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-medium ${themeClasses.text}`}>
                    {humanDate(formData.date)}
                  </span>
                  {isOwner && (
                    <span
                      className={cn(
                        "transition-transform",
                        themeClasses.textMuted,
                        editingField === "date" && "rotate-90",
                      )}
                    >
                      ›
                    </span>
                  )}
                </div>
              </button>
              {editingField === "date" && (
                <div
                  className={cn(
                    "mt-2 rounded-xl border p-2",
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
                    className="rounded-md"
                  />
                </div>
              )}
            </div>

            {/* Conversion: both legs in their own currency */}
            {isConversion && (
              <div className={detailRow}>
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Received
                </span>
                <BlurredAmount blurIntensity="sm">
                  <span className={`text-sm font-medium ${themeClasses.text}`}>
                    {getCurrencySymbol(transfer.to_account_currency)}
                    {Number(transfer.to_amount).toFixed(2)}
                    {transfer.exchange_rate != null && (
                      <span
                        className={`ml-2 text-xs ${themeClasses.textMuted}`}
                      >
                        @ {Number(transfer.exchange_rate).toFixed(4)}
                      </span>
                    )}
                  </span>
                </BlurredAmount>
              </div>
            )}

            {/* Description */}
            {isOwner ? (
              <div className={cn("rounded-xl", themeClasses.surfaceBg)}>
                <input
                  type="text"
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  aria-label="Transfer note"
                  placeholder="Add note"
                  className={cn(
                    "min-h-11 w-full rounded-xl bg-transparent px-3 text-base",
                    themeClasses.text,
                    themeClasses.placeholder,
                  )}
                />
              </div>
            ) : transfer.description ? (
              <div className={detailRow}>
                <span className={`text-sm ${themeClasses.textMuted}`}>
                  Note
                </span>
                <span className={`text-sm ${themeClasses.text}`}>
                  {transfer.description}
                </span>
              </div>
            ) : null}

            {isHousehold &&
              (transfer.fee_amount > 0 || transfer.returned_amount > 0) && (
                <div className={themeClasses.textMuted}>
                  {transfer.returned_amount > 0 && (
                    <p>
                      Returned {fromSymbol}
                      {transfer.returned_amount.toFixed(2)}
                    </p>
                  )}
                  {transfer.fee_amount > 0 && (
                    <p>
                      Recorded fee {fromSymbol}
                      {transfer.fee_amount.toFixed(2)}
                    </p>
                  )}
                </div>
              )}
            {isHousehold && (transfer.is_owner || transfer.is_recipient) && (
              <HandoffActions transfer={transfer} onOpen={setRelatedReceipt} />
            )}
          </div>
        </div>

        {isOwner && (
          <div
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
              <Trash2Icon className="size-4" />{" "}
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={updateMutation.isPending}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold",
                "wallet-primary",
              )}
            >
              <SaveIcon className="size-4" />{" "}
              {updateMutation.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
