"use client";

import { invalidateAccountData } from "@/lib/queryInvalidation";
import { CACHE_TIMES } from "@/lib/queryConfig";
import { useUser } from "@/contexts/UserContext";
import { pendingWalletOperation } from "@/lib/walletOperation";
import { qk } from "@/lib/queryKeys";
import type { AccountType } from "@/lib/balance-utils";
import { safeFetch } from "@/lib/safeFetch";
import { ToastIcons } from "@/lib/toastIcons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

type DraftTransaction = {
  id: string;
  date: string;
  amount: number;
  description: string;
  category_id: string | null;
  subcategory_id: string | null;
  voice_transcript: string | null;
  confidence_score: number | null;
  inserted_at: string;
  account_id: string;
  scheduled_date?: string | null;
  is_debt_return?: boolean | null;
  wallet_cash_status?: "paid" | "review" | null;
  accounts: { name: string; currency?: string | null; type?: AccountType };
  category?: { name: string } | null;
  subcategory?: { name: string } | null;
};

type DraftConfirmInput = {
  operation_id?: string;
  id: string;
  amount: string;
  category_id: string;
  subcategory_id?: string;
  description?: string;
  date: string;
  account_id: string;
};

const draftListKey = (accountId?: string, viewer?: string) =>
  accountId ? [...qk.drafts(), "wallet", viewer, accountId] as const : qk.drafts();

async function fetchDrafts(accountId?: string, viewer?: string): Promise<DraftTransaction[]> {
  const res = accountId && viewer
    ? await fetch(`/api/drafts?${new URLSearchParams({ accountId, viewer })}`, { cache: "no-store" })
    : await fetch("/api/drafts");
  if (!res.ok) {
    throw new Error("Failed to fetch drafts");
  }
  const data = await res.json();
  return data.drafts || [];
}

/**
 * OPTIMIZED: Drafts with smart caching
 * - 1 minute staleTime (may be added frequently)
 * - Refetch on window focus (user might add from another device)
 */
export function useDrafts(accountId?: string, active = true) {
  const viewer = useUser()?.id;
  return useQuery({
    queryKey: draftListKey(accountId, viewer),
    queryFn: () => fetchDrafts(accountId, viewer),
    enabled: active && (!accountId || !!viewer),
    staleTime: CACHE_TIMES.DRAFTS, // 1 minute
    refetchOnWindowFocus: true,
    refetchOnMount: "always", // Always check for new drafts
  });
}

export function useDraftCount() {
  const { data: drafts = [] } = useDrafts();
  return drafts.length;
}

/**
 * Delete a draft with optimistic updates
 * Draft disappears instantly, rolls back on error
 */
export function useDeleteDraft(accountId?: string) {
  const queryClient = useQueryClient();
  const listKey = draftListKey(accountId, useUser()?.id);

  return useMutation({
    mutationFn: async (draftId: string) => {
      const res = await safeFetch(`/api/drafts/${draftId}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete draft");
      }

      return draftId;
    },
    onMutate: async (draftId) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: qk.drafts() });

      // Snapshot the previous value
      const previousDrafts = queryClient.getQueryData<DraftTransaction[]>(
        listKey,
      );

      // Find the draft to get its amount for balance update
      const deletedDraft = previousDrafts?.find((d) => d.id === draftId);
      const previousBalance = deletedDraft
        ? (queryClient.getQueryData([
            "account-balance",
            deletedDraft.account_id,
          ]) as
            | { balance: number; pending_drafts?: number; draft_count?: number }
            | undefined)
        : undefined;

      // Optimistically remove from drafts
      queryClient.setQueryData<DraftTransaction[]>(listKey, (old) => {
        if (!old) return old;
        return old.filter((d) => d.id !== draftId);
      });

      // Optimistically update balance (reduce pending drafts)
      if (previousBalance && deletedDraft) {
        queryClient.setQueryData(["account-balance", deletedDraft.account_id], {
          ...previousBalance,
          pending_drafts:
            (previousBalance.pending_drafts || 0) - deletedDraft.amount,
          draft_count: Math.max(0, (previousBalance.draft_count || 1) - 1),
        });
      }

      return {
        previousDrafts,
        previousBalance,
        accountId: deletedDraft?.account_id,
        deletedDraft,
      };
    },
    onError: (err, draftId, context) => {
      // Rollback on error
      if (context?.previousDrafts) {
        queryClient.setQueryData(listKey, context.previousDrafts);
      }
      if (context?.previousBalance && context?.accountId) {
        queryClient.setQueryData(
          ["account-balance", context.accountId],
          context.previousBalance,
        );
      }
    },
    onSuccess: (deletedId, _, context) => {
      toast.success("Draft deleted", {
        duration: 4000,
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              const res = await safeFetch("/api/recycle-bin/restore", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ module: "drafts", id: deletedId }),
              });
              if (!res.ok) throw new Error("Failed to restore");
              queryClient.invalidateQueries({ queryKey: qk.drafts() });
              invalidateAccountData(queryClient, context?.accountId ?? accountId);
              toast.success("Draft restored");
            } catch {
              toast.error("Failed to undo");
            }
          },
        },
      });
    },
    onSettled: (_, __, ___, context) => {
      queryClient.invalidateQueries({ queryKey: qk.drafts() });
      invalidateAccountData(queryClient, context?.accountId ?? accountId);
    },
  });
}

/**
 * Confirm a draft (convert to transaction) with optimistic updates
 * Draft disappears instantly and transaction appears
 */
export function useConfirmDraft(accountId?: string) {
  const viewer = useUser();
  const queryClient = useQueryClient();
  const listKey = draftListKey(accountId, viewer?.id);

  return useMutation({
    mutationFn: async (input: DraftConfirmInput) => {
      const { id, ...data } = input;
      if (!viewer?.id) throw new Error("Sign in to confirm a draft");
      const pending = await pendingWalletOperation(viewer.id, `confirm-${id}`, data);
      data.operation_id ??= pending.id;
      const res = await safeFetch(`/api/drafts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        if (res.status < 500) pending.finish();
        throw new Error(errorData.error || "Failed to confirm draft");
      }

      const receipt = await res.json();
      pending.finish();
      return receipt;
    },
    onMutate: async (input) => {
      // Cancel outgoing refetches for ALL queries
      await queryClient.cancelQueries({ queryKey: qk.drafts() });
      await queryClient.cancelQueries({
        queryKey: ["transactions"],
        exact: false,
      });
      await queryClient.cancelQueries({ queryKey: ["account-balance"] });

      // Snapshot previous values
      const previousDrafts = queryClient.getQueryData<DraftTransaction[]>(
        listKey,
      );
      const previousTransactions = accountId ? undefined : queryClient.getQueriesData({
        queryKey: ["transactions"],
      });

      const previousBalance = queryClient.getQueryData([
        "account-balance",
        input.account_id,
      ]) as
        | { balance: number; pending_drafts?: number; draft_count?: number }
        | undefined;

      // Optimistically remove from drafts
      queryClient.setQueryData<DraftTransaction[]>(listKey, (old) => {
        if (!old) return old;
        return old.filter((d) => d.id !== input.id);
      });

      // Optimistically add to ALL transaction queries
      const optimisticTransaction = {
        id: input.id,
        date: input.date,
        amount: parseFloat(input.amount),
        description: input.description || null,
        account_id: input.account_id,
        category: null,
        subcategory: null,
        category_id: input.category_id,
        subcategory_id: input.subcategory_id || null,
        inserted_at: new Date().toISOString(),
      };

      // Wallet review keeps the editable list optimistic; ledger views refresh after commit.
      if (!accountId) queryClient.setQueriesData<unknown[]>(
        { queryKey: ["transactions"] },
        (old) => {
          if (!old) return [optimisticTransaction];
          return [optimisticTransaction, ...old];
        },
      );

      // Paid drafts already affect expected cash. Refresh all money fields together
      // from the committed receipt, including when a draft moves accounts.

      return {
        previousDrafts,
        previousTransactions,
        previousBalance,
        accountId: input.account_id,
      };
    },
    onSuccess: (result) => {
      const transactionId: string | undefined = result?.transaction?.id ?? result?.id;
      toast.success("Draft confirmed!", {
        icon: ToastIcons.success,
        duration: 4000,
        action: {
          label: "Undo",
          onClick: async () => {
            if (!transactionId) {
              toast.error("Cannot undo — transaction ID unavailable");
              return;
            }
            try {
              const response = await safeFetch(`/api/drafts/${transactionId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ undo: true, operation_id: result.operation_id }),
              });
              if (!response.ok) throw new Error("Undo failed");
              invalidateAccountData(queryClient);
              queryClient.invalidateQueries({ queryKey: qk.drafts() });
              queryClient.invalidateQueries({ queryKey: ["transactions"] });
              queryClient.invalidateQueries({ queryKey: ["account-balance"] });
              toast.success("Draft restored", { icon: ToastIcons.update });
            } catch {
              toast.error("Failed to undo");
            }
          },
        },
      });
    },
    onError: (err, input, context) => {
      // Rollback on error
      if (context?.previousDrafts) {
        queryClient.setQueryData(listKey, context.previousDrafts);
      }
      if (context?.previousTransactions) {
        context.previousTransactions.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      if (context?.previousBalance && context?.accountId) {
        queryClient.setQueryData(
          ["account-balance", context.accountId],
          context.previousBalance,
        );
      }
      toast.error("Failed to confirm draft", { icon: ToastIcons.error });
    },
    onSettled: () => {
      invalidateAccountData(queryClient);
      queryClient.invalidateQueries({ queryKey: qk.drafts() });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["account-balance"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}
