import type { PendingOperation, Change } from "@kdsfac/contracts";
export { IndexedDbStore } from "./indexeddb.js";
export interface LocalTransaction {
  putOperation(operation: PendingOperation): Promise<void>;
  applyChanges(changes: Change[], cursor: string): Promise<void>;
  acknowledge(operationId: string): Promise<void>;
}
export interface LocalStore {
  transaction<T>(work: (tx: LocalTransaction) => Promise<T>): Promise<T>;
  pending(limit: number): Promise<PendingOperation[]>;
  cursor(): Promise<string | null>;
}

export interface QueueState {
  snapshot: import("@kdsfac/contracts").SyncSnapshot | null;
  operations: PendingOperation[];
  receipts: import("@kdsfac/contracts").SyncReceipt[];
}
export interface DurableTransaction extends LocalTransaction {
  nextSequence(): Promise<number>;
  saveReceipt(receipt: import("@kdsfac/contracts").SyncReceipt): Promise<void>;
  clearReceipt(operationId: string): Promise<void>;
  replaceSnapshot(
    snapshot: import("@kdsfac/contracts").SyncSnapshot,
    resetCursor?: boolean,
  ): Promise<void>;
}
export interface DurableStore extends LocalStore {
  transaction<T>(work: (tx: DurableTransaction) => Promise<T>): Promise<T>;
  state(): Promise<QueueState>;
  close(): void;
  readonly lockName: string;
}
