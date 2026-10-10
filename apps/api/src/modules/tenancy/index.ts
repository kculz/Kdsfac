import { randomUUID } from "node:crypto";
import type { Database } from "@kdsfac/database";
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
