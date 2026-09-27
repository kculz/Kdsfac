import type { PendingOperation, Change } from "@kdsfac/contracts";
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
