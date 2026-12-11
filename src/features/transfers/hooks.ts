// src/features/transfers/hooks.ts
"use client";

import { useUser } from "@/contexts/UserContext";
import { addToQueue, getAllPending, removeFromQueue } from "@/lib/offlineQueue";
import { getTransferDeltas } from "@/lib/balance-utils";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import { OfflineError, safeFetch } from "@/lib/safeFetch";
import { ToastIcons } from "@/lib/toastIcons";
import { transferRequestSetup, TransferRequestSetupError } from "@/lib/transferRequestSetup";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type MutateOptions,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useCallback, useRef, type ReactNode } from "react";
import { toast } from "sonner";

export interface Transfer {
  id: string;
  user_id: string;
  from_account_id: string;
  to_account_id: string;
  from_account_name: string;
  to_account_name: string;
  from_account_type: "income" | "expense" | "saving";
  to_account_type: "income" | "expense" | "saving";
  from_account_user_id: string | null;
  to_account_user_id: string | null;
  from_account_currency?: string;
  to_account_currency?: string;
  amount: number;
  /** Destination-currency amount for cross-currency conversion transfers.
   *  null = legacy same-currency transfer (destination receives `amount`). */
  to_amount: number | null;
  /** to_amount / amount, stored for display. null when to_amount is null. */
  exchange_rate: number | null;
  description: string;
  date: string;
  transfer_type: "self" | "household";
  recipient_user_id: string | null;
  fee_amount: number;
  returned_amount: number;
  household_link_id: string | null;
  return_of?: string | null;
  last_operation_id?: string | null;
  created_at: string;
  updated_at: string;
  is_owner: boolean;
  is_recipient: boolean;
}

export interface CreateTransferInput {
  /** Idempotency key; assigned by useCreateTransfer when omitted. */
  id?: string;
  return_of?: string;
  actor_id?: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  description?: string;
  date?: string;
  transfer_type?: "self" | "household";
  recipient_user_id?: string;
  fee_amount?: number;
  returned_amount?: number;
  /** Cross-currency conversion transfers only (transfer_type "self"). */
  to_amount?: number;
}

export type CreateTransferVariables = CreateTransferInput & {
  id: string;
  resumePending?: boolean;
};

export interface UpdateTransferInput {
  id: string;
  actor_id?: string;
  operation_id?: string;
  expected_updated_at?: string;
  reverses_operation?: string;
  amount?: number;
  description?: string;
  date?: string;
  fee_amount?: number;
  returned_amount?: number;
  to_amount?: number;
}

// Query keys
export const transferKeys = {
  handoff: (id: string, viewer: string, before: string) =>
    ["transfers", "handoff", id, viewer, before] as const,
  all: ["transfers"] as const,
  list: (filters?: { start?: string; end?: string }, viewer?: string) =>
    [...transferKeys.all, "list", filters, viewer] as const,
  detail: (id: string) => [...transferKeys.all, "detail", id] as const,
};

// Fetch transfers
async function fetchTransfers(
  start?: string,
  end?: string,
): Promise<Transfer[]> {
  const params = new URLSearchParams();
  if (start) params.set("start", start);
  if (end) params.set("end", end);

  const url = `/api/transfers${params.toString() ? `?${params.toString()}` : ""}`;
  const res = await fetch(url); // GET — regular fetch is fine

  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }

  return (await res.json()) as Transfer[];
}

// --------------- Writes: idempotent, retried, optimistic ---------------
//
// BUD-87 (2026-10-28): a create that outlived the 8 s safeFetch budget looked
// failed, the still-filled dialog was resubmitted, and the server inserted a
// second row. Every write is now safe to send twice — create carries a client
// id the server replays on, delete only reverses the request that flips
// `deleted_at`, update sends absolute values (a replay moves no money) — so a
// slow answer is retried with the identical request instead of surfacing as
// a failure.

/** ~6 PostgREST round-trips server-side; the household's mobile links need headroom. */
const WRITE_TIMEOUT_MS = 15_000;
/** A retry reuses the same request, so it can never duplicate what already committed. */
const RETRY_DELAYS_MS = [800, 2_500];

/** The server said no; nothing changed. */
export class TransferRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransferRefusedError";
  }
}

/** No answer after the retries. `maybeSaved`: a request may have reached the server. */
export class TransferUnconfirmedError extends Error {
  constructor(
    what: string,
    public readonly maybeSaved: boolean,
  ) {
    super(
      maybeSaved
        ? `${what} not confirmed`
        : `Offline — ${what.toLowerCase()} not sent`,
    );
    this.name = "TransferUnconfirmedError";
  }
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function readError(body: unknown): string | null {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === "string" && error.trim() ? error : null;
}

/**
 * Send one idempotent transfer write. A timeout, a 5xx and an unreadable
 * answer are unverified, so the identical request goes out again (the server
 * answers a replay with what already committed); a 4xx is final.
 */
export async function sendTransferWrite<T>(
  url: string,
  init: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
  what: string,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<T> {
  let maybeSaved = false;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await safeFetch(url, {
        method: init.method,
        ...(init.body !== undefined && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }),
        timeoutMs: WRITE_TIMEOUT_MS,
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json !== null) return json as T;
      if (res.status === 503 && json?.code === transferRequestSetup.code)
        throw new TransferRequestSetupError();
      if (!res.ok && res.status < 500) {
        throw new TransferRefusedError(readError(json) ?? `${what} failed`);
      }
      maybeSaved = true;
    } catch (err) {
      if (err instanceof TransferRefusedError || err instanceof TransferRequestSetupError) throw err;
      // Known offline before sending: nothing left the device this time
      if (err instanceof OfflineError && /pre-flight/i.test(err.message)) {
        throw new TransferUnconfirmedError(what, maybeSaved);
      }
      maybeSaved = true;
    }
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined)
      throw new TransferUnconfirmedError(what, maybeSaved);
    await sleep(delay);
  }
}

/** Save the exact request before dispatch. The shared sync engine can finish it after relaunch. */
export async function durableTransferWrite<T = Transfer>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body: Record<string, unknown>,
  label: string,
  resumePending = false,
): Promise<T> {
  if (!body.actor_id)
    throw new TransferRefusedError("Sign in to the original Wallet");
  const operations = await getAllPending();
  const opId = body.operation_id ?? body.id;
  const intentKey = (payload: Record<string, unknown>) =>
    JSON.stringify(
      Object.entries(payload)
        .filter(
          ([key, value]) =>
            key !== "id" && key !== "operation_id" && value !== undefined,
        )
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  const pending = operations.find(
    (op) =>
      op.feature === "transfer" &&
      op.body.actor_id === body.actor_id &&
      op.endpoint === url &&
      op.method === method &&
      op.body.undo === body.undo &&
      ((op.body.operation_id ?? op.body.id) === opId ||
        (resumePending && intentKey(op.body) === intentKey(body))),
  );
  if (pending && intentKey(pending.body) !== intentKey(body))
    throw new TransferRefusedError("The pending transfer has different details");
  const request = pending?.body ?? body;
  const queueId =
    pending?.id ??
    (await addToQueue({
      feature: "transfer",
      operation:
        method === "POST"
          ? "create"
          : method === "DELETE"
            ? "delete"
            : "update",
      endpoint: url,
      method,
      body,
      metadata: { label: "Transfer" },
    }));
  try {
    const receipt = await sendTransferWrite<T>(
      url,
      { method, body: request },
      label,
    );
    await removeFromQueue(queueId);
    return receipt;
  } catch (error) {
    if (error instanceof TransferRefusedError) await removeFromQueue(queueId);
    if (error instanceof TransferUnconfirmedError) {
      error.message = `${label} pending`;
    }
    throw error;
  }
}

function createTransfer(input: CreateTransferVariables): Promise<Transfer> {
  const { resumePending, ...body } = input;
  return durableTransferWrite(
    "/api/transfers",
    "POST",
    body,
    "Transfer",
    resumePending,
  );
}

function updateTransfer({
  id,
  ...data
}: UpdateTransferInput): Promise<Transfer> {
  return durableTransferWrite(
    `/api/transfers/${id}`,
    "PATCH",
    { ...data, operation_id: data.operation_id ?? crypto.randomUUID() },
    "Update",
    !data.operation_id,
  );
}

function deleteTransfer(
  id: string,
  actor: string | undefined,
): Promise<Transfer> {
  return durableTransferWrite(
    `/api/transfers/${id}`,
    "DELETE",
    { actor_id: actor, operation_id: crypto.randomUUID() },
    "Delete",
    true,
  );
}

function undoTransfer(receipt: Transfer, actor: string | undefined) {
  return updateTransfer({
    id: receipt.id,
    actor_id: actor,
    reverses_operation: receipt.last_operation_id ?? receipt.id,
  });
}

// --------------- Optimistic cache ---------------

type CacheSnapshot = Array<readonly [QueryKey, unknown]>;
type ListFilters = { start?: string; end?: string } | undefined;
type TransferMoney = Pick<
  Transfer,
  "from_account_id" | "to_account_id" | "amount"
> & {
  returned_amount?: number | null;
  transfer_type?: "self" | "household";
  to_amount?: number | null;
};

function restoreCache(queryClient: QueryClient, snapshot: CacheSnapshot) {
  for (const [key, data] of snapshot) queryClient.setQueryData(key, data);
}

/** The balance movement the server applies for a transfer; sign -1 is its reversal. */
export function transferMoves(transfer: TransferMoney, sign: 1 | -1 = 1) {
  const { fromDelta, toDelta } = getTransferDeltas(
    Number(transfer.amount),
    Number(transfer.returned_amount ?? 0),
    transfer.transfer_type ?? "self",
    transfer.to_amount != null ? Number(transfer.to_amount) : undefined,
  );
  return [
    { accountId: transfer.from_account_id, delta: sign * fromDelta },
    { accountId: transfer.to_account_id, delta: sign * toDelta },
  ];
}

/** Move the cached per-account balances the way the server is about to. */
export async function shiftCachedBalances(
  queryClient: QueryClient,
  moves: { accountId: string; delta: number }[],
  viewer?: string,
): Promise<CacheSnapshot> {
  const snapshot: CacheSnapshot = [];
  for (const { accountId, delta } of moves) {
    if (!delta) continue;
    const key = ["account-balance", accountId] as const;
    await queryClient.cancelQueries({ queryKey: key });
    for (const [cacheKey, previous] of queryClient.getQueriesData({
      queryKey: key,
    })) {
      if (
        cacheKey.length > 2 &&
        !(cacheKey[2] === "wallet" && cacheKey[3] === viewer)
      )
        continue;
      snapshot.push([cacheKey, previous]);
      queryClient.setQueryData<Record<string, unknown>>(cacheKey, (old) => {
        if (!old) return old;
        const next = { ...old };
        for (const field of ["balance", "posted_balance", "expected_cash"]) {
          if (typeof old[field] === "number") next[field] = old[field] + delta;
        }
        return next;
      });
    }
  }
  return snapshot;
}

function inRange(date: string, filters: ListFilters) {
  return (
    (!filters?.start || date >= filters.start) &&
    (!filters?.end || date <= filters.end)
  );
}

const byNewestDate = (a: Transfer, b: Transfer) => b.date.localeCompare(a.date);

/** Snapshot every cached transfer list, then rewrite each one. */
async function editTransferLists(
  queryClient: QueryClient,
  viewer: string | undefined,
  edit: (list: Transfer[], filters: ListFilters) => Transfer[],
): Promise<CacheSnapshot> {
  await queryClient.cancelQueries({ queryKey: transferKeys.all });
  const snapshot: CacheSnapshot = [];
  for (const [key, data] of queryClient.getQueriesData<Transfer[]>({
    queryKey: transferKeys.all,
  })) {
    if (!Array.isArray(data) || key[1] !== "list" || key[3] !== viewer)
      continue;
    snapshot.push([key, data]);
    queryClient.setQueryData<Transfer[]>(
      key,
      edit(data, key[2] as ListFilters),
    );
  }
  return snapshot;
}

function findCachedTransfer(
  queryClient: QueryClient,
  id: string,
  viewer?: string,
): Transfer | undefined {
  for (const [key, data] of queryClient.getQueriesData<Transfer[]>({
    queryKey: transferKeys.all,
  })) {
    if (key[1] !== "list" || key[3] !== viewer) continue;
    const hit = Array.isArray(data) ? data.find((t) => t.id === id) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

interface CachedAccount {
  id: string;
  name?: string;
  type?: Transfer["from_account_type"];
  user_id?: string;
  currency?: string;
}

function findCachedAccount(
  queryClient: QueryClient,
  id: string,
): CachedAccount | undefined {
  for (const [, data] of queryClient.getQueriesData<CachedAccount[]>({
    queryKey: qk.accounts(),
  })) {
    const hit = Array.isArray(data)
      ? data.find((a) => a?.id === id)
      : undefined;
    if (hit) return hit;
  }
  return undefined;
}

/** The row as GET /api/transfers will return it, built from the create request. */
export function optimisticTransfer(
  queryClient: QueryClient,
  input: CreateTransferVariables,
): Transfer {
  const from = findCachedAccount(queryClient, input.from_account_id);
  const to = findCachedAccount(queryClient, input.to_account_id);
  const stamp = new Date().toISOString();
  const household = input.transfer_type === "household";
  const toAmount = input.to_amount ?? null;
  return {
    id: input.id,
    user_id: from?.user_id ?? "",
    from_account_id: input.from_account_id,
    to_account_id: input.to_account_id,
    from_account_name: from?.name ?? "Unknown",
    to_account_name: to?.name ?? "Unknown",
    from_account_type: from?.type ?? "expense",
    to_account_type: to?.type ?? "expense",
    from_account_user_id: from?.user_id ?? null,
    to_account_user_id: to?.user_id ?? null,
    from_account_currency: from?.currency ?? "USD",
    to_account_currency: to?.currency ?? "USD",
    amount: input.amount,
    to_amount: toAmount,
    exchange_rate: toAmount != null ? toAmount / input.amount : null,
    description: input.description ?? "",
    date: input.date ?? stamp.split("T")[0],
    transfer_type: household ? "household" : "self",
    recipient_user_id: household ? (input.recipient_user_id ?? null) : null,
    // The route ignores fee/returned on self transfers
    fee_amount: household ? (input.fee_amount ?? 0) : 0,
    returned_amount: household ? (input.returned_amount ?? 0) : 0,
    household_link_id: null,
    return_of: input.return_of,
    created_at: stamp,
    updated_at: stamp,
    is_owner: true,
    is_recipient: false,
  };
}

/** What PATCH /api/transfers/[id] will store for to_amount (mirrors the route). */
export function nextToAmount(
  previous: Pick<Transfer, "to_amount" | "exchange_rate">,
  input: UpdateTransferInput,
): number | null {
  if (input.to_amount !== undefined) return input.to_amount;
  if (
    input.amount !== undefined &&
    previous.to_amount != null &&
    previous.exchange_rate != null
  ) {
    return (
      Math.round(input.amount * Number(previous.exchange_rate) * 100) / 100
    );
  }
  return previous.to_amount;
}

async function applyCreate(
  queryClient: QueryClient,
  input: CreateTransferVariables,
): Promise<CacheSnapshot> {
  const row = optimisticTransfer(queryClient, input);
  const lists = await editTransferLists(
    queryClient,
    input.actor_id,
    (list, filters) =>
      list.some((t) => t.id === row.id) || !inRange(row.date, filters)
        ? list
        : [row, ...list].sort(byNewestDate),
  );
  return [
    ...lists,
    ...(await shiftCachedBalances(
      queryClient,
      transferMoves(row),
      input.actor_id,
    )),
  ];
}

async function applyDelete(
  queryClient: QueryClient,
  id: string,
  known?: Transfer,
  viewer?: string,
): Promise<{ snapshot: CacheSnapshot; removed?: Transfer }> {
  const removed = known ?? findCachedTransfer(queryClient, id, viewer);
  const lists = await editTransferLists(queryClient, viewer, (list) =>
    list.filter((t) => t.id !== id),
  );
  const balances = removed
    ? await shiftCachedBalances(queryClient, transferMoves(removed, -1), viewer)
    : [];
  return { snapshot: [...lists, ...balances], removed };
}

async function applyUpdate(
  queryClient: QueryClient,
  input: UpdateTransferInput,
  known?: Transfer,
): Promise<{ snapshot: CacheSnapshot; previous?: Transfer }> {
  const previous =
    known ?? findCachedTransfer(queryClient, input.id, input.actor_id);
  if (!previous) return { snapshot: [] };
  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
  const next: Transfer = {
    ...previous,
    ...changes,
    to_amount: nextToAmount(previous, input),
  };
  const lists = await editTransferLists(queryClient, input.actor_id, (list) =>
    list.map((t) => (t.id === input.id ? next : t)),
  );
  const before = transferMoves(previous);
  const balances = await shiftCachedBalances(
    queryClient,
    transferMoves(next).map((move, i) => ({
      accountId: move.accountId,
      delta: move.delta - before[i].delta,
    })),
    input.actor_id,
  );
  return { snapshot: [...lists, ...balances], previous };
}

/** Pull the server's truth for everything a transfer write touches. */
function refreshTransferData(queryClient: QueryClient, accountIds: string[]) {
  void queryClient.invalidateQueries({ queryKey: transferKeys.all });
  if (accountIds.length === 0) invalidateAccountData(queryClient);
  for (const id of accountIds) invalidateAccountData(queryClient, id);
}

function failureToast(error: unknown, fallback: string, retry: () => void) {
  toast.error(error instanceof Error ? error.message : fallback, {
    icon: ToastIcons.error,
    // Unconfirmed: the identical request is safe to send again
    ...(error instanceof TransferUnconfirmedError && {
      duration: 8000,
      action: { label: "Retry", onClick: retry },
    }),
  });
}

/** An Undo is itself an optimistic, retried write: apply now, put back if refused. */
async function runUndo(
  queryClient: QueryClient,
  accountIds: string[],
  apply: () => Promise<CacheSnapshot>,
  send: () => Promise<unknown>,
  done: { text: string; icon: ReactNode },
  failed: string,
) {
  const snapshot = await apply();
  try {
    await send();
    toast.success(done.text, { icon: done.icon });
  } catch {
    restoreCache(queryClient, snapshot);
    toast.error(failed, { icon: ToastIcons.error });
  } finally {
    refreshTransferData(queryClient, accountIds);
  }
}

/**
 * Hook to fetch transfers with persistent caching
 */
export function useTransfers(filters?: { start?: string; end?: string }) {
  const viewer = useUser()?.id;
  return useQuery({
    queryKey: transferKeys.list(filters, viewer),
    enabled: !!viewer,
    queryFn: () => fetchTransfers(filters?.start, filters?.end),
    staleTime: 60_000,
    refetchOnReconnect: true,
  });
}

const PAYLOAD_FIELDS = [
  "from_account_id",
  "to_account_id",
  "amount",
  "description",
  "date",
  "transfer_type",
  "recipient_user_id",
  "fee_amount",
  "returned_amount",
  "to_amount",
  "return_of",
] as const;

const payloadKey = (input: CreateTransferInput) =>
  JSON.stringify(PAYLOAD_FIELDS.map((field) => input[field] ?? null));

interface WriteContext {
  snapshot: CacheSnapshot;
}

type CreateMutateOptions = MutateOptions<
  Transfer,
  Error,
  CreateTransferVariables,
  WriteContext
>;

/**
 * Hook to create a transfer with optimistic UI. Balances and the list move
 * before the request leaves. Re-submitting the same payload after an
 * unconfirmed attempt reuses that attempt's id, so it cannot duplicate.
 */
export function useCreateTransfer() {
  const queryClient = useQueryClient();
  const actor = useUser()?.id;
  const unconfirmed = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(new Map<string, Promise<Transfer>>());

  const mutation = useMutation<
    Transfer,
    Error,
    CreateTransferVariables,
    WriteContext
  >({
    mutationFn: createTransfer,
    onMutate: async (input) => ({
      snapshot: await applyCreate(queryClient, input),
    }),
    onSuccess: (data, input) => {
      if (unconfirmed.current?.id === input.id) unconfirmed.current = null;
      // Same id on both sides: swap the optimistic row for the server's
      queryClient.setQueriesData<Transfer[]>(
        {
          queryKey: transferKeys.all,
          predicate: (q) => q.queryKey[1] === "list" && q.queryKey[3] === actor,
        },
        (old) =>
          Array.isArray(old)
            ? old.map((t) => (t.id === input.id ? { ...t, ...data } : t))
            : old,
      );

      const amount = Number(data.amount);
      toast.success("Transfer completed!", {
        icon: ToastIcons.create,
        description:
          data.to_amount != null
            ? `${amount.toFixed(2)} ${data.from_account_currency || "USD"} → ${Number(data.to_amount).toFixed(2)} ${data.to_account_currency || "USD"}`
            : `${amount.toFixed(2)} ${data.from_account_currency || "USD"} transferred`,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () =>
            void runUndo(
              queryClient,
              [data.from_account_id, data.to_account_id],
              async () =>
                (await applyDelete(queryClient, data.id, data, actor)).snapshot,
              () => undoTransfer(data, actor),
              { text: "Transfer reversed", icon: ToastIcons.delete },
              "Failed to undo transfer",
            ),
        },
      });
    },
    onError: (error, input, context) => {
      restoreCache(queryClient, context?.snapshot ?? []);
      unconfirmed.current =
        error instanceof TransferUnconfirmedError
          ? { key: payloadKey(input), id: input.id }
          : null;
      failureToast(error, "Transfer failed", () => mutation.mutate(input));
    },
    onSettled: (_data, _error, input) =>
      refreshTransferData(queryClient, [
        input.from_account_id,
        input.to_account_id,
      ]),
  });

  const { mutateAsync: rawMutateAsync } = mutation;
  const withId = useCallback(
    (input: CreateTransferInput): CreateTransferVariables => {
      if (input.id) return { ...input, actor_id: actor, id: input.id };
      const last = unconfirmed.current;
      const id =
        last && last.key === payloadKey(input) ? last.id : crypto.randomUUID();
      unconfirmed.current = { key: payloadKey(input), id };
      return { ...input, actor_id: actor, id, resumePending: true };
    },
    [actor],
  );
  const mutateAsync = useCallback(
    (input: CreateTransferInput, options?: CreateMutateOptions) => {
      const command = withId(input);
      const key = JSON.stringify([command.actor_id, command.id, payloadKey(command)]);
      const submitted = inFlight.current.get(key);
      if (submitted) return submitted;
      const result = rawMutateAsync(command, options);
      inFlight.current.set(key, result);
      const release = () => inFlight.current.delete(key);
      void result.then(release, release);
      return result;
    },
    [rawMutateAsync, withId],
  );
  const mutate = useCallback(
    (input: CreateTransferInput, options?: CreateMutateOptions) => {
      void mutateAsync(input, options).catch(() => {});
    },
    [mutateAsync],
  );

  return { ...mutation, mutate, mutateAsync };
}

/**
 * Hook to update a transfer with optimistic UI (list row and both balances)
 */
export function useUpdateTransfer(known?: Transfer) {
  const queryClient = useQueryClient();
  const actor = useUser()?.id;

  const mutation = useMutation<
    Transfer,
    Error,
    UpdateTransferInput,
    WriteContext & { previous?: Transfer }
  >({
    mutationFn: (input) => updateTransfer({ ...input, actor_id: actor }),
    onMutate: (input) =>
      applyUpdate(queryClient, { ...input, actor_id: actor }, known),
    onSuccess: (receipt, input, context) => {
      const prev = context?.previous;
      toast.success("Transfer updated", {
        icon: ToastIcons.update,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () => {
            if (!prev) return;
            const revert: UpdateTransferInput = {
              id: input.id,
              amount: prev.amount,
              description: prev.description,
              date: prev.date,
              fee_amount: prev.fee_amount,
              returned_amount: prev.returned_amount,
              to_amount: prev.to_amount ?? undefined,
            };
            void runUndo(
              queryClient,
              [prev.from_account_id, prev.to_account_id],
              async () =>
                (
                  await applyUpdate(
                    queryClient,
                    { ...revert, actor_id: actor },
                    receipt,
                  )
                ).snapshot,
              () => undoTransfer(receipt, actor),
              { text: "Transfer reverted", icon: ToastIcons.update },
              "Failed to undo transfer update",
            );
          },
        },
      });
    },
    onError: (error, input, context) => {
      restoreCache(queryClient, context?.snapshot ?? []);
      failureToast(error, "Failed to update transfer", () =>
        mutation.mutate(input),
      );
    },
    onSettled: (_data, _error, _input, context) =>
      refreshTransferData(
        queryClient,
        context?.previous
          ? [context.previous.from_account_id, context.previous.to_account_id]
          : [],
      ),
  });

  return mutation;
}

/**
 * Hook to delete a transfer with optimistic UI (list row and both balances)
 */
export function useDeleteTransfer(known?: Transfer) {
  const queryClient = useQueryClient();
  const actor = useUser()?.id;

  const mutation = useMutation<
    Transfer,
    Error,
    string,
    WriteContext & { removed?: Transfer }
  >({
    mutationFn: (id) => deleteTransfer(id, actor),
    onMutate: (id) => applyDelete(queryClient, id, known, actor),
    onSuccess: (receipt, __, context) => {
      if (!receipt.last_operation_id) return;
      const deleted = context?.removed;
      toast.success("Transfer deleted", {
        icon: ToastIcons.delete,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: () => {
            if (!deleted) return;
            const restore: CreateTransferVariables = {
              id: deleted.id,
              actor_id: actor,
              from_account_id: deleted.from_account_id,
              to_account_id: deleted.to_account_id,
              amount: deleted.amount,
              description: deleted.description,
              date: deleted.date,
              transfer_type: deleted.transfer_type,
              recipient_user_id: deleted.recipient_user_id ?? undefined,
              fee_amount: deleted.fee_amount,
              returned_amount: deleted.returned_amount,
              // Must carry to_amount forward — omitting it on a conversion
              // transfer would recreate it as a symmetric same-currency
              // transfer and silently corrupt the destination balance.
              to_amount: deleted.to_amount ?? undefined,
            };
            void runUndo(
              queryClient,
              [deleted.from_account_id, deleted.to_account_id],
              () => applyCreate(queryClient, restore),
              () => undoTransfer(receipt, actor),
              { text: "Transfer restored", icon: ToastIcons.create },
              "Failed to undo transfer deletion",
            );
          },
        },
      });
    },
    onError: (error, id, context) => {
      restoreCache(queryClient, context?.snapshot ?? []);
      failureToast(error, "Failed to delete transfer", () =>
        mutation.mutate(id),
      );
    },
    onSettled: (_result, _error, _id, context) =>
      refreshTransferData(
        queryClient,
        context?.removed
          ? [context.removed.from_account_id, context.removed.to_account_id]
          : [],
      ),
  });

  return mutation;
}
