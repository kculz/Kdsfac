import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import { hashPassword } from "@kdsfac/database/password";
import { DomainError } from "@kdsfac/domain";
import type { Principal } from "./index.js";
interface CommandContext {
  principal: Principal;
  tx: Tx;
  requestId: string;
}
interface EventPort {
  event(
    ctx: CommandContext,
    type: string,
    id: string,
    version: number,
    payload: Record<string, unknown>,
  ): Promise<void>;
}
const bundles = {
  cashier: ["orders.read", "orders.write", "orders.amend", "orders.cancel"],
  cook: ["kitchen.read", "kitchen.start", "kitchen.bump"],
  manager: [
    "orders.read",
    "orders.write",
    "orders.amend",
    "orders.cancel",
    "kitchen.read",
    "kitchen.start",
    "kitchen.bump",
    "kitchen.recall",
    "devices.manage",
    "catalog.manage",
    "routing.manage",
    "staff.manage",
  ],
} as const;
export class StaffService {
  constructor(
    private db: Database,
    private commands: EventPort,
  ) {}
  async list(p: Principal) {
    return this.db.rows(
      "SELECT u.id,u.email,r.name AS bundle FROM user_outlet_roles m JOIN users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id JOIN roles r ON r.id=m.role_id AND r.tenant_id=m.tenant_id WHERE m.tenant_id=:tenant AND m.outlet_id=:outlet ORDER BY u.email LIMIT 100",
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
  async create(
    ctx: CommandContext,
    input: { email: string; password: string; bundle: keyof typeof bundles },
  ) {
    const p = ctx.principal,
      permissions = bundles[input.bundle];
    if (permissions.some((permission) => !p.permissions.includes(permission)))
      throw new DomainError(
        "NOT_AUTHORIZED",
        "You cannot grant permissions you do not hold",
        403,
      );
    const id = randomUUID(),
      role = randomUUID();
    await this.db.exec(
      "INSERT INTO users(id,tenant_id,email,password_hash) VALUES (:id,:tenant,:email,:hash);INSERT INTO roles(id,tenant_id,name) VALUES (:role,:tenant,:bundle);INSERT INTO user_outlet_roles VALUES (:tenant,:outlet,:id,:role)",
      {
        id,
        role,
        tenant: p.tenantId,
        outlet: p.outletId,
        email: input.email,
        hash: hashPassword(input.password),
        bundle: input.bundle,
      },
      ctx.tx,
    );
    for (const permission of permissions)
      await this.db.exec(
        "INSERT INTO role_permissions VALUES (:tenant,:role,:permission)",
        { tenant: p.tenantId, role, permission },
        ctx.tx,
      );
    await this.commands.event(ctx, "staff.created", id, 1, {
      bundle: input.bundle,
    });
    return { id, email: input.email, bundle: input.bundle };
  }
}
