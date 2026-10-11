import type { Database, Tx } from "@kdsfac/database";
import type { Principal } from "../identity/index.js";
import { DomainError } from "@kdsfac/domain";
export class CatalogService {
  constructor(private db: Database) {}
  async menu(p: Principal) {
    return this.db.rows(
      'SELECT id,name,price_minor::float8 AS "priceMinor",currency,station_id AS "stationId",version FROM menu_items WHERE tenant_id=:tenant AND outlet_id=:outlet AND active=true ORDER BY name',
      { tenant: p.tenantId, outlet: p.outletId },
    );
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
