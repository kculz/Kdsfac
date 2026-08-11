import type { Database, Tx } from "@kdsfac/database";
import { assertVersion, DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
export class StationService {
  constructor(
    private db: Database,
    private commands: CommandService,
  ) {}
  async list(p: Principal) {
    return this.db.rows(
      "SELECT id,name,version FROM stations WHERE tenant_id=:tenant AND outlet_id=:outlet ORDER BY name,id",
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
  async create(ctx: CommandContext, input: { id: string; name: string }) {
    const p = ctx.principal;
    await this.db.exec(
      "INSERT INTO stations(id,tenant_id,outlet_id,name) VALUES (:id,:tenant,:outlet,:name)",
      { ...input, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    await this.commands.event(ctx, "station.created", input.id, 1, {
      name: input.name,
    });
    return { ...input, version: 1 };
  }
  async update(
    ctx: CommandContext,
    id: string,
    input: { name: string; expectedVersion: number },
  ) {
    const p = ctx.principal;
    const [row] = await this.db.rows(
      "SELECT version FROM stations WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!row) throw new DomainError("NOT_FOUND", "Station unavailable", 404);
    assertVersion(row.version, input.expectedVersion);
    await this.db.exec(
      "UPDATE stations SET name=:name,version=version+1,updated_at=now() WHERE id=:id",
      { id, name: input.name },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      "station.updated",
      id,
      input.expectedVersion + 1,
      { name: input.name },
    );
    return { id, name: input.name, version: input.expectedVersion + 1 };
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
