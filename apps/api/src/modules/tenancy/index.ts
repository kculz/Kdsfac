import { DomainError } from "@kdsfac/domain";
import {
  computeTenantEntitlements,
  PLAN_PRICING,
  sessionContextSchema,
  type BillingCycle,
  type PlatformPricing,
  type PlanTier,
  type TenantEntitlements,
} from "@kdsfac/contracts";
import type { Principal } from "../identity/index.js";
import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";

export interface OutletInput {
  name: string;
  address?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactPerson?: string;
}

export class TenancyService {
  constructor(
    private db: Database,
    private commands: CommandService,
    private nodeId: string,
    private role: "edge" | "cloud",
  ) {}

  async list(p: Principal) {
    return this.db.rows(
      `SELECT o.id, o.name,
              o.address,
              o.contact_phone AS "contactPhone",
              o.contact_email AS "contactEmail",
              o.contact_person AS "contactPerson",
              (SELECT COUNT(DISTINCT r2.user_id)::int
                 FROM user_outlet_roles r2
                 JOIN users u2 ON u2.id=r2.user_id AND u2.tenant_id=r2.tenant_id
                WHERE r2.tenant_id=o.tenant_id AND r2.outlet_id=o.id AND u2.disabled_at IS NULL) AS "staffCount",
              (SELECT COUNT(*)::int
                 FROM devices d
                WHERE d.tenant_id=o.tenant_id AND d.outlet_id=o.id AND d.revoked_at IS NULL) AS "deviceCount",
              (SELECT COUNT(*)::int
                 FROM menu_items m
                WHERE m.tenant_id=o.tenant_id AND m.outlet_id=o.id AND m.active=true) AS "menuCount",
              (SELECT COUNT(*)::int
                 FROM inventory_items inv
                WHERE inv.tenant_id=o.tenant_id AND inv.outlet_id=o.id AND inv.active=true) AS "inventoryCount"
       FROM outlets o
       WHERE o.tenant_id=:tenant
         AND EXISTS(
           SELECT 1 FROM user_outlet_roles r
           WHERE r.tenant_id=o.tenant_id AND r.outlet_id=o.id AND r.user_id=:user
         )
       ORDER BY o.name, o.id`,
      { tenant: p.tenantId, user: p.actorId },
    );
  }

  async getPricing(tx?: Tx): Promise<PlatformPricing> {
    const [row] = await this.db.rows<{
      baseMonthlyMinor: number;
      addonUserMinor: number;
      addonScreenMinor: number;
      addonOutletMinor: number;
      yearlyMonthsBilled: number;
    }>(
      `SELECT base_monthly_minor::int AS "baseMonthlyMinor",
              addon_user_minor::int AS "addonUserMinor",
              addon_screen_minor::int AS "addonScreenMinor",
              addon_outlet_minor::int AS "addonOutletMinor",
              yearly_months_billed::int AS "yearlyMonthsBilled"
       FROM platform_pricing_settings WHERE id='default'`,
      {},
      tx,
    );
    return {
      baseMonthlyMinor: row?.baseMonthlyMinor ?? PLAN_PRICING.baseMonthlyMinor,
      addonUserMinor: row?.addonUserMinor ?? PLAN_PRICING.addonUserMinor,
      addonScreenMinor: row?.addonScreenMinor ?? PLAN_PRICING.addonScreenMinor,
      addonOutletMinor: row?.addonOutletMinor ?? PLAN_PRICING.addonOutletMinor,
      yearlyMonthsBilled:
        row?.yearlyMonthsBilled ?? PLAN_PRICING.yearlyMonthsBilled,
    };
  }

  async entitlements(
    tenantId: string,
    tx?: Tx,
  ): Promise<TenantEntitlements> {
    const pricing = await this.getPricing(tx);
    const [row] = await this.db.rows<{
      planTier: PlanTier;
      billingCycle: BillingCycle;
      extraUsers: number;
      extraScreens: number;
      extraOutlets: number;
      outlets: number;
      users: number;
      screens: number;
    }>(
      `SELECT
         t.plan_tier AS "planTier",
         t.billing_cycle AS "billingCycle",
         t.extra_users::int AS "extraUsers",
         t.extra_screens::int AS "extraScreens",
         t.extra_outlets::int AS "extraOutlets",
         (SELECT COUNT(*)::int FROM outlets o WHERE o.tenant_id=t.id) AS outlets,
         (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id=t.id AND u.disabled_at IS NULL) AS users,
         (SELECT COUNT(*)::int FROM devices d WHERE d.tenant_id=t.id AND d.revoked_at IS NULL) AS screens
       FROM tenants t
       WHERE t.id=:tenant`,
      { tenant: tenantId },
      tx,
    );
    if (!row) {
      return computeTenantEntitlements({ planTier: "base" }, undefined, pricing);
    }
    return computeTenantEntitlements(
      {
        planTier: row.planTier === "free" ? "free" : "base",
        billingCycle: row.billingCycle === "yearly" ? "yearly" : "monthly",
        extraUsers: Number(row.extraUsers || 0),
        extraScreens: Number(row.extraScreens || 0),
        extraOutlets: Number(row.extraOutlets || 0),
      },
      {
        outlets: Number(row.outlets || 0),
        users: Number(row.users || 0),
        screens: Number(row.screens || 0),
      },
      pricing,
    );
  }

  async assertFeature(
    tenantId: string,
    feature: keyof TenantEntitlements["features"],
    label: string,
    tx?: Tx,
  ) {
    const ent = await this.entitlements(tenantId, tx);
    if (!ent.features[feature]) {
      throw new DomainError(
        "FEATURE_NOT_IN_PLAN",
        `${label} is not included on the Free plan. Upgrade to Base ($10/mo) to unlock full manager features.`,
        403,
      );
    }
    return ent;
  }

  async assertCapacity(
    tenantId: string,
    resource: "outlets" | "users" | "screens",
    tx?: Tx,
  ) {
    const ent = await this.entitlements(tenantId, tx);
    const current = ent.usage[resource];
    const limit =
      resource === "outlets"
        ? ent.limits.maxOutlets
        : resource === "users"
          ? ent.limits.maxUsers
          : ent.limits.maxScreens;
    if (current >= limit) {
      const addonHint =
        ent.planTier === "free"
          ? "Upgrade to Base ($10/mo) for more capacity."
          : resource === "users"
            ? "Add an extra user (+$5/mo) to expand capacity."
            : resource === "screens"
              ? "Add an extra screen (+$8/mo) to expand capacity."
              : "Add an extra outlet (+$10/mo) to expand capacity.";
      throw new DomainError(
        "PLAN_LIMIT_REACHED",
        `Your ${ent.planTier.toUpperCase()} plan allows up to ${limit} ${resource} (currently using ${current}). ${addonHint}`,
        403,
      );
    }
    return ent;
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
    const entitlements = await this.entitlements(principal.tenantId, tx);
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
      entitlements,
    });
  }

  async create(ctx: CommandContext, input: OutletInput | string) {
    const data: OutletInput =
      typeof input === "string" ? { name: input } : input;
    const p = ctx.principal,
      id = randomUUID();
    await this.db.exec(
      `INSERT INTO outlets(id,tenant_id,name,address,contact_phone,contact_email,contact_person)
       VALUES (:id,:tenant,:name,:address,:contactPhone,:contactEmail,:contactPerson);
       INSERT INTO outlet_authorities(tenant_id,outlet_id,authority_node_id,authority_epoch,mode)
       VALUES (:idTenant,:id,:node,1,:mode)`,
      {
        id,
        tenant: p.tenantId,
        idTenant: p.tenantId,
        name: data.name.trim(),
        address: (data.address ?? "").trim(),
        contactPhone: (data.contactPhone ?? "").trim(),
        contactEmail: (data.contactEmail ?? "").trim(),
        contactPerson: (data.contactPerson ?? "").trim(),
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
      { name: data.name.trim() },
    );
    return {
      id,
      name: data.name.trim(),
      address: (data.address ?? "").trim(),
      contactPhone: (data.contactPhone ?? "").trim(),
      contactEmail: (data.contactEmail ?? "").trim(),
      contactPerson: (data.contactPerson ?? "").trim(),
      authorityEpoch: 1,
    };
  }

  async update(
    ctx: CommandContext,
    outletId: string,
    input: Partial<OutletInput>,
  ) {
    const p = ctx.principal;
    const [existing] = await this.db.rows<{ id: string }>(
      `SELECT o.id FROM outlets o
       WHERE o.id=:outletId AND o.tenant_id=:tenant
         AND EXISTS(
           SELECT 1 FROM user_outlet_roles r
           WHERE r.tenant_id=o.tenant_id AND r.outlet_id=o.id AND r.user_id=:actor
         )`,
      { outletId, tenant: p.tenantId, actor: p.actorId },
      ctx.tx,
    );
    if (!existing)
      throw new DomainError("NOT_FOUND", "Outlet not found", 404);

    const [updated] = await this.db.rows(
      `UPDATE outlets
       SET name = COALESCE(:name, name),
           address = COALESCE(:address, address),
           contact_phone = COALESCE(:contactPhone, contact_phone),
           contact_email = COALESCE(:contactEmail, contact_email),
           contact_person = COALESCE(:contactPerson, contact_person)
       WHERE id=:outletId AND tenant_id=:tenant
       RETURNING id, name, address,
                 contact_phone AS "contactPhone",
                 contact_email AS "contactEmail",
                 contact_person AS "contactPerson"`,
      {
        outletId,
        tenant: p.tenantId,
        name: input.name !== undefined ? input.name.trim() : null,
        address: input.address !== undefined ? input.address.trim() : null,
        contactPhone:
          input.contactPhone !== undefined ? input.contactPhone.trim() : null,
        contactEmail:
          input.contactEmail !== undefined ? input.contactEmail.trim() : null,
        contactPerson:
          input.contactPerson !== undefined ? input.contactPerson.trim() : null,
      },
      ctx.tx,
    );
    return updated;
  }
}
