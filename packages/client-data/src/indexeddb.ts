import type { Change, PendingOperation } from "@kdsfac/contracts";
import type { DurableStore, DurableTransaction, QueueState } from "./index.js";

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

/** One database per authenticated tenant/outlet/actor/device scope; no credentials. */
export class IndexedDbStore implements DurableStore {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly scope: {
      tenantId: string;
      outletId: string;
      deviceId: string;
      actorId: string;
    },
  ) {}

  static async open(
    scope: {
      tenantId: string;
      outletId: string;
      actorId: string;
      deviceId: string;
    },
    factory: IDBFactory = indexedDB,
  ): Promise<IndexedDbStore> {
    const opening = factory.open(
      `kdsfac-sync-v1:${JSON.stringify([scope.tenantId, scope.outletId, scope.actorId, scope.deviceId])}`,
      2,
    );
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains("operations")) {
        db.createObjectStore("operations", {
          keyPath: "operationId",
        }).createIndex("sequence", "clientSequence", { unique: true });
        db.createObjectStore("changes", { keyPath: "cursor" });
        db.createObjectStore("metadata");
      }
      if (!db.objectStoreNames.contains("receipts"))
        db.createObjectStore("receipts", { keyPath: "operationId" });
    };
    const db = await request(opening);
    db.onversionchange = () => db.close();
    return new IndexedDbStore(db, { ...scope });
  }

  close(): void {
    this.db.close();
  }

  /** Callbacks must await only this transaction's methods, never network/timers. */
  async transaction<T>(
    work: (tx: DurableTransaction) => Promise<T>,
  ): Promise<T> {
    const tx = this.db.transaction(
      ["operations", "changes", "metadata", "receipts"],
      "readwrite",
    );
    const completed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(tx.error ?? new Error("Local transaction aborted"));
      tx.onerror = () => {}; // onabort reports the final transaction outcome.
    });
    // Observe aborts immediately, including when the callback itself fails.
    void completed.catch(() => {});
    const operations = tx.objectStore("operations");
    try {
      const result = await work({
        nextSequence: async () => {
          const metadata = tx.objectStore("metadata");
          const saved = await request(metadata.get("sequence"));
          const last = await request(
            operations.index("sequence").openCursor(null, "prev"),
          );
          const next =
            Math.max(saved ?? 0, last?.value.clientSequence ?? 0) + 1;
          if (!Number.isSafeInteger(next))
            throw new Error("Client sequence exhausted");
          await request(metadata.put(next, "sequence"));
          return next;
        },
        saveReceipt: async (receipt) => {
          const operation = await request(operations.get(receipt.operationId));
          if (!operation) throw new Error("Receipt has no pending operation");
          await request(tx.objectStore("receipts").put(receipt));
        },
        clearReceipt: async (id) => {
          await request(tx.objectStore("receipts").delete(id));
        },
        replaceSnapshot: async (snapshot, resetCursor = false) => {
          const p = snapshot.context.principal;
          if (
            p.tenantId !== this.scope.tenantId ||
            p.outletId !== this.scope.outletId ||
            p.actorId !== this.scope.actorId ||
            p.deviceId !== this.scope.deviceId
          )
            throw new Error("Snapshot belongs to another session scope");
          if (!/^\d+$/.test(snapshot.cursor))
            throw new Error("Invalid snapshot cursor");
          const metadata = tx.objectStore("metadata");
          const previous = await request(metadata.get("cursor"));
          if (!resetCursor && BigInt(previous ?? "0") > BigInt(snapshot.cursor))
            throw new Error("Stale snapshot");
          await request(metadata.put(snapshot, "snapshot"));
          await request(metadata.put(snapshot.cursor, "cursor"));
          await request(tx.objectStore("changes").clear());
        },
        putOperation: async (operation) => {
          if (
            operation.outletId !== this.scope.outletId ||
            operation.deviceId !== this.scope.deviceId
          )
            throw new Error("Operation belongs to another outlet or device");
          // add, rather than put: an uncertain command must never be overwritten.
          await request(operations.add(operation));
        },
        acknowledge: async (id) => {
          await request(operations.delete(id));
          await request(tx.objectStore("receipts").delete(id));
        },
        applyChanges: async (changes: Change[], cursor: string) => {
          if (!/^\d+$/.test(cursor)) throw new Error("Invalid cursor");
          const previous = await request(
            tx.objectStore("metadata").get("cursor"),
          );
          let last = BigInt(previous ?? "0");
          for (const change of changes) {
            if (
              !/^\d+$/.test(change.cursor) ||
              BigInt(change.cursor) <= last ||
              BigInt(change.cursor) > BigInt(cursor) ||
              change.event.tenantId !== this.scope.tenantId ||
              change.event.outletId !== this.scope.outletId
            )
              throw new Error("Invalid or out-of-scope change batch");
            await request(tx.objectStore("changes").add(change));
            last = BigInt(change.cursor);
          }
          if (BigInt(cursor) < last)
            throw new Error("Cursor cannot move backwards");
          await request(tx.objectStore("metadata").put(cursor, "cursor"));
        },
      });
      await completed;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Already aborted or completed. */
      }
      await completed.catch(() => {});
      throw error;
    }
  }

  get lockName(): string {
    return this.db.name;
  }

  async state(): Promise<QueueState> {
    const tx = this.db.transaction(["operations", "metadata", "receipts"]);
    const [snapshot, operations, receipts] = await Promise.all([
      request(tx.objectStore("metadata").get("snapshot")),
      request(tx.objectStore("operations").index("sequence").getAll()),
      request(tx.objectStore("receipts").getAll()),
    ]);
    return { snapshot: snapshot ?? null, operations, receipts };
  }

  async pending(limit: number): Promise<PendingOperation[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Error("Pending limit must be between 1 and 1000");
    return request(
      this.db
        .transaction("operations")
        .objectStore("operations")
        .index("sequence")
        .getAll(undefined, limit),
    );
  }

  async cursor(): Promise<string | null> {
    return (
      (await request(
        this.db.transaction("metadata").objectStore("metadata").get("cursor"),
      )) ?? null
    );
  }
}
