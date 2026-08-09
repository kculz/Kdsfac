import type { LocalStore } from "@kdsfac/client-data";
import type { PendingOperation, Change } from "@kdsfac/contracts";
export interface Transport {
  push(op: PendingOperation): Promise<{
    status: "applied" | "already_applied" | "rejected" | "needs_resolution";
  }>;
  pull(cursor: string | null): Promise<{ changes: Change[]; cursor: string }>;
}
export async function reconcile(store: LocalStore, transport: Transport) {
  for (const operation of await store.pending(100)) {
    const receipt = await transport.push(operation);
    if (receipt.status !== "applied" && receipt.status !== "already_applied")
      break;
    await store.transaction((tx) => tx.acknowledge(operation.operationId));
  }
  const batch = await transport.pull(await store.cursor());
  await store.transaction((tx) => tx.applyChanges(batch.changes, batch.cursor));
}

export { ApiClient, ApiError, type Workspace } from "./api-client.js";
export { ApiSyncTransport } from "./sync-transport.js";
export {
  DurableSession,
  projectQueue,
  type DurableView,
} from "./durable-session.js";
