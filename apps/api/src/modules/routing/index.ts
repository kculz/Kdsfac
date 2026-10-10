import type { Database, Tx } from "@kdsfac/database";
import { DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";
export class StationService {
  constructor(private db: Database) {}
  async list(p: Principal) {
    return this.db.rows(
      "SELECT id,name FROM stations WHERE tenant_id=:tenant AND outlet_id=:outlet ORDER BY name,id",
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
  async assertOwned(p: Principal, stationIds: string[], tx: Tx) {
    for (const id of new Set(stationIds)) {
      const [station] = await this.db.rows(
        "SELECT id FROM stations WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
        { id, tenant: p.tenantId, outlet: p.outletId },
        tx,
      );
      if (!station)
        throw new DomainError("NOT_AUTHORIZED", "Station unavailable", 403);
    }
  }
}
