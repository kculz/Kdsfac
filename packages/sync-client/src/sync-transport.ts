import {
  syncPushSchema,
  syncReceiptSchema,
  syncSnapshotSchema,
  syncPullSchema,
  type PendingOperation,
} from "@kdsfac/contracts";
import type { ApiClient } from "./api-client.js";

/** Uses the live authenticated session; queued metadata never grants permissions. */
export class ApiSyncTransport {
  constructor(private readonly client: ApiClient) {}

  async push(operation: PendingOperation) {
    const input = syncPushSchema.parse({ protocolVersion: 1, operation });
    const receipt = syncReceiptSchema.parse(
      await this.client.request(
        "/sync/push",
        input,
        undefined,
        undefined,
        5000,
      ),
    );
    if (receipt.operationId !== operation.operationId)
      throw new Error("Sync receipt belongs to another operation");
    return receipt;
  }

  async pull(cursor: string | null) {
    return syncPullSchema.parse(
      await this.client.request(
        `/sync/pull?cursor=${encodeURIComponent(cursor ?? "0")}`,
      ),
    );
  }

  async snapshot() {
    return syncSnapshotSchema.parse(
      await this.client.request(
        "/sync/snapshot",
        undefined,
        undefined,
        undefined,
        5000,
      ),
    );
  }
}
