import type { DurableStore, DurableTransaction, QueueState } from "./index.js";
import type { PendingOperation, Change, SyncSnapshot } from "@kdsfac/contracts";

export interface JournalDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...values: (string | number)[]): Record<string, unknown> | undefined;
    all(...values: (string | number)[]): Record<string, unknown>[];
    run(...values: (string | number)[]): unknown;
  };
  close(): void;
}
export type JournalScope = {
  tenantId: string;
  outletId: string;
  actorId: string;
  deviceId: string;
};
/** Main-process/native adapter. Never export this module through the browser entry. */
export class SqliteJournal implements DurableStore {
  private db: JournalDatabase;
  private closed = false;
  private tail: Promise<void> = Promise.resolve();
  readonly lockName: string;
  constructor(db: JournalDatabase, lockName: string, private readonly scope: JournalScope) {
    this.scope = { ...scope };
    this.lockName = lockName;
    this.db = db;
    try {
      this.db.exec(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
      );
      const version = this.db.prepare("PRAGMA user_version").get()!;
      if (version.user_version !== 0 && version.user_version !== 1)
        throw new Error("Unsupported journal schema");
      this.db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, document TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY REFERENCES operations(id) ON DELETE CASCADE, document TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS changes(cursor TEXT PRIMARY KEY, document TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS metadata(name TEXT PRIMARY KEY, value TEXT NOT NULL);
        PRAGMA user_version=1; COMMIT;`);
      const saved = this.get("scope");
      const fingerprint = JSON.stringify([
        scope.tenantId,
        scope.outletId,
        scope.actorId,
        scope.deviceId,
      ]);
      if (saved && saved !== fingerprint)
        throw new Error("Journal belongs to another session scope");
      if (!saved) this.put("scope", fingerprint);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  private get(key: string): string | null {
    return (
      (this.db.prepare("SELECT value FROM metadata WHERE name=?").get(key)
        ?.value as string | undefined) ?? null
    );
  }
  private put(key: string, value: string) {
    this.db
      .prepare(
        "INSERT INTO metadata(name,value) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      )
      .run(key, value);
  }
  private schedule<T>(work: () => T | Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("Journal is closed"));
    const result = this.tail.then(() => {
      if (this.closed) throw new Error("Journal is closed");
      return work();
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  /** Await only transaction methods inside the callback, never network/timers. */
  transaction<T>(work: (tx: DurableTransaction) => Promise<T>): Promise<T> {
    return this.schedule(async () => {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const result = await work({
          nextSequence: async () => {
            const last = this.db
              .prepare("SELECT max(sequence) AS sequence FROM operations")
              .get()!.sequence;
            const next =
              Math.max(Number(this.get("sequence") ?? 0), Number(last ?? 0)) +
              1;
            if (!Number.isSafeInteger(next))
              throw new Error("Client sequence exhausted");
            this.put("sequence", String(next));
            return next;
          },
          putOperation: async (operation) => {
            if (
              operation.deviceId !== this.scope.deviceId ||
              operation.outletId !== this.scope.outletId
            )
              throw new Error("Operation belongs to another outlet or device");
            if (
              !Number.isSafeInteger(operation.clientSequence) ||
              operation.clientSequence < 1
            )
              throw new Error("Invalid client sequence");
            this.db
              .prepare(
                "INSERT INTO operations(id,sequence,document) VALUES (?,?,?)",
              )
              .run(
                operation.operationId,
                operation.clientSequence,
                JSON.stringify(operation),
              );
          },
          acknowledge: async (id) => {
            this.db.prepare("DELETE FROM operations WHERE id=?").run(id);
          },
          saveReceipt: async (receipt) => {
            this.db
              .prepare(
                "INSERT INTO receipts(id,document) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document",
              )
              .run(receipt.operationId, JSON.stringify(receipt));
          },
          clearReceipt: async (id) => {
            this.db.prepare("DELETE FROM receipts WHERE id=?").run(id);
          },
          applyChanges: async (changes: Change[], cursor: string) => {
            if (!/^\d+$/.test(cursor)) throw new Error("Invalid cursor");
            let previous = BigInt(this.get("cursor") ?? "0");
            for (const change of changes) {
              if (
                !/^\d+$/.test(change.cursor) ||
                BigInt(change.cursor) <= previous ||
                BigInt(change.cursor) > BigInt(cursor) ||
                change.event.tenantId !== this.scope.tenantId ||
                change.event.outletId !== this.scope.outletId
              )
                throw new Error("Invalid or out-of-scope change batch");
              this.db
                .prepare("INSERT INTO changes(cursor,document) VALUES (?,?)")
                .run(change.cursor, JSON.stringify(change));
              previous = BigInt(change.cursor);
            }
            if (BigInt(cursor) < previous)
              throw new Error("Cursor cannot move backwards");
            this.put("cursor", cursor);
          },
          replaceSnapshot: async (snapshot: SyncSnapshot, reset = false) => {
            const p = snapshot.context.principal;
            if (
              p.tenantId !== this.scope.tenantId ||
              p.outletId !== this.scope.outletId ||
              p.actorId !== this.scope.actorId ||
              p.deviceId !== this.scope.deviceId
            )
              throw new Error("Snapshot belongs to another session scope");
            if (!/^\d+$/.test(snapshot.cursor))
              throw new Error("Invalid cursor");
            if (
              !reset &&
              BigInt(this.get("cursor") ?? "0") > BigInt(snapshot.cursor)
            )
              throw new Error("Stale snapshot");
            this.put("snapshot", JSON.stringify(snapshot));
            this.put("cursor", snapshot.cursor);
            this.db.exec("DELETE FROM changes");
          },
        });
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    });
  }
  state(): Promise<QueueState> {
    return this.schedule(() => ({
      snapshot: JSON.parse(this.get("snapshot") ?? "null"),
      operations: this.db
        .prepare("SELECT document FROM operations ORDER BY sequence")
        .all()
        .map((row) => JSON.parse(String(row.document))),
      receipts: this.db
        .prepare("SELECT document FROM receipts ORDER BY id")
        .all()
        .map((row) => JSON.parse(String(row.document))),
    }));
  }
  pending(limit: number): Promise<PendingOperation[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      return Promise.reject(
        new Error("Pending limit must be between 1 and 1000"),
      );
    return this.schedule(() =>
      this.db
        .prepare("SELECT document FROM operations ORDER BY sequence LIMIT ?")
        .all(limit)
        .map((row) => JSON.parse(String(row.document))),
    );
  }
  cursor(): Promise<string | null> {
    return this.schedule(() => this.get("cursor"));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    void this.tail.then(() => this.db.close());
  }
}
