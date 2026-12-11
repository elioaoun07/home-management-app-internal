// src/features/transfers/requests.ts
// BUD-98: ask the household partner for money. The partner approves (optionally
// correcting either account) and the approval posts an ordinary household
// transfer, payer → requester, inside the same database transaction
// (wallet_transfer_request in migrations/2026-12-10_transfer-requests.sql).
// Requests are online-only: an offline attempt is refused with a toast, never queued.
"use client";

import { useUser } from "@/contexts/UserContext";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { ToastIcons } from "@/lib/toastIcons";
import { isReallyOnline } from "@/lib/connectivityManager";
import { transferRequestSetup, TransferRequestSetupError } from "@/lib/transferRequestSetup";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import { sendTransferWrite, transferKeys, type Transfer } from "./hooks";

export interface TransferRequest {
  id: string;
  requester_user_id: string;
  payer_user_id: string;
  /** As requested; the payer may approve from/to other accounts. */
  from_account_id: string;
  to_account_id: string;
  amount: number;
  currency: string;
  description: string;
  status: "pending" | "approved" | "declined" | "cancelled";
  transfer_id: string | null;
  /** Echoed verbatim as expected_answered_at by Undo — never re-format it. */
  answered_at: string | null;
  created_at: string;
  direction: "incoming" | "outgoing";
}

interface RequestWriteResult {
  request: TransferRequest;
  transfer: Transfer | null;
}

export const transferRequestKeys = {
  // Under transferKeys.all, so every transfer refresh also refreshes requests.
  list: (viewer?: string) =>
    [...transferKeys.all, "requests", viewer] as const,
};

/** Same cadence as the incoming-transfer sheet. */
const POLL_MS = 60_000;

async function fetchTransferRequests(): Promise<TransferRequest[]> {
  const res = await fetch("/api/transfers/requests"); // GET — regular fetch is fine
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (res.status === 503 && body?.code === transferRequestSetup.code)
      throw new TransferRequestSetupError();
    throw new Error(typeof body?.error === "string" ? body.error : `HTTP ${res.status}`);
  }
  return (await res.json()) as TransferRequest[];
}

export function transferRequestsQuery(viewer?: string) {
  return queryOptions({
    queryKey: transferRequestKeys.list(viewer),
    enabled: !!viewer,
    queryFn: fetchTransferRequests,
    staleTime: POLL_MS,
    retry: (attempt, error) =>
      !(error instanceof TransferRequestSetupError) &&
      isReallyOnline() && error.message !== "Offline" && attempt < 2,
    retryOnMount: false,
    refetchInterval: (query) =>
      query.state.error instanceof TransferRequestSetupError ? 15 * POLL_MS : POLL_MS,
    refetchOnWindowFocus: true,
  });
}

/** Pending requests both ways with the active partner, plus my declines from the last week. */
export function useTransferRequests() {
  return useQuery(transferRequestsQuery(useUser()?.id));
}

function answerRequest(id: string, body: Record<string, unknown>, what: string) {
  return sendTransferWrite<RequestWriteResult>(
    `/api/transfers/requests/${id}`,
    { method: "POST", body },
    what,
  );
}

async function editRequestList(
  queryClient: QueryClient,
  viewer: string | undefined,
  edit: (list: TransferRequest[]) => TransferRequest[],
) {
  const key = transferRequestKeys.list(viewer);
  await queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData<TransferRequest[]>(key);
  if (previous) queryClient.setQueryData(key, edit(previous));
  return () => queryClient.setQueryData(key, previous);
}

function refresh(queryClient: QueryClient, accountIds: string[] = []) {
  void queryClient.invalidateQueries({ queryKey: transferKeys.all });
  for (const id of accountIds) invalidateAccountData(queryClient, id);
}

function errorToast(error: unknown, fallback: string) {
  toast.error(error instanceof Error ? error.message : fallback, {
    icon: ToastIcons.error,
  });
}

export interface CreateTransferRequestInput {
  /** The partner's account the money should come from. */
  from_account_id: string;
  /** My account it should land in. */
  to_account_id: string;
  amount: number;
  description?: string;
  /** Optimistic row only; the server derives both from the accounts. */
  currency?: string;
  payer_user_id?: string;
}

/** Ask the partner for money. Nothing moves until they approve. */
export function useCreateTransferRequest() {
  const queryClient = useQueryClient();
  const actor = useUser()?.id;

  return useMutation<
    RequestWriteResult,
    Error,
    CreateTransferRequestInput & { id: string },
    { restore: () => void }
  >({
    retry: false, // sendTransferWrite owns same-ID retries.
    mutationFn: ({ currency: _currency, payer_user_id: _payer, ...input }) =>
      sendTransferWrite<RequestWriteResult>(
        "/api/transfers/requests",
        { method: "POST", body: { ...input, actor_id: actor } },
        "Request",
      ),
    onMutate: async (input) => ({
      restore: await editRequestList(queryClient, actor, (list) => [
        ...list.filter((r) => r.id !== input.id),
        {
          ...input,
          description: input.description ?? "",
          requester_user_id: actor ?? "",
          payer_user_id: input.payer_user_id ?? "",
          currency: input.currency ?? "",
          status: "pending",
          transfer_id: null,
          answered_at: null,
          created_at: new Date().toISOString(),
          direction: "outgoing",
        },
      ]),
    }),
    onSuccess: ({ request }) => {
      toast.success("Request sent", {
        icon: ToastIcons.create,
        description: `${request.amount.toFixed(2)} ${request.currency}`,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () => {
            void answerRequest(
              request.id,
              { action: "cancel", actor_id: actor },
              "Cancel",
            )
              .then(() =>
                toast.success("Request cancelled", {
                  icon: ToastIcons.delete,
                }),
              )
              .catch((error) => errorToast(error, "Failed to cancel request"))
              .finally(() => refresh(queryClient));
          },
        },
      });
    },
    onError: (error, _input, context) => {
      context?.restore();
      errorToast(error, "Request failed");
    },
    onSettled: () => refresh(queryClient),
  });
}

export interface AnswerTransferRequestInput {
  request: TransferRequest;
  action: "approve" | "decline" | "cancel";
  /** Approve only: the payer's corrections. */
  from_account_id?: string;
  to_account_id?: string;
}

const DONE = {
  approve: { text: "Sent", icon: ToastIcons.create },
  decline: { text: "Declined", icon: ToastIcons.delete },
  cancel: { text: "Request cancelled", icon: ToastIcons.delete },
} as const;

/** Approve / decline (payer) or cancel (requester). Every answer has an Undo. */
export function useAnswerTransferRequest() {
  const queryClient = useQueryClient();
  const actor = useUser()?.id;

  return useMutation<
    RequestWriteResult,
    Error,
    AnswerTransferRequestInput,
    { restore: () => void }
  >({
    retry: false, // A repeated mutationFn would generate a new approval operation ID.
    mutationFn: ({ request, action, from_account_id, to_account_id }) =>
      answerRequest(
        request.id,
        action === "approve"
          ? {
              action,
              actor_id: actor,
              // One id per approval: a retry replays it, a second approval is refused.
              operation_id: crypto.randomUUID(),
              from_account_id,
              to_account_id,
              date: format(new Date(), "yyyy-MM-dd"),
            }
          : { action, actor_id: actor },
        action === "approve" ? "Transfer" : "Answer",
      ),
    onMutate: async ({ request }) => ({
      restore: await editRequestList(queryClient, actor, (list) =>
        list.filter((r) => r.id !== request.id),
      ),
    }),
    onSuccess: ({ request, transfer }, { action }) => {
      const moved = transfer
        ? [transfer.from_account_id, transfer.to_account_id]
        : [];
      const done = DONE[action];
      toast.success(done.text, {
        icon: done.icon,
        description: `${request.amount.toFixed(2)} ${request.currency}`,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () => {
            void answerRequest(
              request.id,
              {
                action: "reopen",
                actor_id: actor,
                expected_answered_at: request.answered_at,
                ...(action === "approve" && {
                  operation_id: crypto.randomUUID(),
                }),
              },
              "Undo",
            )
              .then(() =>
                toast.success(
                  action === "approve" ? "Transfer reversed" : "Request restored",
                  { icon: ToastIcons.update },
                ),
              )
              .catch((error) => errorToast(error, "Failed to undo"))
              .finally(() => refresh(queryClient, moved));
          },
        },
      });
      refresh(queryClient, moved);
    },
    onError: (error, _input, context) => {
      context?.restore();
      errorToast(error, "Failed to answer request");
      refresh(queryClient);
    },
  });
}
