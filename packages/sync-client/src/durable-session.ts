import {
  IndexedDbStore,
  type DurableStore,
  type QueueState,
} from "@kdsfac/client-data";
import {
  pendingOperationSchema,
  orderViewSchema,
  createOrderSchema,
  amendOrderSchema,
  type PendingOperation,
  type SessionContext,
  type SyncReceipt,
  type OrderView,
} from "@kdsfac/contracts";
import { ApiClient, ApiError, type Workspace } from "./api-client.js";
import { ApiSyncTransport } from "./sync-transport.js";

export interface DurableView extends Workspace {
  orders: OrderView[];
  queue: { operation: PendingOperation; receipt?: SyncReceipt }[];
  online: boolean;
  error: string;
  cursor: string;
}

/** Derive provisional views from an atomic read of snapshot + journal. Never authorize from disk. */
export function projectQueue(
  state: QueueState,
  context: SessionContext,
  online = true,
  error = "",
): DurableView {
  const snapshot = state.snapshot;
  const orders = new Map(
    (snapshot?.orders ?? []).map((order) => [order.id, JSON.parse(JSON.stringify(order)) as OrderView]),
  );
  const tickets: DurableView["tickets"] = JSON.parse(JSON.stringify(snapshot?.tickets ?? []));
  const menu = snapshot?.menu ?? [];
  const queue = state.operations.map((operation) => ({
    operation,
    receipt: state.receipts.find(
      (receipt) => receipt.operationId === operation.operationId,
    ),
  }));
  for (const { operation: op, receipt } of queue) {
    if (receipt && ["rejected", "needs_resolution"].includes(receipt.status))
      break;
    if (op.type.startsWith("order.")) {
      const accepted = receipt && orderViewSchema.safeParse(receipt.result);
      if (accepted && accepted.success) {
        orders.set(op.aggregateId, accepted.data);
        continue;
      }
      let order = orders.get(op.aggregateId);
      if (op.type === "order.create") {
        const input = createOrderSchema.parse(op.payload);
        order = {
          id: input.id,
          orderNumber: input.id,
          status: "draft",
          version: 1,
          type: input.type,
          paymentPolicy: input.paymentPolicy,
          paymentStatus: "unpaid",
          totalMinor: 0,
          currency: "USD",
          items: [],
        };
        orders.set(order.id, order);
      }
      if (!order) continue;
      if (op.type === "order.create" || op.type === "order.amend") {
        const lines =
          op.type === "order.create"
            ? createOrderSchema.parse(op.payload).items
            : amendOrderSchema.parse({
                ...op.payload,
                expectedVersion: op.expectedVersion,
              }).items;
        const items = lines.map((line) => {
          const item = menu.find((item) => item.id === line.menuItemId);
          if (!item) return null;
          return {
            ...line,
            name: item.name,
            priceMinor: item.priceMinor,
            stationId: item.stationId,
          };
        });
        if (items.every((item) => item !== null)) {
          order.items = items;
          order.totalMinor = items.reduce(
            (sum, item) => sum + item.priceMinor * item.quantity,
            0,
          );
          order.currency =
            menu.find((item) => item.id === lines[0]?.menuItemId)?.currency ??
            order.currency;
        }
      }
      order.version = op.expectedVersion + 1;
      if (op.type === "order.submit") order.status = "submitted";
      if (op.type === "order.cancel") {
        order.status = "cancelled";
        for (let i = tickets.length - 1; i >= 0; i--)
          if (tickets[i]!.orderId === order.id) tickets.splice(i, 1);
      }
    } else {
      const ticket = tickets.find((ticket) => ticket.itemId === op.aggregateId);
      if (!ticket) continue;
      ticket.version = op.expectedVersion + 1;
      ticket.status =
        op.type === "kitchen.item.start"
          ? "preparing"
          : op.type === "kitchen.item.bump"
            ? "bumped"
            : "recalled";
    }
  }
  const p = context.principal;
  return {
    context,
    deviceRequired: false,
    online,
    error,
    cursor: snapshot?.cursor ?? "0",
    queue,
    menu: p.permissions.includes("orders.read") ? menu : [],
    orders: p.permissions.includes("orders.read") ? [...orders.values()] : [],
    tickets: p.permissions.includes("kitchen.read")
      ? tickets.filter(
          (ticket) => !p.deviceId || p.stationIds?.includes(ticket.stationId),
        )
      : [],
  };
}

export class DurableSession {
  private closed = false;
  private results = new Map<string, SyncReceipt>();
  private flight?: Promise<DurableView>;
  private online = true;
  private resetNext = false;
  private error = "";
  private transport: Pick<ApiSyncTransport, "push" | "pull" | "snapshot">;
  constructor(
    private readonly store: DurableStore,
    client: ApiClient,
    private context: SessionContext,
    transport?: Pick<ApiSyncTransport, "push" | "pull" | "snapshot">,
  ) {
    this.transport = transport ?? new ApiSyncTransport(client);
  }

  static async open(client: ApiClient, context: SessionContext) {
    const p = context.principal;
    if (!p.deviceId)
      throw new Error("Enroll this display before enabling durable commands");
    const store = await IndexedDbStore.open({ ...p, deviceId: p.deviceId });
    return new DurableSession(store, client, context);
  }
  close() {
    this.closed = true;
    this.results.clear();
    this.store.close();
  }
  private assertActive() {
    if (this.closed)
      throw new ApiError("SESSION_CHANGED", "Session changed", 401);
  }
  async view() {
    this.assertActive();
    return projectQueue(
      await this.store.state(),
      this.context,
      this.online,
      this.error,
    );
  }
  async command(path: string, body: unknown, key: string) {
    this.assertActive();
    if (!this.context.server.canWrite)
      throw new ApiError(
        "OUTLET_AUTHORITY_CHANGED",
        "Connect to the current writer",
        409,
      );
    const state = await this.store.state();
    if (!state.snapshot)
      throw new Error("Load a server snapshot before queuing commands");
    const input = body as Record<string, unknown>;
    let type: string, id: string;
    if (path === "/orders") {
      type = "order.create";
      id = String(input.id);
    } else {
      const match = path.match(
        /^\/(orders|kitchen\/items)\/([0-9a-f-]+)\/(submit|amend|cancel|start|bump|recall)$/i,
      );
      if (!match)
        throw new Error("This command is not supported by the durable queue");
      type =
        match[1] === "orders"
          ? `order.${match[3]}`
          : `kitchen.item.${match[3]}`;
      id = match[2]!;
    }
    const { expectedVersion, ...fields } = input;
    const p = this.context.principal;
    const original = state.operations.find(
      (operation) => operation.operationId === key,
    );
    if (
      original &&
      (original.type !== type ||
        original.aggregateId !== id ||
        original.expectedVersion !==
          (type === "order.create" ? 0 : expectedVersion) ||
        JSON.stringify(original.payload) !==
          JSON.stringify(type === "order.create" ? input : fields))
    )
      throw new ApiError(
        "IDEMPOTENCY_KEY_REUSED",
        "A queued command cannot be replaced",
        409,
      );
    if (!original)
      await this.store.transaction(async (tx) => {
        const clientSequence = await tx.nextSequence();
        await tx.putOperation(
          pendingOperationSchema.parse({
            operationId: key,
            outletId: p.outletId,
            deviceId: p.deviceId,
            authorityEpoch: this.context.authority.epoch,
            createdAt: new Date().toISOString(),
            clientSequence,
            aggregateId: id,
            type,
            expectedVersion: type === "order.create" ? 0 : expectedVersion,
            payload: type === "order.create" ? input : fields,
          }),
        );
      });
    await this.refresh();
    const view = await this.view();
    const pending = view.queue.find(
      (entry) => entry.operation.operationId === key,
    );
    if (
      pending?.receipt &&
      ["rejected", "needs_resolution"].includes(pending.receipt.status)
    )
      throw new ApiError(
        pending.receipt.error?.code ?? "COMMAND_REJECTED",
        pending.receipt.error?.message ??
          "Review this command in synchronization",
        409,
      );
    const accepted = this.results.get(key);
    const result =
      accepted?.result ??
      (type.startsWith("order.")
        ? view.orders.find((order) => order.id === id)
        : view.tickets.find((ticket) => ticket.itemId === id));
    if (!result)
      throw new Error("Command saved; review its state in synchronization");
    return { result, provisional: !!pending };
  }
  refresh(): Promise<DurableView> {
    if (this.flight) return this.flight;
    const work = () => this.synchronize();
    const locks =
      typeof navigator === "undefined" ? undefined : navigator.locks;
    const promise = (async () =>
      locks ? await locks.request(this.store.lockName, work) : await work())();
    this.flight = promise;
    void promise
      .finally(() => {
        if (this.flight === promise) this.flight = undefined;
      })
      .catch(() => {});
    return promise;
  }
  private async synchronize(): Promise<DurableView> {
    this.assertActive();
    let resetCursor = this.resetNext;
    this.resetNext = false;
    try {
      const state = await this.store.state();
      for (const operation of state.operations) {
        this.assertActive();
        const saved = state.receipts.find(
          (receipt) => receipt.operationId === operation.operationId,
        );
        if (saved && ["rejected", "needs_resolution"].includes(saved.status))
          break;
        if (saved) {
          this.results.set(operation.operationId, saved);
          continue;
        } // Applied; awaiting canonical view.
        let receipt: SyncReceipt;
        try {
          receipt = await this.transport.push(operation);
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            ![400, 403, 409].includes(error.status) ||
            error.code === "DEVICE_REVOKED"
          )
            throw error;
          receipt = {
            protocolVersion: 1,
            operationId: operation.operationId,
            status: error.status === 409 ? "needs_resolution" : "rejected",
            error: { code: error.code, message: error.message },
          };
        }
        this.assertActive();
        await this.store.transaction((tx) => tx.saveReceipt(receipt));
        if (["applied", "already_applied"].includes(receipt.status)) {
          this.results.set(operation.operationId, receipt);
          if (this.results.size > 200)
            this.results.delete(this.results.keys().next().value!);
        }
        if (!["applied", "already_applied"].includes(receipt.status)) break;
      }
      if (
        !resetCursor &&
        state.snapshot &&
        this.context.principal.permissions.includes("orders.read")
      ) {
        try {
          const batch = await this.transport.pull(await this.store.cursor());
          this.assertActive();
          await this.store.transaction((tx) =>
            tx.applyChanges(batch.changes, batch.cursor),
          );
        } catch (error) {
          if (
            error instanceof ApiError &&
            ["SYNC_SNAPSHOT_REQUIRED", "INVALID_CURSOR"].includes(error.code)
          )
            resetCursor = true;
          else throw error;
        }
      }
      const snapshot = await this.transport.snapshot();
      this.assertActive();
      const latest = await this.store.state();
      // Kitchen clients recover through the authenticated scoped snapshot.
      const cursor = await this.store.cursor();
      if (
        !this.context.principal.permissions.includes("orders.read") &&
        cursor &&
        BigInt(cursor) > BigInt(snapshot.cursor)
      )
        resetCursor = true;
      await this.store.transaction(async (tx) => {
        await tx.replaceSnapshot(snapshot, resetCursor);
        for (const operation of latest.operations) {
          const receipt = latest.receipts.find(
            (receipt) => receipt.operationId === operation.operationId,
          );
          if (
            receipt &&
            ["applied", "already_applied"].includes(receipt.status)
          )
            await tx.acknowledge(operation.operationId);
        }
      });
      this.context = snapshot.context;
      this.online = true;
      this.error = "";
    } catch (error) {
      this.assertActive();
      if (error instanceof ApiError && [401, 403].includes(error.status))
        throw error;
      this.online = false;
      this.error =
        error instanceof Error ? error.message : "Connection unavailable";
      if (!(await this.store.state()).snapshot) throw error;
    }
    return this.view();
  }
  async retry(operationId: string) {
    this.assertActive();
    await this.store.transaction((tx) => tx.clearReceipt(operationId));
    return this.refresh();
  }
  async remove(operationId: string) {
    this.assertActive();
    const state = await this.store.state();
    const receipt = state.receipts.find(
      (receipt) => receipt.operationId === operationId,
    );
    if (!receipt || !["rejected", "needs_resolution"].includes(receipt.status))
      throw new Error(
        "An uncertain operation must be reconciled before removal",
      );
    await this.store.transaction((tx) => tx.acknowledge(operationId));
    return this.refresh();
  }
  async recover() {
    this.assertActive();
    // Serialize recovery with normal sync, including across tabs. Preserve the
    // journal and receipts; only the authoritative view/cursor is replaced.
    if (this.flight) await this.flight;
    this.assertActive();
    this.resetNext = true;
    return this.refresh();
  }
}
