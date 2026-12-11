// src/lib/offlineSyncEngine.ts
// Core sync processor that replays the IndexedDB queue when back online

import { isReallyOnline, markOffline } from "@/lib/connectivityManager";
import type { OfflineOperation } from "./offlineQueue";
import { safeFetch } from "./safeFetch";
import { itemCreateReceiptSchema } from "./items/createContract";
import { qk } from "./queryKeys";
import {
  cancelCreateDeletePair,
  getAllPending,
  getQueueCount,
  removeFromQueue,
  removeStaleOperations,
  updateRetryCount,
  updateQueuedOperation,
} from "./offlineQueue";

export interface SyncResult {
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
  errors: Array<{ operationId: string; error: string }>;
}

// Query key map: feature → relevant React Query keys to invalidate
export const FEATURE_QUERY_KEYS: Record<string, string[][]> = {
  transfer: [["transfers"], ["balance-history"], ["account-balance"], ["accounts"], ["my-accounts"], ["analytics"], ["transactions"], ["transactions-today"]],
  transaction: [
    ["transactions"],
    ["transactions-today"],
    ["balance-history"],
    ["analytics"],
    ["account-balance"],
    ["accounts"],
    ["dashboard-stats"],
  ],
  item: [[...qk.scheduleItems()], [...qk.nfcTagItemsAll()]],
  "hub-message": [
    ["hub", "messages"],
    ["hub", "threads"],
  ],
  subtask: [["items"]],
  recurring: [["recurring-payments"], ["transactions"], ["account-balance"]],
  trip: [["trips"]],
  // Fitness writes also touch Schedule (slot completions).
  fitness: [["fitness"], [...qk.scheduleItems()], ["flexible-routines"]],
};

type InvalidateQueriesFn = (queryKeys: string[][]) => void;
type OnOperationSuccessFn = (
  op: OfflineOperation,
  serverResponse: unknown,
) => void;
type OnOperationFailureFn = (
  op: OfflineOperation,
  error: string,
  permanent: boolean,
) => void;

interface SyncEngineOptions {
  invalidateQueries: InvalidateQueriesFn;
  onOperationSuccess?: OnOperationSuccessFn;
  onOperationFailure?: OnOperationFailureFn;
  onQueueChange?: () => void;
  onSyncStart?: () => void;
  onSyncEnd?: (result: SyncResult) => void;
}

class OfflineSyncEngine {
  private isSyncing = false;
  private listeners = new Set<() => void>();
  private options: SyncEngineOptions;

  constructor(options: SyncEngineOptions) {
    this.options = options;
  }

  /**
   * Subscribe to queue changes (for UI indicator)
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners() {
    this.listeners.forEach((fn) => fn());
    this.options.onQueueChange?.();
  }

  /**
   * Get current syncing state
   */
  getIsSyncing(): boolean {
    return this.isSyncing;
  }

  /**
   * Get current pending count
   */
  async getPendingCount(): Promise<number> {
    return getQueueCount();
  }

  /**
   * Get all pending operations (for UI display)
   */
  async getPendingOperations(): Promise<OfflineOperation[]> {
    return getAllPending();
  }

  /**
   * Process all pending operations sequentially (FIFO)
   */
  async processQueue(): Promise<SyncResult> {
    // Prevent concurrent processing
    if (this.isSyncing) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        remaining: await this.getPendingCount(),
        errors: [],
      };
    }

    // Fast path: if the queue is empty, do NOT fire onSyncStart/onSyncEnd.
    // Otherwise the SyncPill repeatedly flashes "Syncing 0 changes\u2026" every
    // time something (focus, visibility, connectivity-changed) calls
    // processQueue() with nothing to process.
    const initialCount = await this.getPendingCount();
    if (initialCount === 0) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        remaining: 0,
        errors: [],
      };
    }

    this.isSyncing = true;
    this.options.onSyncStart?.();
    this.notifyListeners();

    const result: SyncResult = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      remaining: 0,
      errors: [],
    };

    try {
      // Clean up stale operations first (>24h old)
      await removeStaleOperations();

      // Cancel create+delete pairs (user created then deleted same entity offline)
      const allOps = await getAllPending();
      const createOps = allOps.filter(
        (op) => op.operation === "create" && op.tempId && !op.reviewRequired && op.feature !== "transaction" && op.feature !== "transfer",
      );
      for (const createOp of createOps) {
        // Look for a delete targeting this tempId's endpoint
        const matchingDelete = allOps.find(
          (op) =>
            op.operation === "delete" &&
            op.feature === createOp.feature &&
            op.endpoint.includes(createOp.tempId!),
        );
        if (matchingDelete) {
          await cancelCreateDeletePair(
            createOp.feature as OfflineOperation["feature"],
            createOp.tempId!,
          );
        }
      }

      // Refresh auth token before processing (JWT may have expired while offline)
      let activeActor: string | undefined;
      try {
        const { supabaseBrowser } = await import("@/lib/supabase/client");
        const supabase = supabaseBrowser();
        const { data } = await supabase.auth.getSession();
        activeActor = data.session?.user.id;
      } catch {
        // Auth refresh failed — continue anyway, individual requests may still work
      }

      const operations = await getAllPending();
      console.log(
        `[OFFLINE] syncEngine: ${operations.length} operations to process`,
      );
      if (operations.length === 0) {
        result.remaining = 0;
        return result;
      }

      for (const op of operations) {
        if (op.reviewRequired || (op.feature === "transfer" && (!activeActor || op.body.actor_id !== activeActor))) continue;
        if ((op.feature === "transaction" || op.endpoint === "/api/hub/wallet") && op.body.actor_id && op.body.actor_id !== activeActor) continue;
        result.processed++;
        const itemCreate = op.feature === "item" && op.operation === "create" && op.endpoint === "/api/items";
        // Bulk requests carry client ids, so replaying one can never duplicate: no review fence
        const bulkItems = op.feature === "item" && op.endpoint === "/api/items/bulk";
        const pauseItem = async (notSent = false) => {
          const error = notSent ? "Not sent. Queue storage unavailable." : "Save unverified. Check Schedule before retrying.";
          await updateQueuedOperation(op.id, { reviewRequired: true, metadata: { label: `${op.metadata?.label ?? "Item"} / ${notSent ? "Not sent" : "Check Schedule"}` } });
          result.failed++;
          result.errors.push({ operationId: op.id, error });
          this.options.invalidateQueries(FEATURE_QUERY_KEYS.item);
          this.options.onOperationFailure?.(op, error, false);
          this.notifyListeners();
        };

        // Older queued purchases have no durable server ID. Their original
        // dispatch may have committed. Let the owner compare the receipt first.
        if (op.feature === "transaction" && op.operation === "create" && op.endpoint === "/api/transactions" &&
            (!op.body.id || op.retryCount >= op.maxRetries)) {
          await updateQueuedOperation(op.id, { reviewRequired: true, metadata: {label: "Check Wallet History before retrying"} });
          result.failed++;
          this.notifyListeners();
          continue;
        }

        // Check max retries
        if (op.retryCount >= op.maxRetries && (op.feature === "transaction" || op.feature === "fitness" || op.feature === "transfer" || op.endpoint === "/api/hub/wallet")) {
          // Keep the workout input; Fitness shows it for Retry / Discard.
          await updateQueuedOperation(op.id, { reviewRequired: true, metadata: { label: `${op.metadata?.label ?? "Workout"} / Review` } });
          result.failed++;
          this.notifyListeners();
          continue;
        }
        if (op.retryCount >= op.maxRetries) {
          // Permanent failure — remove from queue
          await removeFromQueue(op.id);
          result.failed++;
          result.errors.push({
            operationId: op.id,
            error: `Max retries (${op.maxRetries}) exceeded`,
          });
          this.options.onOperationFailure?.(
            op,
            `Max retries exceeded for: ${op.metadata?.label || op.operation}`,
            true,
          );
          const droppedKeys = FEATURE_QUERY_KEYS[op.feature];
          if (droppedKeys) this.options.invalidateQueries(droppedKeys);
          this.notifyListeners();
          continue;
        }

        try {
          // Fence before dispatch: closing the browser after a commit cannot
          // cause an automatic duplicate create on the next sync pass.
          if (itemCreate && !await updateQueuedOperation(op.id, { reviewRequired: true })) {
            await pauseItem(true);
            continue;
          }
          console.log(
            `[OFFLINE] syncEngine: replaying ${op.feature}/${op.operation} => ${op.method} ${op.endpoint}`,
          );
          const response = await safeFetch(op.endpoint, {
            method: op.method,
            headers: { "Content-Type": "application/json", ...(op.feature === "transaction" && typeof op.body.operation_id === "string" && {"Idempotency-Key":op.body.operation_id}),
              ...(op.endpoint === "/api/hub/wallet" ? {"X-Wallet-Replay":"1"} : {}) },
            // A bulk request carries a whole chunk, so it gets a chunk's budget
            timeoutMs: bulkItems ? 30_000 : 10_000,
            ...(op.method !== "DELETE" || Object.keys(op.body).length > 0
              ? { body: JSON.stringify(op.body) }
              : {}),
          });

          if (itemCreate) {
            const receipt = await response.clone().json().catch(() => null);
            if (response.ok ? !itemCreateReceiptSchema.safeParse(receipt).success
              : !["not_started", "rolled_back"].includes(receipt?.completion?.status)) {
              await pauseItem();
              continue;
            }
            // Keep the fence through local acknowledgement/removal. A crash
            // after a complete response must not make another create replayable.
            if (!response.ok) await updateQueuedOperation(op.id, { reviewRequired: false });
          }

          if (response.ok) {
            // Success
            let serverResponse: unknown = null;
            try {
              serverResponse = await response.json();
            } catch {
              // Some endpoints may not return JSON
            }

            await removeFromQueue(op.id);
            result.succeeded++;
            console.log(
              `[OFFLINE] syncEngine: SUCCESS ${op.feature}/${op.operation} (${op.id})`,
            );

            // The server may have refused some items of a bulk create; say so, once
            const refused =
              bulkItems && op.method === "POST"
                ? ((serverResponse as { failed?: unknown[] } | null)?.failed?.length ?? 0)
                : 0;
            if (refused > 0) {
              result.failed++;
              result.errors.push({ operationId: op.id, error: `${refused} not saved` });
              this.options.onOperationFailure?.(op, `${refused} not saved`, true);
            }

            // Notify for post-sync reconciliation
            this.options.onOperationSuccess?.(op, serverResponse);

            // Invalidate relevant React Query caches
            const keys = FEATURE_QUERY_KEYS[op.feature];
            if (keys) {
              this.options.invalidateQueries(keys);
            }
            if (op.endpoint === "/api/hub/wallet") {
              this.options.invalidateQueries([...FEATURE_QUERY_KEYS.transaction, [...qk.drafts()]]);
            }

            this.notifyListeners();
          } else if ((["transaction", "transfer", "fitness"].includes(op.feature) || op.endpoint === "/api/hub/wallet") && response.status >= 400 && response.status < 500) {
            // Workout logs are never dropped: a conflict (another device changed
            // the set) or a rejected replay keeps its input for review in
            // Fitness. 401 = expired session → retry on the next pass.
            if (response.status === 401) {
              await updateRetryCount(op.id, op.retryCount + 1);
            } else {
              const label = op.metadata?.label ?? op.feature;
              await updateQueuedOperation(op.id, {
                reviewRequired: true,
                metadata: { label: `${label} / ${response.status === 409 ? "Conflict" : "Review"}` },
              });
            }
            result.failed++;
            result.errors.push({ operationId: op.id, error: `HTTP ${response.status}` });
            this.options.invalidateQueries(FEATURE_QUERY_KEYS[op.feature]);
            this.options.onOperationFailure?.(op, `HTTP ${response.status}`, false);
            this.notifyListeners();
          } else if (response.status >= 400 && response.status < 500) {
            // Client error — won't succeed on retry, remove
            let errorMessage = `HTTP ${response.status}`;
            try {
              const errorBody = await response.json();
              errorMessage =
                errorBody.error || errorBody.message || errorMessage;
            } catch {
              // ignore
            }

            await removeFromQueue(op.id);
            result.failed++;
            result.errors.push({
              operationId: op.id,
              error: errorMessage,
            });
            this.options.onOperationFailure?.(op, errorMessage, true);
            // Rows shown optimistically for this operation must not outlive it
            const refusedKeys = FEATURE_QUERY_KEYS[op.feature];
            if (refusedKeys) this.options.invalidateQueries(refusedKeys);
            this.notifyListeners();
          } else {
            // Server error (5xx) — increment retry, keep in queue
            await updateRetryCount(op.id, op.retryCount + 1);
            result.failed++;
            result.errors.push({
              operationId: op.id,
              error: `Server error: ${response.status}`,
            });
            this.options.onOperationFailure?.(
              op,
              `Server error (${response.status}), will retry`,
              false,
            );
            this.notifyListeners();
          }
        } catch (err) {
          if (itemCreate) { await pauseItem(); continue; }
          // Network error — still offline, stop processing
          const errorMessage =
            err instanceof Error ? err.message : "Network error";

          // If it's a genuine network error (not a code error), stop all processing
          if (
            errorMessage.includes("fetch") ||
            errorMessage.includes("network") ||
            errorMessage.includes("Failed to fetch") ||
            errorMessage.includes("NetworkError") ||
            !isReallyOnline()
          ) {
            // Network is down — stop processing, keep everything in queue
            markOffline();
            break;
          }

          // Other error — increment retry
          await updateRetryCount(op.id, op.retryCount + 1);
          result.failed++;
          result.errors.push({
            operationId: op.id,
            error: errorMessage,
          });
          this.notifyListeners();
        }
      }

      result.remaining = await this.getPendingCount();
    } finally {
      this.isSyncing = false;
      this.options.onSyncEnd?.(result);
      this.notifyListeners();
    }

    return result;
  }
}

// Singleton instance — initialized once in SyncContext
let engineInstance: OfflineSyncEngine | null = null;

export function createSyncEngine(
  options: SyncEngineOptions,
): OfflineSyncEngine {
  engineInstance = new OfflineSyncEngine(options);
  return engineInstance;
}

export function getSyncEngine(): OfflineSyncEngine | null {
  return engineInstance;
}

export { OfflineSyncEngine };
