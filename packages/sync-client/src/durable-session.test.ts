import { expect, it } from "vitest";
import type {
  DurableStore,
  DurableTransaction,
  QueueState,
} from "@kdsfac/client-data";
import type {
  SessionContext,
  SyncSnapshot,
  SyncReceipt,
  PendingOperation,
} from "@kdsfac/contracts";
import { ApiClient, ApiError } from "./api-client.js";
import { DurableSession, projectQueue } from "./durable-session.js";
const id = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context: SessionContext = {
  principal: {
    tenantId: id(1),
    outletId: id(2),
    actorId: id(3),
    deviceId: id(4),
    stationIds: [id(5)],
    permissions: [
      "orders.read",
      "orders.write",
      "kitchen.read",
      "kitchen.bump",
    ],
  },
  outlet: { id: id(2), name: "Test outlet" },
  authority: { nodeId: "cloud", epoch: 7, mode: "cloud_primary" },
  server: { nodeId: "cloud", role: "cloud", canWrite: true },
};
function snapshot(): SyncSnapshot {
  return {
    protocolVersion: 1,
    cursor: "0",
    context: structuredClone(context),
    recentOrders: [],
    orders: [],
    menu: [
      {
        id: id(6),
        stationId: id(5),
        name: "Burger",
        priceMinor: 500,
        currency: "USD",
        version: 1,
        active: true,
      },
    ],
    tickets: [
      {
        id: id(7),
        itemId: id(8),
        orderId: id(9),
        stationId: id(5),
        name: "Burger",
        quantity: 1,
        notes: "",
        status: "queued",
        version: 1,
        startedAt: null,
        bumpedAt: null,
        recalledAt: null,
      },
    ],
  };
}
class Store implements DurableStore {
  data: QueueState = { snapshot: snapshot(), operations: [], receipts: [] };
  sequence = 0;
  highWater = "0";
  lockName = "durable-test";
  close() {}
  async state() {
    return structuredClone(this.data);
  }
  async cursor() {
    return this.highWater;
  }
  async pending(limit: number) {
    return structuredClone(this.data.operations.slice(0, limit));
  }
  async transaction<T>(
    work: (tx: DurableTransaction) => Promise<T>,
  ): Promise<T> {
    const previous = structuredClone(this.data),
      sequence = this.sequence,
      cursor = this.highWater;
    try {
      return await work({
        nextSequence: async () => ++this.sequence,
        putOperation: async (operation) => {
          this.data.operations.push(structuredClone(operation));
        },
        acknowledge: async (key) => {
          this.data.operations = this.data.operations.filter(
            (op) => op.operationId !== key,
          );
          this.data.receipts = this.data.receipts.filter(
            (receipt) => receipt.operationId !== key,
          );
        },
        saveReceipt: async (receipt) => {
          this.data.receipts = this.data.receipts.filter(
            (old) => old.operationId !== receipt.operationId,
          );
          this.data.receipts.push(structuredClone(receipt));
        },
        clearReceipt: async (key) => {
          this.data.receipts = this.data.receipts.filter(
            (receipt) => receipt.operationId !== key,
          );
        },
        applyChanges: async (_changes, cursor) => {
          this.highWater = cursor;
        },
        replaceSnapshot: async (snapshot) => {
          this.data.snapshot = structuredClone(snapshot);
          this.highWater = snapshot.cursor;
        },
      });
    } catch (error) {
      this.data = previous;
      this.sequence = sequence;
      this.highWater = cursor;
      throw error;
    }
  }
}
const applied = (operation: PendingOperation): SyncReceipt => ({
  protocolVersion: 1,
  operationId: operation.operationId,
  status: "already_applied",
  result: { id: id(8), version: 2, status: "bumped" },
});
const offline = () => {
  throw new TypeError("Network unavailable");
};
function transport() {
  return {
    push: async (operation: PendingOperation) => applied(operation),
    pull: async (_cursor: string | null) => ({
      changes: [],
      cursor: "0",
      hasMore: false,
    }),
    snapshot: async () => {
      const view = snapshot();
      view.tickets[0]!.status = "bumped";
      view.tickets[0]!.version = 2;
      return view;
    },
  };
}

it("retains an uncertain command across session restart, then replays its original identity and epoch", async () => {
  const store = new Store(),
    sent: PendingOperation[] = [];
  const first = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async (op) => {
      sent.push(op);
      return offline();
    },
  });
  const result = await first.command(
    `/kitchen/items/${id(8)}/bump`,
    { expectedVersion: 1 },
    id(10),
  );
  expect(result.provisional).toBe(true);
  await expect(
    first.command(
      `/kitchen/items/${id(8)}/bump`,
      { expectedVersion: 99 },
      id(10),
    ),
  ).rejects.toThrow("cannot be replaced");
  expect(store.data.operations[0]!.expectedVersion).toBe(1);

  expect((await first.view()).tickets[0]!.status).toBe("bumped");
  first.close();
  const restarted = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async (op) => {
      sent.push(op);
      return applied(op);
    },
  });
  const view = await restarted.refresh();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[1]!.authorityEpoch).toBe(7);
  expect(view.queue).toEqual([]);
  expect(view.tickets[0]!.version).toBe(2);
});

it("keeps an accepted operation until the canonical snapshot can commit with its acknowledgment", async () => {
  const store = new Store();
  let pushes = 0,
    broken = true;
  const sync = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async (op) => {
      pushes++;
      return applied(op);
    },
    snapshot: async () => (broken ? offline() : transport().snapshot()),
  });
  expect(
    (
      await sync.command(
        `/kitchen/items/${id(8)}/bump`,
        { expectedVersion: 1 },
        id(10),
      )
    ).provisional,
  ).toBe(true);
  expect(store.data.operations).toHaveLength(1);
  expect(store.data.receipts[0]!.status).toBe("already_applied");
  broken = false;
  expect((await sync.refresh()).queue).toEqual([]);
  expect(pushes).toBe(1);
  expect(store.data.snapshot!.tickets[0]!.version).toBe(2);
});

it("persists conflicts, pauses dependent commands across restart, and requires explicit resolution", async () => {
  const store = new Store();
  let pushes = 0;
  const conflict = {
    ...transport(),
    push: async (op: PendingOperation): Promise<SyncReceipt> => {
      pushes++;
      return {
        protocolVersion: 1,
        operationId: op.operationId,
        status: "needs_resolution",
        error: { code: "VERSION_CONFLICT", message: "Changed elsewhere" },
      };
    },
  };
  const first = new DurableSession(store, new ApiClient(), context, conflict);
  await expect(
    first.command(
      `/kitchen/items/${id(8)}/bump`,
      { expectedVersion: 1 },
      id(10),
    ),
  ).rejects.toThrow("Changed elsewhere");
  first.close();
  const restarted = new DurableSession(
    store,
    new ApiClient(),
    context,
    conflict,
  );
  expect((await restarted.refresh()).queue[0]!.receipt!.error!.code).toBe(
    "VERSION_CONFLICT",
  );
  expect(pushes).toBe(1);
  await restarted.retry(id(10));
  expect(pushes).toBe(2);
  await restarted.remove(id(10));
  expect((await restarted.view()).queue).toEqual([]);
});

it("recovers a cursor ahead of the server while preserving authority conflicts without rebasing", async () => {
  const store = new Store();
  store.highWater = "999";
  const sync = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async (op) => ({
      protocolVersion: 1,
      operationId: op.operationId,
      status: "needs_resolution",
      error: { code: "OUTLET_AUTHORITY_CHANGED", message: "Writer changed" },
    }),
    pull: async () => {
      throw new ApiError("SYNC_SNAPSHOT_REQUIRED", "Restore detected", 409);
    },
  });
  await expect(
    sync.command(
      `/kitchen/items/${id(8)}/bump`,
      { expectedVersion: 1 },
      id(10),
    ),
  ).rejects.toThrow("Writer changed");
  expect(store.highWater).toBe("0");
  expect(store.data.operations[0]!.authorityEpoch).toBe(7);
  expect(store.data.receipts[0]!.status).toBe("needs_resolution");
});

it("retains unknown outcomes, denies removing them, and stops an old session from saving a late response", async () => {
  const store = new Store();
  let finish!: (receipt: SyncReceipt) => void, reached!: () => void;
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const sync = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async () => {
      reached();
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  const command = sync.command(
    `/kitchen/items/${id(8)}/bump`,
    { expectedVersion: 1 },
    id(10),
  );
  await started;
  await expect(sync.remove(id(10))).rejects.toThrow("uncertain operation");
  sync.close();
  finish(applied(store.data.operations[0]!));
  await expect(command).rejects.toThrow("Session changed");
  expect(store.data.operations).toHaveLength(1);
  expect(store.data.receipts).toEqual([]);
});

it("never restores cached permissions or station visibility from a stored snapshot", async () => {
  const store = new Store();
  const restricted = structuredClone(context);
  restricted.principal.permissions = ["kitchen.read"];
  restricted.principal.stationIds = [id(99)];
  const view = projectQueue(store.data, restricted, false);
  expect(view.menu).toEqual([]);
  expect(view.orders).toEqual([]);
  expect(view.tickets).toEqual([]);
  expect(view.context.principal.permissions).toEqual(["kitchen.read"]);
});

it("projects an offline draft and dependent submission without claiming server pricing or creating kitchen tickets", async () => {
  const store = new Store();
  const sync = new DurableSession(store, new ApiClient(), context, {
    ...transport(),
    push: async () => offline(),
  });
  const created = await sync.command(
    "/orders",
    {
      id: id(11),
      type: "takeaway",
      paymentPolicy: "pay_later",
      items: [
        { id: id(12), menuItemId: id(6), quantity: 2, notes: "No onions" },
      ],
    },
    id(13),
  );
  expect(created.provisional).toBe(true);
  expect(created.result).toMatchObject({
    totalMinor: 1000,
    status: "draft",
    version: 1,
  });
  const submitted = await sync.command(
    `/orders/${id(11)}/submit`,
    { expectedVersion: 1 },
    id(14),
  );
  expect(submitted.result).toMatchObject({ status: "submitted", version: 2 });
  expect(store.data.operations.map((op) => op.clientSequence)).toEqual([1, 2]);
  expect((await sync.view()).tickets).toHaveLength(1);
});
