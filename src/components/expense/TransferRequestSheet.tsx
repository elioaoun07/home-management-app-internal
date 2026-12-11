"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/shared/Sheet";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUser } from "@/contexts/UserContext";
import { useHouseholdAccounts } from "@/features/accounts/hooks";
import {
  useAnswerTransferRequest,
  useTransferRequests,
  type TransferRequest,
} from "@/features/transfers/requests";
import { useHouseholdMembers } from "@/hooks/useHouseholdMembers";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { TransferRequestSetupError } from "@/lib/transferRequestSetup";
import { cn } from "@/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { useState } from "react";

/**
 * Global bottom sheet for the payer when the household partner asks for money
 * (BUD-98). Send posts the ordinary household transfer from the chosen
 * account; either account can be corrected first. Closing only hides it until
 * the next app load — it is not a decline.
 */
export default function TransferRequestSheet() {
  const viewer = useUser()?.id;
  const { data: requests, error } = useTransferRequests();
  const [dismissed, setDismissed] = useState<string[]>([]);

  const current = requests?.find(
    (r) =>
      r.direction === "incoming" &&
      r.status === "pending" &&
      !dismissed.includes(r.id),
  );
  if (!viewer || !current || error instanceof TransferRequestSetupError) return null;

  return (
    <RequestSheet
      key={current.id}
      request={current}
      viewer={viewer}
      onDismiss={() => setDismissed((ids) => [...ids, current.id])}
    />
  );
}

function RequestSheet({
  request,
  viewer,
  onDismiss,
}: {
  request: TransferRequest;
  viewer: string;
  onDismiss: () => void;
}) {
  const tc = useThemeClasses();
  const { data: household } = useHouseholdMembers();
  const { data: accounts = [] } = useHouseholdAccounts();
  const answer = useAnswerTransferRequest();

  const usable = (owner: string) =>
    accounts.filter(
      (a) =>
        a.user_id === owner &&
        a.visible !== false &&
        a.currency === request.currency,
    );
  const mine = usable(viewer);
  const theirs = usable(request.requester_user_id);
  // "" = untouched: keep what was asked once the accounts have loaded
  const [pickedFrom, setFromId] = useState("");
  const [pickedTo, setToId] = useState("");
  const asked = (id: string, options: typeof accounts) =>
    options.some((a) => a.id === id) ? id : "";
  const fromId = pickedFrom || asked(request.from_account_id, mine);
  const toId = pickedTo || asked(request.to_account_id, theirs);

  const requester =
    household?.members.find((m) => m.id === request.requester_user_id)
      ?.displayName || "Partner";
  const requesterColor = tc.isPink ? "text-blue-400" : "text-pink-400";
  const field = cn("min-h-11 w-full min-w-0 text-base", tc.formControlBg, tc.text);

  const send = (action: "approve" | "decline") => {
    answer.mutate({
      request,
      action,
      ...(action === "approve" && {
        from_account_id: fromId,
        to_account_id: toId,
      }),
    });
  };

  const accountSelect = (
    label: string,
    value: string,
    onChange: (id: string) => void,
    options: typeof accounts,
  ) => (
    <div className="space-y-2">
      <Label className="text-sm font-medium">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={`${label} account`} className={field}>
          <SelectValue placeholder="Select account" />
        </SelectTrigger>
        <SelectContent
          className={cn("max-w-[calc(100vw-2rem)]", tc.selectContentBg)}
        >
          {options.map((a) => (
            <SelectItem className="min-h-11" key={a.id} value={a.id}>
              {a.name}
              <span className="ml-1 text-xs text-muted-foreground">
                ({a.type})
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <SheetContent
        side="bottom"
        className={cn(
          "z-[10050] mx-auto gap-4 rounded-t-3xl pt-5 sm:max-w-md [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-xl",
          tc.bgPage,
          tc.border,
          tc.text,
        )}
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 pr-12 text-sm font-semibold",
            tc.text,
          )}
        >
          <ArrowUpRight
            className={cn("size-5 shrink-0", tc.textHighlight)}
            aria-hidden
          />
          <span>
            <span className={requesterColor}>{requester}</span> requests
          </span>
        </div>
        <div className="min-w-0">
          <SheetTitle
            className={cn(
              "text-3xl font-semibold tabular-nums tracking-tight",
              tc.textHighlight,
            )}
          >
            {request.amount.toFixed(2)} {request.currency}
          </SheetTitle>
          {request.description ? (
            <SheetDescription
              className={cn("mt-1 break-words text-sm", tc.textMuted)}
            >
              {request.description}
            </SheetDescription>
          ) : (
            <SheetDescription className="sr-only">Money request</SheetDescription>
          )}
        </div>
        {accountSelect("From", fromId, setFromId, mine)}
        {accountSelect("To", toId, setToId, theirs)}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => send("decline")}
            disabled={answer.isPending}
            className={cn(
              "min-h-12 rounded-xl border px-3 text-sm font-medium disabled:opacity-50",
              tc.border,
              tc.text,
              tc.hoverBgSubtle,
            )}
          >
            Decline
          </button>
          <button
            type="button"
            onClick={() => send("approve")}
            disabled={answer.isPending || !fromId || !toId}
            className="wallet-primary min-h-12 rounded-xl px-3 text-sm font-semibold transition-colors active:scale-[0.98] disabled:opacity-50 motion-reduce:transform-none"
          >
            Send
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
