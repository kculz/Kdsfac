import type { Database } from "@kdsfac/database";
import type { CreateOrder, KitchenAction } from "@kdsfac/contracts";
import { assertVersion, totalMinor, DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";
import type { CatalogService } from "../catalog/index.js";
import type { KitchenService } from "../kitchen/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
export class OrderingService {
  constructor(
    private db: Database,
    private catalog: CatalogService,
    private kitchen: KitchenService,
    private commands: CommandService,
  ) {}
  async get(p: Principal, id: string, ctx?: CommandContext) {
    const [order] = await this.db.rows(
      'SELECT id,order_number AS "orderNumber",status,version,total_minor::float8 AS "totalMinor",currency,payment_status AS "paymentStatus" FROM orders WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet',
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx?.tx,
    );
    if (!order) throw new DomainError("NOT_FOUND", "Order unavailable", 404);
    return order;
  }
  async list(p: Principal) {
    return this.db.rows(
      'SELECT id,status,version,total_minor::float8 AS "totalMinor",currency FROM orders WHERE tenant_id=:tenant AND outlet_id=:outlet ORDER BY created_at DESC LIMIT 100',
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
  async create(ctx: CommandContext, input: CreateOrder) {
    const p = ctx.principal;
    const lines = [];
    for (const line of input.items) {
      const item = await this.catalog.priced(p, line.menuItemId, ctx.tx);
      lines.push({
        ...line,
        name: item.name as string,
        price: Number(item.price_minor),
        currency: item.currency as string,
        stationId: item.station_id as string,
      });
    }
    const currency = lines[0]!.currency;
    if (lines.some((l) => l.currency !== currency))
      throw new DomainError(
        "CURRENCY_MISMATCH",
        "Order items must use one currency",
        422,
      );
    const total = totalMinor(lines);
    await this.db.exec(
      `INSERT INTO orders(id,tenant_id,outlet_id,order_number,order_type,status,payment_policy,total_minor,currency) VALUES (:id,:tenant,:outlet,:number,:type,'draft',:policy,:total,:currency)`,
      {
        id: input.id,
        tenant: p.tenantId,
        outlet: p.outletId,
        number: input.id,
        type: input.type,
        policy: input.paymentPolicy,
        total,
        currency,
      },
      ctx.tx,
    );
    for (const line of lines)
      await this.db.exec(
        `INSERT INTO order_items(id,tenant_id,outlet_id,order_id,menu_item_id,station_id,name,price_minor,quantity,notes) VALUES (:id,:tenant,:outlet,:orderId,:menuItemId,:stationId,:name,:price,:quantity,:notes)`,
        { ...line, tenant: p.tenantId, outlet: p.outletId, orderId: input.id },
        ctx.tx,
      );
    await this.commands.event(ctx, "order.created", input.id, 1, {
      totalMinor: total,
      currency,
      status: "draft",
    });
    return this.get(p, input.id, ctx);
  }
  async submit(ctx: CommandContext, id: string, expectedVersion: number) {
    const p = ctx.principal,
      order = await this.get(p, id, ctx);
    assertVersion(Number(order.version), expectedVersion);
    if (order.status !== "draft")
      throw new DomainError(
        "INVALID_TRANSITION",
        "Only draft orders can be submitted",
      );
    const lines = await this.db.rows<{ id: string; stationId: string }>(
      'SELECT id,station_id AS "stationId" FROM order_items WHERE tenant_id=:tenant AND outlet_id=:outlet AND order_id=:id',
      { tenant: p.tenantId, outlet: p.outletId, id },
      ctx.tx,
    );
    await this.kitchen.route(ctx, id, lines);
    await this.db.exec(
      "UPDATE orders SET status='submitted',version=version+1,updated_at=now() WHERE id=:id",
      { id },
      ctx.tx,
    );
    await this.commands.event(ctx, "order.submitted", id, expectedVersion + 1, {
      status: "submitted",
    });
    return this.get(p, id, ctx);
  }
  async kitchenAction(
    ctx: CommandContext,
    id: string,
    expectedVersion: number,
    action: KitchenAction,
  ) {
    const result = await this.kitchen.transition(
      ctx,
      id,
      expectedVersion,
      action,
    );
    const previousOrder = await this.get(ctx.principal, result.orderId, ctx);
    if (!["submitted", "preparing", "ready"].includes(previousOrder.status))
      throw new DomainError(
        "INVALID_TRANSITION",
        "This order no longer accepts kitchen actions",
      );
    const ready = await this.kitchen.allBumped(
      ctx.principal,
      result.orderId,
      ctx.tx,
    );
    await this.db.exec(
      "UPDATE orders SET status=:status,version=version+1,updated_at=now() WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
      {
        status: ready ? "ready" : "preparing",
        id: result.orderId,
        tenant: ctx.principal.tenantId,
        outlet: ctx.principal.outletId,
      },
      ctx.tx,
    );
    const order = await this.get(ctx.principal, result.orderId, ctx);
    await this.commands.event(
      ctx,
      "order.kitchen_progressed",
      result.orderId,
      Number(order.version),
      { status: order.status, action, itemId: id },
    );
    return result;
  }
}
