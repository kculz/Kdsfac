import { DomainError } from "@kdsfac/domain";
import { sessionContextSchema } from "@kdsfac/contracts";
import type { Principal } from "../identity/index.js";
import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
export class TenancyService {
  constructor(
    private db: Database,
    private commands: CommandService,
    private nodeId: string,
    private role: "edge" | "cloud",
  ) {}
  async list(p: Principal) {
    return this.db.rows(
      "SELECT o.id,o.name FROM outlets o WHERE o.tenant_id=:tenant AND EXISTS(SELECT 1 FROM user_outlet_roles r WHERE r.tenant_id=o.tenant_id AND r.outlet_id=o.id AND r.user_id=:user) ORDER BY o.name,o.id",
      { tenant: p.tenantId, user: p.actorId },
    );
  }
  async context(principal: Principal, tx?: Tx) {
    const [outlet] = await this.db.rows(
      "SELECT o.id,o.name,a.authority_node_id,a.authority_epoch,a.mode FROM outlets o JOIN outlet_authorities a ON a.tenant_id=o.tenant_id AND a.outlet_id=o.id WHERE o.tenant_id=:tenant AND o.id=:outlet",
      { tenant: principal.tenantId, outlet: principal.outletId },
      tx,
    );
    if (!outlet)
      throw new DomainError(
        "OUTLET_UNAVAILABLE",
        "Outlet authority is not configured",
        503,
      );
    return sessionContextSchema.parse({
      principal,
      outlet: { id: outlet.id, name: outlet.name },
      authority: {
        nodeId: outlet.authority_node_id,
        epoch: Number(outlet.authority_epoch),
        mode: outlet.mode,
      },
      server: {
        nodeId: this.nodeId,
        role: this.role,
        canWrite:
          outlet.authority_node_id === this.nodeId &&
          outlet.mode === `${this.role}_primary`,
      },
    });
  }
  async create(ctx: CommandContext, name: string) {
    const p = ctx.principal,
      id = randomUUID();
    await this.db.exec(
      "INSERT INTO outlets(id,tenant_id,name) VALUES (:id,:tenant,:name); INSERT INTO outlet_authorities(tenant_id,outlet_id,authority_node_id,authority_epoch,mode) VALUES (:idTenant,:id,:node,1,:mode)",
      {
        id,
        tenant: p.tenantId,
        idTenant: p.tenantId,
        name,
        node: this.nodeId,
        mode: `${this.role}_primary`,
      },
      ctx.tx,
    );
    await this.db.exec(
      "INSERT INTO user_outlet_roles(tenant_id,outlet_id,user_id,role_id) SELECT tenant_id,:id,user_id,role_id FROM user_outlet_roles WHERE tenant_id=:tenant AND outlet_id=:outlet AND user_id=:actor",
      { id, tenant: p.tenantId, outlet: p.outletId, actor: p.actorId },
      ctx.tx,
    );
    await this.commands.event(
      { ...ctx, principal: { ...p, outletId: id } },
      "outlet.configured",
      id,
      1,
      { name },
    );
    return { id, name, authorityEpoch: 1 };
  }
}
