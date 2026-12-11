// src/lib/offlineQueue.ts
// IndexedDB wrapper for offline operation queue

import { offlinePendingActions } from "@/lib/stores/offlinePendingStore";

const DB_NAME = "budget-offline";
const DB_VERSION = 1;
const STORE_NAME = "pending-ops";
const MAX_QUEUE_SIZE = 200;
const MAX_PAYLOAD_SIZE = 64 * 1024; // 64KB

export interface OfflineOperation {
  id: string;
  feature: "transfer" | "transaction" | "item" | "hub-message" | "subtask" | "recurring" | "trip" | "fitness";
  operation:
    | "create"
    | "update"
    | "delete"
    | "complete"
    | "postpone"
    | "skip"
    | "cancel"
    | "confirm"
    | "toggle"
    | "archive";
  endpoint: string;
  method: "POST" | "PATCH" | "DELETE";
  body: Record<string, unknown>;
  tempId?: string;
  createdAt: number;
  retryCount: number;
  maxRetries: number;
  /** A source write may have committed. Retain input; never replay blindly. */
  reviewRequired?: boolean;
  metadata?: {
    label: string;
    icon?: string;
  };
}

export type QueueableOperation = Omit<
  OfflineOperation,
  "id" | "createdAt" | "retryCount" | "maxRetries"
> & {
  maxRetries?: number;
};

// In-memory fallback for environments where IndexedDB isn't available (e.g. iOS private browsing)
let memoryQueue: OfflineOperation[] = [];
let useMemoryFallback = false;

/** Notify listeners (SyncContext) that the queue changed */
function notifyQueueChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("offline-queue-changed"));
  }
}

function generateId(): string {
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      useMemoryFallback = true;
      reject(new Error("IndexedDB not available"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      console.warn(
        "[offlineQueue] IndexedDB open failed, using memory fallback",
      );
      useMemoryFallback = true;
      reject(request.error);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("feature", "feature", { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };
  });
}

export async function addToQueue(op: QueueableOperation): Promise<string> {
  const operation: OfflineOperation = {
    ...op,
    id: generateId(),
    createdAt: Date.now(),
    retryCount: 0,
    maxRetries: op.maxRetries ?? 5,
  };

  console.log(
    `[OFFLINE] addToQueue: ${op.feature}/${op.operation} => ${operation.id} (tempId=${op.tempId || "none"})`,
  );

  // Check payload size
  const bodySize = new Blob([JSON.stringify(operation.body)]).size;
  if (bodySize > MAX_PAYLOAD_SIZE) {
    throw new Error("Payload too large for offline queue");
  }

  // Duplicate detection: for "update" operations targeting the same endpoint,
  // replace the existing queued operation instead of adding a duplicate
  if (op.feature !== "transfer" && op.operation === "update" && op.endpoint) {
    try {
      const existing = await findPendingOperation(
        op.feature,
        op.operation,
        op.endpoint,
      );
      if (existing) {
        // Remove the old one, the new one will be added below with latest data
        await removeFromQueue(existing.id);
      }
    } catch {
      // Ignore errors during dedup — just add normally
    }
  }

  if (useMemoryFallback) {
    if (op.feature === "transaction" || op.feature === "transfer" || op.endpoint === "/api/hub/wallet") throw new Error("Cannot save the pending Wallet operation on this device");
    if (memoryQueue.length >= MAX_QUEUE_SIZE) {
      throw new Error("Too many pending changes. Please connect to sync.");
    }
    memoryQueue.push(operation);
    offlinePendingActions.increment();
    notifyQueueChanged();
    return operation.id;
  }

  // Increment the UI count BEFORE the async IDB write so the
  // pending badge updates instantly, even if IndexedDB is slow.
  offlinePendingActions.increment();
  console.log(
    `[OFFLINE] addToQueue: incremented pending count to ${offlinePendingActions.getCount()}`,
  );
  notifyQueueChanged();

  try {
    const db = await openDB();

    try {
      // Check queue size
      const count = await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => resolve(countReq.result);
        countReq.onerror = () => reject(countReq.error);
      });

      if (count >= MAX_QUEUE_SIZE) {
        // Undo the optimistic increment
        offlinePendingActions.decrement();
        throw new Error("Too many pending changes. Please connect to sync.");
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const addReq = store.add(operation);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("Pending write aborted"));
        addReq.onerror = () => reject(addReq.error);
      });
    } finally {
      db.close();
    }

    return operation.id;
  } catch (err) {
    if (op.feature === "transaction" || op.feature === "transfer" || op.endpoint === "/api/hub/wallet") {
      offlinePendingActions.decrement();
      throw err;
    }
    // Fall back to memory — the increment already happened above
    if (!useMemoryFallback) {
      useMemoryFallback = true;
      memoryQueue.push(operation);
      // Count was already incremented optimistically — no double-increment
      return operation.id;
    }
    // If memory fallback already active and this still failed, undo increment
    offlinePendingActions.decrement();
    throw err;
  }
}

export async function removeFromQueue(id: string): Promise<void> {
  const removeFromMemory = () => {
    const at = memoryQueue.findIndex(op => op.id === id);
    if (at === -1) return;
    memoryQueue.splice(at, 1);
    offlinePendingActions.decrement();
    notifyQueueChanged();
  };
  if (useMemoryFallback) { removeFromMemory(); return; }
  try {
    const db = await openDB();
    try {
      const removed = await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const exists = store.getKey(id);
        let found = false;
        exists.onsuccess = () => {
          found = exists.result !== undefined;
          if (found) store.delete(id);
        };
        tx.oncomplete = () => resolve(found);
        tx.onabort = () => reject(tx.error ?? new Error("Pending removal aborted"));
      });
      if (removed) {
        offlinePendingActions.decrement();
        notifyQueueChanged();
      }
    } finally {
      db.close();
    }
  } catch {
    removeFromMemory();
  }
}

export async function getAllPending(): Promise<OfflineOperation[]> {
  if (useMemoryFallback) {
    return [...memoryQueue].sort((a, b) => a.createdAt - b.createdAt);
  }

  try {
    const db = await openDB();
    try {
      const ops = await new Promise<OfflineOperation[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const index = store.index("createdAt");
        const getAllReq = index.getAll();
        getAllReq.onsuccess = () =>
          resolve(getAllReq.result as OfflineOperation[]);
        getAllReq.onerror = () => reject(getAllReq.error);
      });
      return ops;
    } finally {
      db.close();
    }
  } catch {
    return [...memoryQueue].sort((a, b) => a.createdAt - b.createdAt);
  }
}

export async function clearQueue(): Promise<void> {
  if (useMemoryFallback) {
    memoryQueue = [];
    offlinePendingActions.reset();
    notifyQueueChanged();
    return;
  }

  try {
    const db = await openDB();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const clearReq = store.clear();
        clearReq.onsuccess = () => resolve();
        clearReq.onerror = () => reject(clearReq.error);
      });
    } finally {
      db.close();
    }
    offlinePendingActions.reset();
    notifyQueueChanged();
  } catch {
    memoryQueue = [];
    offlinePendingActions.reset();
    notifyQueueChanged();
  }
}

export async function getQueueCount(): Promise<number> {
  if (useMemoryFallback) {
    return memoryQueue.length;
  }

  try {
    const db = await openDB();
    try {
      const count = await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => resolve(countReq.result);
        countReq.onerror = () => reject(countReq.error);
      });
      return count;
    } finally {
      db.close();
    }
  } catch {
    return memoryQueue.length;
  }
}

export async function updateRetryCount(
  id: string,
  count: number,
): Promise<void> {
  if (useMemoryFallback) {
    const op = memoryQueue.find((o) => o.id === id);
    if (op) op.retryCount = count;
    return;
  }

  try {
    const db = await openDB();
    try {
      const op = await new Promise<OfflineOperation | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(id);
          getReq.onsuccess = () =>
            resolve(getReq.result as OfflineOperation | undefined);
          getReq.onerror = () => reject(getReq.error);
        },
      );

      if (op) {
        op.retryCount = count;
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const putReq = store.put(op);
          putReq.onsuccess = () => resolve();
          putReq.onerror = () => reject(putReq.error);
        });
      }
    } finally {
      db.close();
    }
  } catch {
    const op = memoryQueue.find((o) => o.id === id);
    if (op) op.retryCount = count;
  }
}

/**
 * Update the body/metadata of a queued operation (for editing pending offline transactions)
 */
export async function updateQueuedOperation(
  id: string,
  updates: {
    reviewRequired?: boolean;
    body?: Record<string, unknown>;
    metadata?: { label: string; icon?: string };
  },
): Promise<boolean> {
  if (useMemoryFallback) {
    const op = memoryQueue.find((o) => o.id === id);
    if (!op) return false;
    if (updates.body) op.body = { ...op.body, ...updates.body };
    if (updates.reviewRequired !== undefined) op.reviewRequired = updates.reviewRequired;
    if (updates.metadata) op.metadata = { ...op.metadata, ...updates.metadata };
    notifyQueueChanged();
    // A replay fence must survive a browser restart, not just a memory write.
    return updates.reviewRequired !== true;
  }

  try {
    const db = await openDB();
    try {
      const op = await new Promise<OfflineOperation | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(id);
          getReq.onsuccess = () =>
            resolve(getReq.result as OfflineOperation | undefined);
          getReq.onerror = () => reject(getReq.error);
        },
      );

      if (!op) {
        return false;
      }

      if (updates.body) op.body = { ...op.body, ...updates.body };
      if (updates.reviewRequired !== undefined) op.reviewRequired = updates.reviewRequired;
      if (updates.metadata)
        op.metadata = { ...op.metadata, ...updates.metadata };

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const putReq = store.put(op);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
        putReq.onerror = () => reject(putReq.error);
      });
    } finally {
      db.close();
    }
    notifyQueueChanged();
    return true;
  } catch {
    const op = memoryQueue.find((o) => o.id === id);
    if (!op) return false;
    if (updates.body) op.body = { ...op.body, ...updates.body };
    if (updates.metadata) op.metadata = { ...op.metadata, ...updates.metadata };
    if (updates.reviewRequired !== undefined) op.reviewRequired = updates.reviewRequired;
    notifyQueueChanged();
    return updates.reviewRequired !== true;
  }
}

/**
 * Remove stale operations older than maxAge (default 24 hours)
 */
export async function removeStaleOperations(
  maxAgeMs: number = 24 * 60 * 60 * 1000,
): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  const allOps = await getAllPending();
  // Workout logs are never aged out: a session logged offline for a weekend
  // must still reach the server (replay is idempotent by op id).
  const stale = allOps.filter((op) => !op.reviewRequired && op.feature !== "transaction" && op.feature !== "fitness" && op.feature !== "transfer" && op.endpoint !== "/api/hub/wallet" && op.createdAt < cutoff);

  for (const op of stale) {
    await removeFromQueue(op.id);
  }

  return stale.length;
}

/**
 * Find a pending operation by feature + operation + target (for dedup)
 */
export async function findPendingOperation(
  feature: OfflineOperation["feature"],
  operation: OfflineOperation["operation"],
  targetId?: string,
): Promise<OfflineOperation | undefined> {
  const allOps = await getAllPending();
  return allOps.find((op) => {
    if (op.feature !== feature || op.operation !== operation) return false;
    if (targetId) {
      // Check body.id or tempId
      return op.body?.id === targetId || op.tempId === targetId;
    }
    return true;
  });
}

/**
 * Take items back out of queued bulk creates (Undo before they reached the
 * server). Returns the ids that were still waiting in the queue.
 */
export async function removeQueuedItemCreates(ids: string[]): Promise<string[]> {
  const wanted = new Set(ids);
  const taken: string[] = [];
  for (const op of await getAllPending()) {
    if (
      op.feature !== "item" ||
      op.method !== "POST" ||
      op.endpoint !== "/api/items/bulk" ||
      op.reviewRequired
    ) {
      continue;
    }
    const items = Array.isArray(op.body.items)
      ? (op.body.items as { id?: string }[])
      : [];
    const keep = items.filter((item) => !(item.id && wanted.has(item.id)));
    if (keep.length === items.length) continue;
    for (const item of items) {
      if (item.id && wanted.has(item.id)) taken.push(item.id);
    }
    if (keep.length === 0) {
      await removeFromQueue(op.id);
    } else {
      await updateQueuedOperation(op.id, {
        body: { items: keep },
        metadata: {
          label: `Add ${keep.length} item${keep.length === 1 ? "" : "s"}`,
        },
      });
    }
  }
  return taken;
}

/**
 * Cancel a create+delete pair for the same temp entity (net zero)
 */
export async function cancelCreateDeletePair(
  feature: OfflineOperation["feature"],
  tempId: string,
): Promise<boolean> {
  const allOps = await getAllPending();
  const createOp = allOps.find(
    (op) =>
      op.feature === feature &&
      op.operation === "create" &&
      !op.reviewRequired &&
      op.tempId === tempId,
  );
  const deleteOp = allOps.find(
    (op) =>
      op.feature === feature &&
      op.operation === "delete" &&
      (op.body?.id === tempId || op.tempId === tempId),
  );

  if (createOp && deleteOp) {
    await removeFromQueue(createOp.id);
    await removeFromQueue(deleteOp.id);
    return true;
  }
  return false;
}
