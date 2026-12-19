import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import { assertVersion, kitchenTransition, DomainError } from "@kdsfac/domain";
import type { KitchenAction } from "@kdsfac/contracts";
import type { Principal } from "../identity/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
import type { PrintingService } from "../printing/index.js";
export interface RoutedLine {
  id: string;
  stationId: string;
}
export class KitchenService {
  constructor(
    private db: Database,
    private commands: CommandService,
    private printing: PrintingService,
  ) {}
  async route(ctx: CommandContext, orderId: string, lines: RoutedLine[]) {
    const p = ctx.principal;
    for (const stationId of new Set(lines.map((l) => l.stationId))) {
      const ticketId = randomUUID();
      await this.db.exec(
        "INSERT INTO kitchen_tickets(id,tenant_id,outlet_id,order_id,station_id) VALUES (:ticketId,:tenant,:outlet,:orderId,:stationId)",
        {
          ticketId,
          tenant: p.tenantId,
          outlet: p.outletId,
          orderId,
          stationId,
        },
        ctx.tx,
      );
      for (const line of lines.filter((l) => l.stationId === stationId))
        await this.db.exec(
          "INSERT INTO kitchen_ticket_items(id,tenant_id,outlet_id,order_id,ticket_id,order_item_id) VALUES (:id,:tenant,:outlet,:orderId,:ticketId,:lineId)",
          {
            id: randomUUID(),
            tenant: p.tenantId,
            outlet: p.outletId,
            orderId,
            ticketId,
            lineId: line.id,
          },
          ctx.tx,
        );
      await this.commands.event(ctx, "ticket.created", ticketId, 1, {
        orderId,
        stationId,
      });
      await this.printing.enqueueAutomatic(ctx, ticketId);
    }
  }
  async tickets(p: Principal, tx?: Tx) {
    if (!p.deviceId && !p.permissions.includes("orders.read"))
      throw new DomainError(
        "DEVICE_REQUIRED",
        "Enroll this kitchen display before viewing tickets",
        403,
      );
    const tickets = await this.db.rows(
      `SELECT k.id,k.order_id AS "orderId",k.station_id AS "stationId",ki.id AS "itemId",ki.status,ki.version,ki.started_at AS "startedAt",ki.bumped_at AS "bumpedAt",ki.recalled_at AS "recalledAt",i.name,i.quantity,i.notes FROM kitchen_tickets k JOIN kitchen_ticket_items ki ON ki.ticket_id=k.id JOIN order_items i ON i.id=ki.order_item_id WHERE k.tenant_id=:tenant AND k.outlet_id=:outlet AND k.cancelled_at IS NULL ${p.deviceId ? "AND k.station_id IN (:stations)" : ""} ORDER BY k.created_at,k.id`,
      {
        tenant: p.tenantId,
        outlet: p.outletId,
        stations: p.stationIds?.length
          ? p.stationIds
          : ["00000000-0000-4000-8000-000000000000"],
      },
      tx,
    );
    return tickets.map((ticket) => ({
      ...ticket,
      startedAt:
        ticket.startedAt instanceof Date
          ? ticket.startedAt.toISOString()
          : ticket.startedAt,
      bumpedAt:
        ticket.bumpedAt instanceof Date
          ? ticket.bumpedAt.toISOString()
          : ticket.bumpedAt,
      recalledAt:
        ticket.recalledAt instanceof Date
          ? ticket.recalledAt.toISOString()
          : ticket.recalledAt,
    }));
  }
  async transition(
    ctx: CommandContext,
    id: string,
    expectedVersion: number,
    action: KitchenAction,
  ) {
    const p = ctx.principal;
    if (!p.deviceId && !p.permissions.includes("orders.read"))
      throw new DomainError(
        "DEVICE_REQUIRED",
        "Enroll this kitchen display before changing tickets",
        403,
      );
    const [item] = await this.db.rows(
      `SELECT ki.*,k.station_id FROM kitchen_ticket_items ki JOIN kitchen_tickets k ON k.id=ki.ticket_id WHERE ki.id=:id AND ki.tenant_id=:tenant AND ki.outlet_id=:outlet FOR UPDATE OF ki`,
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!item)
      throw new DomainError("NOT_FOUND", "Kitchen item unavailable", 404);
    if (p.deviceId && !p.stationIds?.includes(item.station_id))
      throw new DomainError(
        "NOT_AUTHORIZED",
        "Station assignment required",
        403,
      );
    assertVersion(Number(item.version), expectedVersion);
    const status = kitchenTransition(item.status, action);
    const timing = {
      start: "started_at=COALESCE(started_at,now())",
      bump: "bumped_at=now()",
      recall: "recalled_at=now(),bumped_at=NULL",
    }[action];
    await this.db.exec(
      `UPDATE kitchen_ticket_items SET status=:status,version=version+1,${timing} WHERE id=:id`,
      { id, status },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      {
        start: "ticket.item_started",
        bump: "ticket.item_bumped",
        recall: "ticket.item_recalled",
      }[action],
      id,
      expectedVersion + 1,
      {
        orderId: item.order_id,
        stationId: item.station_id,
        previousStatus: item.status,
        status,
      },
    );
    return {
      id,
      version: expectedVersion + 1,
      status,
      orderId: item.order_id,
    };
  }
  async cancel(ctx: CommandContext, orderId: string) {
    const p = ctx.principal;
    const [progress] = await this.db.rows(
      "SELECT count(*)::int AS started FROM kitchen_ticket_items WHERE tenant_id=:tenant AND outlet_id=:outlet AND order_id=:id AND status<>'queued'",
      { tenant: p.tenantId, outlet: p.outletId, id: orderId },
      ctx.tx,
    );
    if (progress!.started > 0)
      throw new DomainError(
        "INVALID_TRANSITION",
        "Cancellation after kitchen work begins requires a waste/stock policy",
      );
    const tickets = await this.db.rows(
      "UPDATE kitchen_tickets SET cancelled_at=now(),version=version+1 WHERE tenant_id=:tenant AND outlet_id=:outlet AND order_id=:id AND cancelled_at IS NULL RETURNING id,version",
      { tenant: p.tenantId, outlet: p.outletId, id: orderId },
      ctx.tx,
    );
    for (const ticket of tickets)
      await this.commands.event(
        ctx,
        "ticket.cancelled",
        ticket.id,
        ticket.version,
        { orderId },
      );
  }
  async allBumped(p: Principal, orderId: string, tx: Tx) {
    const [r] = await this.db.rows(
      "SELECT count(*)::int AS pending FROM kitchen_ticket_items WHERE tenant_id=:tenant AND outlet_id=:outlet AND order_id=:orderId AND status<>'bumped'",
      { tenant: p.tenantId, outlet: p.outletId, orderId },
      tx,
    );
    return r!.pending === 0;
  }
}
