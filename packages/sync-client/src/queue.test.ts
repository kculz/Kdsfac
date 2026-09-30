import { it, expect } from "vitest";
import type { LocalStore, LocalTransaction } from "@kdsfac/client-data";
import type { PendingOperation } from "@kdsfac/contracts";
import { reconcile, type Transport } from "./index.js";
const operation: PendingOperation = {
  operationId: "same-operation",
  deviceId: "display",
  outletId: "outlet",
  authorityEpoch: 1,
  clientSequence: 1,
  createdAt: "2026-11-06T00:00:00Z",
  type: "kitchen.item.bump",
  aggregateId: "item",
  expectedVersion: 1,
  payload: {},
};
function fixture() {
  const acknowledged: string[] = [];
  let cursor = "7";
  let pending = true;
  const tx: LocalTransaction = {
    putOperation: async () => {},
    applyChanges: async (_changes, next) => {
      cursor = next;
    },
    acknowledge: async (id) => {
      acknowledged.push(id);
      pending = false;
    },
  };
  const store: LocalStore = {
    pending: async () => (pending ? [operation] : []),
    cursor: async () => cursor,
    transaction: async (work) => work(tx),
  };
  return { store, acknowledged };
}
it("keeps the same queued operation after a lost response and retries without replacing its ID", async () => {
  const { store, acknowledged } = fixture();
  const ids: string[] = [];
  const transport: Transport = {
    push: async (op) => {
      ids.push(op.operationId);
      throw new Error("response lost");
    },
    pull: async () => ({ changes: [], cursor: "8" }),
  };
  await expect(reconcile(store, transport)).rejects.toThrow("response lost");
  expect(acknowledged).toEqual([]);
  expect(await store.pending(1)).toEqual([operation]);
  transport.push = async (op) => {
    ids.push(op.operationId);
    return { status: "already_applied" };
  };
  await reconcile(store, transport);
  expect(ids).toEqual(["same-operation", "same-operation"]);
  expect(acknowledged).toEqual(["same-operation"]);
  expect(await store.cursor()).toBe("8");
});
it("retains rejected operations for explicit conflict resolution while pulling canonical changes", async () => {
  const { store, acknowledged } = fixture();
  await reconcile(store, {
    push: async () => ({ status: "needs_resolution" }),
    pull: async () => ({ changes: [], cursor: "9" }),
  });
  expect(acknowledged).toEqual([]);
  expect(await store.pending(1)).toEqual([operation]);
  expect(await store.cursor()).toBe("9");
});
