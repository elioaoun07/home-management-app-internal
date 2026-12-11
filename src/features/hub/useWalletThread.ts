"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addToQueue, getAllPending, removeFromQueue } from "@/lib/offlineQueue";
import { isReallyOnline } from "@/lib/connectivityManager";
import { safeFetch } from "@/lib/safeFetch";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import {
  walletCommand,
  type WalletCommand,
  type WalletReceipt,
  type WalletThreadView,
} from "./walletContracts";

const endpoint = "/api/hub/wallet";
const walletKey = (thread: string, actor: string) =>
  [...qk.hubMessages(thread), "wallet", actor] as const;
type Pending = { id: string; command: WalletCommand };

export function useWalletThread(
  thread: string,
  actor: string,
  ids: string[],
  budget: boolean,
) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const messages = ids.filter((id) => /^[\da-f-]{36}$/i.test(id)).join(",");
  const query = useQuery<WalletThreadView>({
    queryKey: [...walletKey(thread, actor), messages],
    enabled: budget && !!actor,
    queryFn: async () => {
      const sourceIds = messages ? messages.split(",") : [];
      const groups: string[][] = [];
      for (let index = 0; index < sourceIds.length; index += 60)
        groups.push(sourceIds.slice(index, index + 60));
      if (!groups.length) groups.push([]);
      const pages: WalletThreadView[] = await Promise.all(
        groups.map(async (group) => {
          const res = await fetch(
            endpoint +
              "?" +
              new URLSearchParams({ thread, messages: group.join(",") }),
          );
          if (!res.ok) throw new Error("Wallet receipts unavailable");
          return res.json();
        }),
      );
      return { ...pages[0], receipts: pages.flatMap((page) => page.receipts) };
    },
    refetchInterval: (data) => (data.state.data?.enabled ? 15000 : false),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.hubMessages(thread) });
    void qc.invalidateQueries({ queryKey: qk.hubThreads() });
    void qc.invalidateQueries({ queryKey: qk.drafts() });
    invalidateAccountData(qc);
  };
  useEffect(() => {
    if (!budget || !actor) return;
    let live = true;
    const reload = async () => {
      const ops = await getAllPending();
      const op = ops.find(
        (x) =>
          x.endpoint === endpoint &&
          x.body.actor_id === actor &&
          x.body.thread_id === thread,
      );
      const parsed = walletCommand.safeParse(op?.body);
      if (live)
        setPending(
          op && parsed.success ? { id: op.id, command: parsed.data } : null,
        );
    };
    void reload();
    const onQueue = () => {
      void reload();
      void qc.invalidateQueries({ queryKey: walletKey(thread, actor) });
    };
    window.addEventListener("offline-queue-changed", onQueue);
    return () => {
      live = false;
      window.removeEventListener("offline-queue-changed", onQueue);
    };
  }, [actor, budget, thread, qc]);
  async function submit(
    command: WalletCommand,
    queued?: string,
  ): Promise<WalletReceipt | null> {
    if (lock.current || (pending && !queued))
      throw new Error("Resolve the pending entry first");
    lock.current = true;
    setBusy(true);
    try {
      const online = isReallyOnline();
      const id =
        queued ??
        (await addToQueue({
          feature: "hub-message",
          operation: "create",
          endpoint,
          method: "POST",
          body: command,
          reviewRequired: online,
          metadata: { label: "Wallet receipt" },
        }));
      setPending({ id, command });
      if (!online) return null;
      const res = await safeFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(queued ? { "X-Wallet-Replay": "1" } : {}) },
        body: JSON.stringify(command),
      });
      if (!res.ok) {
        if ([400, 403, 404, 409, 422].includes(res.status)) {
          await removeFromQueue(id);
          setPending(null);
          refresh();
        }
        throw new Error((await res.json()).error || "Receipt pending");
      }
      const data: WalletThreadView = await res.json();
      await removeFromQueue(id);
      setPending(null);
      refresh();
      return (
        data.receipts.find((r) => r.message_id === command.message_id) ?? null
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function act(
    message: string,
    version: number,
    action: WalletCommand["action"],
    entry: WalletCommand["entry"],
  ) {
    return submit({
      action,
      entry,
      version,
      actor_id: actor,
      thread_id: thread,
      message_id: message,
      operation_id: crypto.randomUUID(),
    });
  }
  async function bind(account: string | null) {
    const res = await safeFetch(endpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thread_id: thread, account_id: account }),
    });
    if (!res.ok) throw new Error("Wallet setup failed");
    await query.refetch();
  }
  return {
    view: query.data,
    unavailable: query.isError,
    ready: query.isSuccess,
    act,
    bind,
    busy,
    pending,
    retry: () =>
      pending ? submit(pending.command, pending.id) : Promise.resolve(null),
  };
}
export type WalletThread = ReturnType<typeof useWalletThread>;
