import type { Database, Tx } from "@kdsfac/database";
import type { Principal } from "../identity/index.js";
import { assertVersion, DomainError } from "@kdsfac/domain";
import type { StationService } from "../routing/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
export interface MenuInput {
  name: string;
  stationId: string;
  priceMinor: number;
  currency: string;
}
export class CatalogService {
  constructor(
    private db: Database,
    private stations: StationService,
    private commands: CommandService,
  ) {}
  async menu(p: Principal, all = false, tx?: Tx) {
    return this.db.rows(
      'SELECT id,name,price_minor::float8 AS "priceMinor",currency,station_id AS "stationId",version,active FROM menu_items WHERE tenant_id=:tenant AND outlet_id=:outlet AND (active=true OR :all = true) ORDER BY name',
      { tenant: p.tenantId, outlet: p.outletId, all },
      tx,
    );
  }
  async create(ctx: CommandContext, input: MenuInput & { id: string }) {
    const p = ctx.principal;
    await this.stations.assertOwned(p, [input.stationId], ctx.tx);
    await this.db.exec(
      "INSERT INTO menu_items(id,tenant_id,outlet_id,station_id,name,price_minor,currency) VALUES (:id,:tenant,:outlet,:stationId,:name,:priceMinor,:currency)",
      { ...input, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    await this.commands.event(ctx, "menu.created", input.id, 1, { ...input });
    return { ...input, active: true, version: 1 };
  }
  async update(
    ctx: CommandContext,
    id: string,
    input: MenuInput & { expectedVersion: number; active: boolean },
  ) {
    const p = ctx.principal;
    const [row] = await this.db.rows(
      "SELECT version FROM menu_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!row) throw new DomainError("NOT_FOUND", "Menu item unavailable", 404);
    assertVersion(row.version, input.expectedVersion);
    await this.stations.assertOwned(p, [input.stationId], ctx.tx);
    await this.db.exec(
      "UPDATE menu_items SET name=:name,station_id=:stationId,price_minor=:priceMinor,currency=:currency,active=:active,version=version+1 WHERE id=:id",
      { ...input, id },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      "menu.updated",
      id,
      input.expectedVersion + 1,
      {
        name: input.name,
        priceMinor: input.priceMinor,
        currency: input.currency,
        active: input.active,
        stationId: input.stationId,
      },
    );
    return {
      id,
      name: input.name,
      stationId: input.stationId,
      priceMinor: input.priceMinor,
      currency: input.currency,
      active: input.active,
      version: input.expectedVersion + 1,
    };
  }
  async priced(p: Principal, id: string, tx: Tx) {
    const [item] = await this.db.rows(
      "SELECT * FROM menu_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet AND active=true",
      { id, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (!item)
      throw new DomainError(
        "MENU_ITEM_UNAVAILABLE",
        "Menu item unavailable",
        422,
      );
    return item;
  }
}
