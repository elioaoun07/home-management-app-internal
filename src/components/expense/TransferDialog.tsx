"use client";

import {
  ArrowRightIcon,
  DollarSignIcon,
} from "@/components/icons/FuturisticIcons";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/shared/Sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUser } from "@/contexts/UserContext";
import { useAccounts, useHouseholdAccounts } from "@/features/accounts/hooks";
import { useCreateTransfer } from "@/features/transfers/hooks";
import {
  useAnswerTransferRequest,
  useCreateTransferRequest,
  useTransferRequests,
} from "@/features/transfers/requests";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { transferRequestSetup, TransferRequestSetupError } from "@/lib/transferRequestSetup";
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
  const field = cn(
    "min-h-11 w-full min-w-0 text-base",
    themeClasses.formControlBg,
    themeClasses.text,
  );
  const partnerColor = themeClasses.isPink ? "text-blue-400" : "text-pink-400";
  const toggle = (selected: boolean) =>
    cn(
      "min-h-11 min-w-0 break-words rounded-xl border px-3 py-2 text-sm font-medium",
      selected
        ? [
            themeClasses.borderActive,
            themeClasses.bgSurface,
            themeClasses.textHighlight,
          ]
        : [
            themeClasses.border,
            themeClasses.textMuted,
            themeClasses.hoverBgSubtle,
          ],
    );
  const { data: allAccounts = [] } = useAccounts();
  const { data: allHouseholdAccounts = [] } = useHouseholdAccounts();
  const { data: householdData } = useHouseholdMembers();
  const createTransfer = useCreateTransfer();
  const createRequest = useCreateTransferRequest();
  const answerRequest = useAnswerTransferRequest();
  const requestQuery = useTransferRequests();
  const viewerId = useUser()?.id;

  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpenRaw = onOpenChange ?? setInternalOpen;

  // "request": ask the partner to send money from their account to mine (BUD-98).
  const [transferType, setTransferType] = useState<
    "self" | "household" | "request"
  >("self");
  const isRequest = transferType === "request";
  const requestSetupMissing = requestQuery.error instanceof TransferRequestSetupError;
  const [fromAccountId, setFromAccountId] = useState(defaultFromAccountId ?? "");
  const [toAccountId, setToAccountId] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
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

  // A request comes from one of the partner's accounts into one of mine
  const myAccounts = accessibleAccounts.filter(
    (a) => !!viewerId && a.user_id === viewerId,
  );
  const sourceOptions = isRequest ? partnerAccounts : accessibleAccounts;
  const sourceCurrency = sourceOptions.find(
    (f) => f.id === fromAccountId,
  )?.currency;

  // Filter accounts for destination dropdown
  const availableDestinations =
    transferType === "household"
      ? partnerAccounts.filter(
          (a) => !fromAccountId || a.currency === sourceCurrency,
        )
      : isRequest
        ? myAccounts.filter(
            (a) => !fromAccountId || a.currency === sourceCurrency,
          )
        : accessibleAccounts.filter((a) => a.id !== fromAccountId);
  const myRequests = requestQuery.data?.filter((r) => r.direction === "outgoing") ?? [];

  // Get account details for display (search all household accounts so partner picks resolve)
  const allVisible = [
    ...accessibleAccounts,
    ...partnerAccounts.filter(
      (a) => !accessibleAccounts.some((b) => b.id === a.id),
    ),
  ];
  const fromAccount = allVisible.find((a) => a.id === fromAccountId);
  const toAccount = allVisible.find((a) => a.id === toAccountId);

  const parsedAmount = parseFloat(amount) || 0;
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
  const canSwap = transferType === "self" && !!fromAccountId && !!toAccountId;
  const swapDirection = () => {
    if (!canSwap) return;
    setFromAccountId(toAccountId);
    setToAccountId(fromAccountId);
    setToAmountOverride("");
  };

  const switchType = (next: "self" | "household" | "request") => {
    // Requests draw from the partner's accounts; the others from mine
    if (isRequest !== (next === "request")) {
      setFromAccountId(next === "request" ? "" : (defaultFromAccountId ?? ""));
    }
    setTransferType(next);
    setToAccountId("");
    setToAmountOverride("");
  };

  const resetForm = () => {
    setTransferType("self");
    setFromAccountId("");
    setToAccountId("");
    setAmount("");
    setDescription("");
    setDate(format(new Date(), "yyyy-MM-dd"));
    setToAmountOverride("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isRequest && (requestSetupMissing || createRequest.isPending)) return;

    if (!fromAccountId || !toAccountId) {
      toast.error("Choose both accounts");
      return;
    }

    if (!amount || parsedAmount <= 0) {
      toast.error("Please enter a valid amount");
      return;
    }

    if (transferType !== "self" && fromCurrency !== toCurrency) {
      toast.error("Choose accounts in the same currency");
      return;
    }

    if (isRequest) {
      // Nothing moves until the partner approves; the hook toasts with Undo.
      createRequest.mutate({
        id: crypto.randomUUID(),
        from_account_id: fromAccountId,
        to_account_id: toAccountId,
        amount: parsedAmount,
        description: description.trim() || undefined,
        currency: fromCurrency,
        payer_user_id: partner?.id,
      }, {
        onSuccess: () => {
          resetForm();
          setOpen(false);
        },
      });
      return;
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
      recipient_user_id: transferType === "household" ? partner?.id : undefined,
      to_amount: needsConversion ? parsedToAmount : undefined,
    });

    resetForm();
    setOpen(false);
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className={cn(
          "mx-auto gap-0 overflow-hidden rounded-t-3xl px-0 pb-0 sm:max-w-md [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-xl",
          themeClasses.bgPage,
          themeClasses.border,
          themeClasses.text,
        )}
      >
        <SheetHeader className="shrink-0 px-4 pt-4 pb-3 pr-16">
          <SheetTitle
            className={cn(
              "text-xl flex items-center gap-2",
              themeClasses.dialogTitle,
            )}
          >
            <ArrowRightIcon className={cn("h-5 w-5", themeClasses.glow)} />
            Move money
          </SheetTitle>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4">
            {/* Transfer Type Toggle */}
            {hasPartner && (
              <div className="space-y-2">
                <span className="sr-only">Transfer type</span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => switchType("self")}
                    aria-pressed={transferType === "self"}
                    className={toggle(transferType === "self")}
                  >
                    My accounts
                  </button>
                  <button
                    type="button"
                    onClick={() => switchType("household")}
                    aria-pressed={transferType === "household"}
                    className={toggle(transferType === "household")}
                  >
                    To{" "}
                    <span className={partnerColor}>
                      {partner?.displayName || "Partner"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchType("request")}
                    aria-pressed={isRequest}
                    className={toggle(isRequest)}
                  >
                    From{" "}
                    <span className={partnerColor}>
                      {partner?.displayName || "Partner"}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {isRequest && (requestQuery.isError || createRequest.error instanceof TransferRequestSetupError) && (
              <div className="flex items-center justify-between gap-2 text-sm">
                <span role="status">
                  {requestSetupMissing || createRequest.error instanceof TransferRequestSetupError
                    ? transferRequestSetup.error
                    : "Couldn’t load money requests."}
                </span>
                {requestQuery.isError && (
                  <button
                    type="button"
                    className={cn("min-h-11 px-3 font-semibold", themeClasses.textHighlight)}
                    disabled={requestQuery.isFetching}
                    onClick={() => void requestQuery.refetch()}
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {/* My open requests: Cancel while pending, a decline stays a week */}
            {isRequest && !requestSetupMissing && myRequests.length > 0 && (
              <ul className="space-y-2" aria-label="My requests">
                {myRequests.map((r) => {
                  const into = allVisible.find((a) => a.id === r.to_account_id);
                  return (
                    <li
                      key={r.id}
                      className={cn(
                        "flex min-h-11 items-center gap-2 rounded-xl border px-3 py-1.5 text-sm",
                        themeClasses.border,
                        themeClasses.bgSurface,
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-semibold tabular-nums">
                          {r.amount.toFixed(2)} {r.currency}
                        </span>
                        {into && (
                          <span className={themeClasses.textMuted}>
                            {" "}
                            → {into.name}
                          </span>
                        )}
                      </span>
                      {r.status === "pending" ? (
                        <button
                          type="button"
                          onClick={() =>
                            answerRequest.mutate({
                              request: r,
                              action: "cancel",
                            })
                          }
                          disabled={answerRequest.isPending}
                          className={cn(
                            "min-h-9 shrink-0 rounded-lg border px-3 text-xs font-medium disabled:opacity-50",
                            themeClasses.border,
                            themeClasses.text,
                            themeClasses.hoverBgSubtle,
                          )}
                        >
                          Cancel
                        </button>
                      ) : (
                        <span
                          className={cn(
                            "shrink-0 text-xs",
                            themeClasses.textMuted,
                          )}
                        >
                          Declined
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* From Account */}
            <div className="space-y-2">
              <Label className="text-sm font-medium">
                From account
                {isRequest && partner && (
                  <span className={cn("ml-1", partnerColor)}>
                    ({partner.displayName}&apos;s)
                  </span>
                )}
              </Label>
              <Select
                value={fromAccountId}
                onValueChange={(v) => {
                  setFromAccountId(v);
                  setToAmountOverride("");
                  // A request's destination must share the new source's currency
                  if (
                    isRequest &&
                    toAccount &&
                    toAccount.currency !==
                      sourceOptions.find((a) => a.id === v)?.currency
                  ) {
                    setToAccountId("");
                  }
                }}
              >
                <SelectTrigger aria-label="From account" className={field}>
                  <SelectValue
                    placeholder={
                      isRequest
                        ? `Select ${partner?.displayName || "partner"}'s account`
                        : "Select source account"
                    }
                  />
                </SelectTrigger>
                <SelectContent
                  className={cn(
                    "max-w-[calc(100vw-2rem)]",
                    themeClasses.selectContentBg,
                  )}
                >
                  {sourceOptions.map((a) => (
                    <SelectItem className="min-h-11" key={a.id} value={a.id}>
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
                          <span className={cn("ml-1 text-xs", partnerColor)}>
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
                  "grid size-11 place-items-center rounded-xl transition-transform",
                  themeClasses.surfaceBg,
                  canSwap && "active:scale-90",
                )}
              >
                <ArrowRightIcon
                  className={cn(
                    "h-5 w-5 rotate-90",
                    themeClasses.textHighlight,
                  )}
                />
              </button>
            </div>

            {/* To Account */}
            <div className="space-y-2">
              <Label className="text-sm font-medium">
                To account
                {transferType === "household" && partner && (
                  <span className={cn("ml-1", partnerColor)}>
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
                <SelectTrigger aria-label="To account" className={field}>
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
                <SelectContent
                  className={cn(
                    "max-w-[calc(100vw-2rem)]",
                    themeClasses.selectContentBg,
                  )}
                >
                  {availableDestinations.map((a) => (
                    <SelectItem className="min-h-11" key={a.id} value={a.id}>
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
                          <span className={cn("ml-1 text-xs", partnerColor)}>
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
                        : isRequest
                          ? "No account in this currency"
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
                  <span
                    className={cn(
                      "text-xs font-normal",
                      themeClasses.textMuted,
                    )}
                  >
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
                <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground font-semibold">
                  {fromCurrencySymbol}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  aria-label="Amount"
                  step="0.01"
                  min="0.01"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={cn(
                    fromCurrencySymbol.length > 1 ? "pl-14" : "pl-8",
                    "h-11 text-lg font-semibold",
                    field,
                    themeClasses.inputFocusForce,
                  )}
                />
              </div>
            </div>

            {/* Cross-currency conversion */}
            {needsConversion && (
              <div
                className={cn(
                  "space-y-2 rounded-xl border p-3",
                  themeClasses.border,
                  themeClasses.bgSurface,
                )}
              >
                <Label className="text-sm font-medium">
                  {toAccount?.name} receives ({toCurrency})
                </Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground font-semibold text-xs">
                    {toCurrency}
                  </span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    aria-label="Received amount"
                    placeholder="0.00"
                    value={effectiveToAmountStr}
                    onChange={(e) => setToAmountOverride(e.target.value)}
                    className={cn(
                      "pl-14 h-11 text-lg font-semibold",
                      field,
                      themeClasses.inputFocusForce,
                    )}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Account rate suggested.
                  {effectiveRate > 0 && (
                    <>
                      {" "}
                      1 {fromCurrency} = {effectiveRate.toFixed(4)} {toCurrency}
                    </>
                  )}
                </p>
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
                  transferType !== "self"
                    ? "e.g., Groceries money, Rent share"
                    : "e.g., Monthly savings, Wallet refill"
                }
                aria-label="Transfer note"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className={field}
              />
            </div>

            {/* Date — a request is dated the day it is approved */}
            {!isRequest && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">Date</Label>
                <Input
                  type="date"
                  aria-label="Transfer date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={field}
                />
              </div>
            )}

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
                    <span className={themeClasses.textHighlight}>
                      -{parsedAmount.toFixed(2)} {fromCurrency}
                    </span>{" "}
                    →{" "}
                    <span className={getAccountTypeTextColor(toAccount.type)}>
                      {toAccount.name}
                    </span>{" "}
                    <span className={themeClasses.textHighlight}>
                      +
                      {needsConversion
                        ? parsedToAmount.toFixed(2)
                        : parsedAmount.toFixed(2)}{" "}
                      {toCurrency}
                    </span>
                  </p>
                ) : isRequest ? (
                  <p className="font-medium">
                    <span className={partnerColor}>{partner?.displayName}</span>{" "}
                    <span className={themeClasses.textHighlight}>
                      {fromCurrencySymbol}
                      {parsedAmount.toFixed(2)}
                    </span>{" "}
                    →{" "}
                    <span className={getAccountTypeTextColor(toAccount.type)}>
                      {toAccount.name}
                    </span>
                  </p>
                ) : (
                  <div className="space-y-1">
                    <p className="font-medium">
                      <span className={themeClasses.textHighlight}>
                        {fromCurrencySymbol}
                        {parsedAmount.toFixed(2)}
                      </span>{" "}
                      →{" "}
                      <span className={partnerColor}>
                        {partner?.displayName}
                      </span>
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
          <div
            className={cn(
              "grid shrink-0 grid-cols-2 gap-2 border-t px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
              themeClasses.border,
            )}
          >
            <button
              type="button"
              className={cn(
                "min-h-11 rounded-xl border px-3 text-sm font-medium",
                themeClasses.border,
                themeClasses.text,
                themeClasses.hoverBgSubtle,
              )}
              onClick={() => {
                resetForm();
                setOpen(false);
              }}
              disabled={createTransfer.isPending}
            >
              Cancel
            </button>
            <button
              className={cn(
                "min-h-11 rounded-xl px-3 text-sm font-semibold disabled:opacity-50",
                "wallet-primary",
              )}
              type="submit"
              disabled={
                createTransfer.isPending ||
                createRequest.isPending ||
                (isRequest && requestSetupMissing) ||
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
              ) : isRequest ? (
                "Request"
              ) : (
                "Transfer"
              )}
            </button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
