"use client";

import {
  ArrowRightIcon,
  DollarSignIcon,
} from "@/components/icons/FuturisticIcons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccounts, useHouseholdAccounts } from "@/features/accounts/hooks";
import { useCreateTransfer } from "@/features/transfers/hooks";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { AccountType } from "@/types/domain";
import { format } from "date-fns";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Get the display color for an account type
 */
function getAccountTypeColor(type: AccountType): string {
  switch (type) {
    case "income":
      return "bg-green-500";
    case "saving":
      return "bg-purple-500";
    case "expense":
    default:
      return "bg-blue-500";
  }
}

/**
 * Get the text color for an account type
 */
function getAccountTypeTextColor(type: AccountType): string {
  switch (type) {
    case "income":
      return "text-green-500";
    case "saving":
      return "text-purple-500";
    case "expense":
    default:
      return "text-blue-500";
  }
}

interface TransferDialogProps {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** "Move money" from a Wallet card opens with that Wallet selected. */
  defaultFromAccountId?: string;
}

export default function TransferDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  defaultFromAccountId,
}: TransferDialogProps) {
  const themeClasses = useThemeClasses();
  const { data: allAccounts = [] } = useAccounts();
  const { data: allHouseholdAccounts = [] } = useHouseholdAccounts();
  const { data: householdData } = useHouseholdMembers();
  const createTransfer = useCreateTransfer();

  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpenRaw = onOpenChange ?? setInternalOpen;

  const [transferType, setTransferType] = useState<"self" | "household">(
    "self",
  );
  const [fromAccountId, setFromAccountId] = useState<string>("");
  const [toAccountId, setToAccountId] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [returnedAmount, setReturnedAmount] = useState("");
  // Cross-currency conversion transfers only: what the destination account
  // actually receives. User-overridable so they can round to what a cash
  // exchange booth actually gave them.
  const [toAmountOverride, setToAmountOverride] = useState("");

  const hasPartner = householdData?.hasPartner ?? false;
  const partner = householdData?.members.find((m) => !m.isCurrentUser);

  // Own + partner public accounts (for the "From" dropdown)
  const accessibleAccounts = allAccounts.filter((a) => a.visible !== false);
  // ALL partner accounts regardless of is_public (for household transfer destination)
  const partnerAccounts = allHouseholdAccounts.filter(
    (a) => partner && a.user_id === partner.id && a.visible !== false,
  );

  // Filter accounts for destination dropdown
  const availableDestinations =
    transferType === "household"
      ? partnerAccounts
      : accessibleAccounts.filter((a) => a.id !== fromAccountId);

  // Get account details for display (search all household accounts so partner picks resolve)
  const allVisible = [
    ...accessibleAccounts,
    ...partnerAccounts.filter((a) => !accessibleAccounts.some((b) => b.id === a.id)),
  ];
  const fromAccount = allVisible.find((a) => a.id === fromAccountId);
  const toAccount = allVisible.find((a) => a.id === toAccountId);

  const parsedAmount = parseFloat(amount) || 0;
  const parsedReturned = parseFloat(returnedAmount) || 0;

  // Fee is auto-calculated: amount sent - amount returned = fee (what partner actually spent)
  const parsedFee = parsedReturned > 0 ? parsedAmount - parsedReturned : 0;

  // Net amount for preview
  const senderNet = parsedAmount - parsedReturned;

  const fromCurrency = fromAccount?.currency ?? "USD";
  const toCurrency = toAccount?.currency ?? "USD";
  const fromCurrencySymbol = getCurrencySymbol(fromCurrency);
  // Conversion only composes with self transfers — household fee/returned
  // math (see API) assumes a single currency.
  const needsConversion =
    transferType === "self" &&
    !!fromAccount &&
    !!toAccount &&
    fromCurrency !== toCurrency;

  const fromRate = Number(fromAccount?.exchange_rate ?? 1);
  const toRate = Number(toAccount?.exchange_rate ?? 1);
  const suggestedToAmount =
    needsConversion && parsedAmount > 0
      ? Math.round(((parsedAmount * fromRate) / toRate) * 100) / 100
      : 0;
  const effectiveToAmountStr =
    toAmountOverride !== ""
      ? toAmountOverride
      : suggestedToAmount > 0
        ? suggestedToAmount.toFixed(2)
        : "";
  const parsedToAmount = parseFloat(effectiveToAmountStr) || 0;
  const effectiveRate =
    parsedAmount > 0 && parsedToAmount > 0 ? parsedToAmount / parsedAmount : 0;

  const setOpen = (next: boolean) => {
    if (next && !fromAccountId && defaultFromAccountId) {
      setFromAccountId(defaultFromAccountId);
    }
    setOpenRaw(next);
  };

  // Self transfers only: flip the arrow so the selected Wallet can receive.
  const canSwap =
    transferType === "self" && !!fromAccountId && !!toAccountId;
  const swapDirection = () => {
    if (!canSwap) return;
    setFromAccountId(toAccountId);
    setToAccountId(fromAccountId);
    setToAmountOverride("");
  };

  const resetForm = () => {
    setTransferType("self");
    setFromAccountId("");
    setToAccountId("");
    setAmount("");
    setDescription("");
    setDate(format(new Date(), "yyyy-MM-dd"));
    setReturnedAmount("");
    setToAmountOverride("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!fromAccountId || !toAccountId) {
      toast.error("Please select both accounts");
      return;
    }

    if (!amount || parsedAmount <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }

    if (transferType === "household") {
      if (parsedReturned > parsedAmount) {
        toast.error("Returned amount cannot exceed the transfer amount");
        return;
      }
    }

    if (needsConversion && parsedToAmount <= 0) {
      toast.error(`Enter how much ${toCurrency} the destination received`);
      return;
    }

    // Optimistic: balances and the list move now; the hook confirms, retries
    // the same request when the network is slow, and toasts the outcome.
    createTransfer.mutate({
      from_account_id: fromAccountId,
      to_account_id: toAccountId,
      amount: parsedAmount,
      description: description || undefined,
      date,
      transfer_type: transferType,
      recipient_user_id:
        transferType === "household" ? partner?.id : undefined,
      fee_amount: transferType === "household" ? parsedFee : undefined,
      returned_amount:
        transferType === "household" ? parsedReturned : undefined,
      to_amount: needsConversion ? parsedToAmount : undefined,
    });

    resetForm();
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle
            className={cn(
              "text-xl flex items-center gap-2",
              themeClasses.dialogTitle,
            )}
          >
            <ArrowRightIcon className={cn("h-5 w-5", themeClasses.glow)} />
            Transfer Between Accounts
          </DialogTitle>
          <DialogDescription>
            Move money between accounts or to your partner.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {/* Transfer Type Toggle */}
          {hasPartner && (
            <div className="space-y-2">
              <Label className="text-sm font-medium">Transfer Type</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTransferType("self");
                    setToAccountId("");
                    setReturnedAmount("");
                  }}
                  className={cn(
                    "px-3 py-2 rounded-lg text-sm font-medium border transition-all",
                    transferType === "self"
                      ? "bg-cyan-500/20 border-cyan-500 text-cyan-400"
                      : "border-border/50 text-muted-foreground hover:border-border",
                  )}
                >
                  My Accounts
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTransferType("household");
                    setToAccountId("");
                  }}
                  className={cn(
                    "px-3 py-2 rounded-lg text-sm font-medium border transition-all",
                    transferType === "household"
                      ? "bg-purple-500/20 border-purple-500 text-purple-400"
                      : "border-border/50 text-muted-foreground hover:border-border",
                  )}
                >
                  To {partner?.displayName || "Partner"}
                </button>
              </div>
            </div>
          )}

          {/* From Account */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">From Account</Label>
            <Select
              value={fromAccountId}
              onValueChange={(v) => {
                setFromAccountId(v);
                setToAmountOverride("");
              }}
            >
              <SelectTrigger className="h-11">
                <SelectValue placeholder="Select source account" />
              </SelectTrigger>
              <SelectContent>
                {accessibleAccounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          "w-2 h-2 rounded-full",
                          getAccountTypeColor(a.type),
                        )}
                      />
                      {a.name}
                      <span className="text-xs text-muted-foreground ml-1">
                        ({a.type})
                      </span>
                      {partner && a.user_id === partner.id && (
                        <span className="text-xs text-emerald-400 ml-1">
                          Shared
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Direction arrow — tap to swap From and To (self transfers) */}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={swapDirection}
              disabled={!canSwap}
              aria-label="Swap direction"
              className={cn(
                "p-2 rounded-full transition-transform",
                themeClasses.surfaceBg,
                canSwap && "active:scale-90",
              )}
            >
              <ArrowRightIcon
                className={cn(
                  "h-5 w-5 rotate-90",
                  transferType === "household"
                    ? "text-purple-400"
                    : themeClasses.text,
                )}
              />
            </button>
          </div>

          {/* To Account */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              To Account
              {transferType === "household" && partner && (
                <span className="text-purple-400 ml-1">
                  ({partner.displayName}&apos;s)
                </span>
              )}
            </Label>
            <Select
              value={toAccountId}
              onValueChange={(v) => {
                setToAccountId(v);
                setToAmountOverride("");
              }}
              disabled={!fromAccountId}
            >
              <SelectTrigger className="h-11">
                <SelectValue
                  placeholder={
                    !fromAccountId
                      ? "Select source first"
                      : transferType === "household"
                        ? `Select ${partner?.displayName || "partner"}'s account`
                        : "Select destination account"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {availableDestinations.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          "w-2 h-2 rounded-full",
                          getAccountTypeColor(a.type),
                        )}
                      />
                      {a.name}
                      <span className="text-xs text-muted-foreground ml-1">
                        ({a.type})
                      </span>
                      {partner && a.user_id === partner.id && (
                        <span className="text-xs text-emerald-400 ml-1">
                          Shared
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
                {availableDestinations.length === 0 && fromAccountId && (
                  <div className="px-3 py-2 text-sm text-muted-foreground">
                    {transferType === "household"
                      ? "No partner accounts found"
                      : "No other accounts available"}
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>

          {/* Amount */}
          <div className="space-y-2">
            <Label className="text-sm font-medium flex items-center gap-2">
              <DollarSignIcon className={cn("h-4 w-4", themeClasses.glow)} />
              Amount
              {fromAccount && fromCurrency !== "USD" && (
                <span className="text-xs text-blue-400 font-normal">
                  ({fromCurrency})
                </span>
              )}
              {transferType === "household" && (
                <span className="text-xs text-muted-foreground font-normal">
                  (total sent)
                </span>
              )}
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold">
                {fromCurrencySymbol}
              </span>
              <Input
                type="text"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={cn(
                  fromCurrencySymbol.length > 1 ? "pl-14" : "pl-8",
                  "h-11 text-lg font-semibold",
                  themeClasses.inputFocusForce,
                )}
              />
            </div>
          </div>

          {/* Cross-currency conversion */}
          {needsConversion && (
            <div className="space-y-2 p-3 rounded-lg border border-blue-500/20 bg-blue-500/5">
              <Label className="text-sm font-medium">
                {toAccount?.name} receives ({toCurrency})
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold text-xs">
                  {toCurrency}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={effectiveToAmountStr}
                  onChange={(e) => setToAmountOverride(e.target.value)}
                  className={cn(
                    "pl-14 h-11 text-lg font-semibold",
                    themeClasses.inputFocusForce,
                  )}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Suggested from account rates — override to match what the
                exchange actually gave you.
                {effectiveRate > 0 && (
                  <>
                    {" "}
                    Effective rate: 1 {fromCurrency} = {effectiveRate.toFixed(4)}{" "}
                    {toCurrency}
                  </>
                )}
              </p>
            </div>
          )}

          {/* Household-specific: Returned Amount */}
          {transferType === "household" && (
            <div className="space-y-2 p-3 rounded-lg border border-purple-500/20 bg-purple-500/5">
              <Label className="text-sm font-medium">
                Returned Back{" "}
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold">
                  {fromCurrencySymbol}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={returnedAmount}
                  onChange={(e) => setReturnedAmount(e.target.value)}
                  className={cn(fromCurrencySymbol.length > 1 ? "pl-14" : "pl-8", "h-10")}
                />
              </div>
              {parsedReturned > 0 && parsedAmount > 0 && (
                <p className="text-xs text-muted-foreground">
                  Fee auto-calculated:{" "}
                  <span className="text-red-400 font-medium">
                    {fromCurrencySymbol}
                    {parsedFee.toFixed(2)}
                  </span>
                </p>
              )}
            </div>
          )}

          {/* Description */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              Description{" "}
              <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              placeholder={
                transferType === "household"
                  ? "e.g., Groceries money, Rent share"
                  : "e.g., Monthly savings, Wallet refill"
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="h-11"
            />
          </div>

          {/* Date */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Date</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-11"
            />
          </div>

          {/* Summary Preview */}
          {fromAccount && toAccount && amount && parsedAmount > 0 && (
            <div
              className={cn("p-3 rounded-lg text-sm", themeClasses.surfaceBg)}
            >
              {transferType === "self" ? (
                <p className="font-medium">
                  <span className={getAccountTypeTextColor(fromAccount.type)}>
                    {fromAccount.name}
                  </span>{" "}
                  <span className="text-red-400">
                    -{parsedAmount.toFixed(2)} {fromCurrency}
                  </span>{" "}
                  →{" "}
                  <span className={getAccountTypeTextColor(toAccount.type)}>
                    {toAccount.name}
                  </span>{" "}
                  <span className="text-green-500">
                    +
                    {needsConversion
                      ? parsedToAmount.toFixed(2)
                      : parsedAmount.toFixed(2)}{" "}
                    {toCurrency}
                  </span>
                </p>
              ) : (
                <div className="space-y-1">
                  <p className="font-medium">
                    <span className="text-green-500">
                      {fromCurrencySymbol}
                      {parsedAmount.toFixed(2)}
                    </span>{" "}
                    →{" "}
                    <span className="text-purple-400">
                      {partner?.displayName}
                    </span>
                  </p>
                  {parsedReturned > 0 && (
                    <div className="text-xs space-y-0.5 border-t border-border/30 pt-1">
                      <p>
                        Returned:{" "}
                        <span className="text-green-400">
                          +{fromCurrencySymbol}
                          {parsedReturned.toFixed(2)}
                        </span>
                        {" · "}Fee:{" "}
                        <span className="text-red-400">
                          {fromCurrencySymbol}
                          {parsedFee.toFixed(2)}
                        </span>
                      </p>
                      <p>
                        You net:{" "}
                        <span className="text-cyan-400 font-semibold">
                          -{fromCurrencySymbol}
                          {senderNet.toFixed(2)}
                        </span>
                        {" · "}
                        {partner?.displayName} net:{" "}
                        <span className="text-purple-400 font-semibold">
                          -{fromCurrencySymbol}
                          {parsedFee.toFixed(2)}
                        </span>
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resetForm();
                setOpen(false);
              }}
              disabled={createTransfer.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                createTransfer.isPending ||
                !fromAccountId ||
                !toAccountId ||
                !amount ||
                parseFloat(amount) <= 0 ||
                (needsConversion && parsedToAmount <= 0)
              }
            >
              {createTransfer.isPending ? (
                <span className="flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
                  Transferring...
                </span>
              ) : (
                "Transfer"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
