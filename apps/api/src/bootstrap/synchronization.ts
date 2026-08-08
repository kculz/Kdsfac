import {
  createOrderSchema,
  versionSchema,
  amendOrderSchema,
  cancelOrderSchema,
  syncSnapshotSchema,
  type PendingOperation,
  type SyncReceipt,
} from "@kdsfac/contracts";
import { DomainError } from "@kdsfac/domain";
import { permit, type Principal } from "../modules/identity/index.js";
import type { CommandContext } from "../modules/synchronization/index.js";
import type { services } from "./services.js";

type Services = ReturnType<typeof services>;

/** Composition layer: delegates commands and reads to their owning modules. */
export class SynchronizationProtocol {
  constructor(private readonly s: Services) {}

  async push(
    p: Principal,
    op: PendingOperation,
    requestId: string,
  ): Promise<SyncReceipt> {
    const receipt = {
      protocolVersion: 1 as const,
      operationId: op.operationId,
    };
    try {
      if (
        op.outletId !== p.outletId ||
        !p.deviceId ||
        op.deviceId !== p.deviceId
      )
        throw new DomainError(
          "NOT_AUTHORIZED",
          "An enrolled device in this outlet is required",
          403,
        );
      const { name, payload, permission, work } = this.command(op);
      permit(p, permission);
      const outcome = await this.s.commands.runWithReplay(
        p,
        op.operationId,
        op.authorityEpoch,
        name,
        payload,
        requestId,
        work,
      );
      return {
        ...receipt,
        status: outcome.replayed ? "already_applied" : "applied",
        result: outcome.result,
      };
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return {
        ...receipt,
        status: [
          "VERSION_CONFLICT",
          "OUTLET_AUTHORITY_CHANGED",
          "IDEMPOTENCY_KEY_REUSED",
          "INVALID_TRANSITION",
        ].includes(error.code)
          ? "needs_resolution"
          : "rejected",
        error: { code: error.code, message: error.message },
      };
    }
  }

  private command(op: PendingOperation) {
    const id = op.aggregateId;
    const s = this.s;
    if (op.type === "order.create") {
      const input = createOrderSchema.parse(op.payload);
      if (input.id !== id || op.expectedVersion !== 0)
        throw new DomainError(
          "INVALID_OPERATION",
          "Create requires matching aggregate ID and version zero",
          400,
        );
      return {
        name: "order.create",
        payload: input,
        permission: "orders.write",
        work: (ctx: CommandContext) => s.ordering.create(ctx, input),
      };
    }
    // Version lives in the envelope; it must not be shadowed by a payload field.
    if ("expectedVersion" in op.payload || "id" in op.payload)
      throw new DomainError(
        "INVALID_OPERATION",
        "Version and aggregate ID belong in the operation envelope",
        400,
      );
    const body = { ...op.payload, expectedVersion: op.expectedVersion };
    if (op.type === "order.amend") {
      const input = amendOrderSchema.parse(body);
      return {
        name: op.type,
        payload: { id, ...input },
        permission: "orders.amend",
        work: (ctx: CommandContext) => s.ordering.amend(ctx, id, input),
      };
    }
    if (op.type === "order.cancel") {
      const input = cancelOrderSchema.parse(body);
      return {
        name: op.type,
        payload: { id, ...input },
        permission: "orders.cancel",
        work: (ctx: CommandContext) => s.ordering.cancel(ctx, id, input),
      };
    }
    const input = versionSchema.parse(body);
    if (op.type === "order.submit")
      return {
        name: op.type,
        payload: { id, ...input },
        permission: "orders.write",
        work: (ctx: CommandContext) =>
          s.ordering.submit(ctx, id, input.expectedVersion),
      };
    const actions = {
      "kitchen.item.start": "start",
      "kitchen.item.bump": "bump",
      "kitchen.item.recall": "recall",
    } as const;
    const action = actions[op.type as keyof typeof actions];
    if (!action)
      throw new DomainError(
        "INVALID_OPERATION",
        "Unsupported sync command",
        400,
      );
    return {
      name: `kitchen.${action}`,
      payload: { id, ...input },
      permission: `kitchen.${action}`,
      work: (ctx: CommandContext) =>
        s.ordering.kitchenAction(ctx, id, input.expectedVersion, action),
    };
  }

  async snapshot(p: Principal) {
    if (
      !p.permissions.some((permission) =>
        ["orders.read", "kitchen.read"].includes(permission),
      )
    )
      throw new DomainError(
        "NOT_AUTHORIZED",
        "Order or kitchen read permission required",
        403,
      );
    return this.s.commands.snapshot(p, async (current, tx, cursor) => {
      const orders = current.permissions.includes("orders.read");
      const orderViews = orders
        ? await this.s.ordering.recentViews(current, tx)
        : [];
      return syncSnapshotSchema.parse({
        protocolVersion: 1,
        cursor,
        context: await this.s.tenancy.context(current, tx),
        menu: orders ? await this.s.catalog.menu(current, false, tx) : [],
        tickets: current.permissions.includes("kitchen.read")
          ? await this.s.kitchen.tickets(current, tx)
          : [],
        recentOrders: orderViews,
        orders: orderViews,
      });
    });
  }
}
