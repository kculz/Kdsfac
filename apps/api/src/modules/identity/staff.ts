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
    "outlets.create",
    "catalog.manage",
    "routing.manage",
    "staff.manage",
    "printing.manage",
  ],
} as const;

export type StaffBundle = keyof typeof bundles;

export class StaffService {
  constructor(
    private db: Database,
    private commands: EventPort,
  ) {}

  private async verifyTenantOutlets(
    tenantId: string,
    outletIds: string[],
    tx?: Tx,
  ) {
    const unique = [...new Set(outletIds)];
    if (!unique.length) {
      throw new DomainError(
        "INVALID_OUTLETS",
        "Assign at least one outlet",
        422,
      );
    }
    const rows = await this.db.rows<{ id: string }>(
      "SELECT id FROM outlets WHERE tenant_id=:tenant AND id = ANY(CAST(:ids AS uuid[]))",
      { tenant: tenantId, ids: `{${unique.join(",")}}` },
      tx,
    );
    if (rows.length !== unique.length) {
      throw new DomainError(
        "NOT_FOUND",
        "One or more selected outlets were not found",
        404,
      );
    }
    return unique;
  }

  async list(p: Principal) {
    const users = await this.db.rows<{
      id: string;
      email: string;
      monthlySalaryMinor: number;
      salaryCurrency: string;
      disabledAt: string | null;
    }>(
      `SELECT u.id, u.email,
              u.monthly_salary_minor::float8 AS "monthlySalaryMinor",
              u.salary_currency AS "salaryCurrency",
              u.disabled_at AS "disabledAt"
       FROM users u
       WHERE u.tenant_id=:tenant
       ORDER BY u.email
       LIMIT 200`,
      { tenant: p.tenantId },
    );

    if (!users.length) return [];

    const assignments = await this.db.rows<{
      userId: string;
      outletId: string;
      outletName: string;
      roleName: string;
    }>(
      `SELECT m.user_id AS "userId", m.outlet_id AS "outletId",
              o.name AS "outletName", r.name AS "roleName"
       FROM user_outlet_roles m
       JOIN outlets o ON o.id=m.outlet_id AND o.tenant_id=m.tenant_id
       JOIN roles r ON r.id=m.role_id AND r.tenant_id=m.tenant_id
       WHERE m.tenant_id=:tenant
       ORDER BY o.name`,
      { tenant: p.tenantId },
    );

    const byUser = new Map<
      string,
      { bundle: string; outlets: Array<{ id: string; name: string }> }
    >();
    for (const row of assignments) {
      const entry = byUser.get(row.userId) ?? {
        bundle: row.roleName,
        outlets: [],
      };
      if (!entry.outlets.some((o) => o.id === row.outletId)) {
        entry.outlets.push({ id: row.outletId, name: row.outletName });
      }
      if (row.outletId === p.outletId) {
        entry.bundle = row.roleName;
      }
      byUser.set(row.userId, entry);
    }

    return users.map((u) => {
      const info = byUser.get(u.id);
      return {
        id: u.id,
        email: u.email,
        bundle: info?.bundle ?? "cook",
        monthlySalaryMinor: Math.round(Number(u.monthlySalaryMinor || 0)),
        salaryCurrency: u.salaryCurrency || "USD",
        disabled: Boolean(u.disabledAt),
        outletIds: (info?.outlets ?? []).map((o) => o.id),
        outlets: info?.outlets ?? [],
      };
    });
  }

  async create(
    ctx: CommandContext,
    input: {
      email: string;
      password: string;
      bundle: StaffBundle;
      monthlySalaryMinor?: number;
      salaryCurrency?: string;
      outletIds?: string[];
    },
  ) {
    const p = ctx.principal,
      permissions = bundles[input.bundle];
    if (permissions.some((permission) => !p.permissions.includes(permission)))
      throw new DomainError(
        "NOT_AUTHORIZED",
        "You cannot grant permissions you do not hold",
        403,
      );

    const targetOutlets = await this.verifyTenantOutlets(
      p.tenantId,
      input.outletIds?.length ? input.outletIds : [p.outletId],
      ctx.tx,
    );

    const id = randomUUID(),
      role = randomUUID(),
      email = input.email.trim().toLowerCase(),
      monthlySalaryMinor = input.monthlySalaryMinor ?? 0,
      salaryCurrency = input.salaryCurrency ?? "USD";

    await this.db.exec(
      `INSERT INTO users(id,tenant_id,email,password_hash,monthly_salary_minor,salary_currency)
       VALUES (:id,:tenant,:email,:hash,:salary,:currency);
       INSERT INTO roles(id,tenant_id,name) VALUES (:role,:tenant,:bundle)`,
      {
        id,
        role,
        tenant: p.tenantId,
        email,
        hash: hashPassword(input.password),
        bundle: input.bundle,
        salary: monthlySalaryMinor,
        currency: salaryCurrency,
      },
      ctx.tx,
    );

    for (const outletId of targetOutlets) {
      await this.db.exec(
        "INSERT INTO user_outlet_roles(tenant_id,outlet_id,user_id,role_id) VALUES (:tenant,:outlet,:id,:role)",
        { tenant: p.tenantId, outlet: outletId, id, role },
        ctx.tx,
      );
    }

    for (const permission of permissions)
      await this.db.exec(
        "INSERT INTO role_permissions VALUES (:tenant,:role,:permission)",
        { tenant: p.tenantId, role, permission },
        ctx.tx,
      );

    await this.commands.event(ctx, "staff.created", id, 1, {
      bundle: input.bundle,
      outletIds: targetOutlets,
    });
    return {
      id,
      email,
      bundle: input.bundle,
      monthlySalaryMinor,
      salaryCurrency,
      disabled: false,
      outletIds: targetOutlets,
    };
  }

  async update(
    ctx: CommandContext,
    userId: string,
    input: {
      bundle?: StaffBundle;
      monthlySalaryMinor?: number;
      salaryCurrency?: string;
      outletIds?: string[];
      disabled?: boolean;
    },
  ) {
    const p = ctx.principal;
    const [existing] = await this.db.rows<{ id: string; email: string }>(
      "SELECT id, email FROM users WHERE id=:id AND tenant_id=:tenant",
      { id: userId, tenant: p.tenantId },
      ctx.tx,
    );
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Staff member not found", 404);
    }

    if (input.bundle) {
      const permissions = bundles[input.bundle];
      if (permissions.some((perm) => !p.permissions.includes(perm))) {
        throw new DomainError(
          "NOT_AUTHORIZED",
          "You cannot grant permissions you do not hold",
          403,
        );
      }
    }

    if (
      input.monthlySalaryMinor !== undefined ||
      input.salaryCurrency !== undefined ||
      input.disabled !== undefined
    ) {
      await this.db.exec(
        `UPDATE users
         SET monthly_salary_minor = COALESCE(:salary, monthly_salary_minor),
             salary_currency = COALESCE(:currency, salary_currency),
             disabled_at = CASE
               WHEN :disabled IS NULL THEN disabled_at
               WHEN :disabled = true THEN COALESCE(disabled_at, now())
               ELSE NULL
             END
         WHERE id=:id AND tenant_id=:tenant`,
        {
          id: userId,
          tenant: p.tenantId,
          salary: input.monthlySalaryMinor ?? null,
          currency: input.salaryCurrency ?? null,
          disabled: input.disabled === undefined ? null : input.disabled,
        },
        ctx.tx,
      );
    }

    if (input.bundle !== undefined || input.outletIds !== undefined) {
      const currentRoles = await this.db.rows<{
        outletId: string;
        roleId: string;
        roleName: string;
      }>(
        `SELECT m.outlet_id AS "outletId", m.role_id AS "roleId", r.name AS "roleName"
         FROM user_outlet_roles m
         JOIN roles r ON r.id=m.role_id AND r.tenant_id=m.tenant_id
         WHERE m.tenant_id=:tenant AND m.user_id=:userId`,
        { tenant: p.tenantId, userId },
        ctx.tx,
      );

      const targetOutlets = input.outletIds
        ? await this.verifyTenantOutlets(p.tenantId, input.outletIds, ctx.tx)
        : currentRoles.length
          ? [...new Set(currentRoles.map((r) => r.outletId))]
          : [p.outletId];

      let roleId = currentRoles[0]?.roleId;
      if (input.bundle) {
        roleId = randomUUID();
        const permissions = bundles[input.bundle];
        await this.db.exec(
          "INSERT INTO roles(id,tenant_id,name) VALUES (:role,:tenant,:bundle)",
          { role: roleId, tenant: p.tenantId, bundle: input.bundle },
          ctx.tx,
        );
        for (const permission of permissions) {
          await this.db.exec(
            "INSERT INTO role_permissions VALUES (:tenant,:role,:permission)",
            { tenant: p.tenantId, role: roleId, permission },
            ctx.tx,
          );
        }
      }

      if (roleId) {
        await this.db.exec(
          "DELETE FROM user_outlet_roles WHERE tenant_id=:tenant AND user_id=:userId",
          { tenant: p.tenantId, userId },
          ctx.tx,
        );
        for (const outletId of targetOutlets) {
          await this.db.exec(
            "INSERT INTO user_outlet_roles(tenant_id,outlet_id,user_id,role_id) VALUES (:tenant,:outlet,:userId,:role)",
            { tenant: p.tenantId, outlet: outletId, userId, role: roleId },
            ctx.tx,
          );
        }
      }
    }

    await this.commands.event(ctx, "staff.updated", userId, 1, {
      bundle: input.bundle,
      outletIds: input.outletIds,
      disabled: input.disabled,
    });

    return { id: userId, email: existing.email, updated: true };
  }
}
