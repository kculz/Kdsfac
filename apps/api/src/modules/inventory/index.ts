import { randomUUID } from "node:crypto";
import type { Database } from "@kdsfac/database";
import { DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";

export class InventoryService {
  constructor(private db: Database) {}

  async list(p: Principal) {
    return this.db.rows(
      `SELECT id, name, sku, unit,
              stock_quantity::float8 AS "stockQuantity",
              unit_cost_minor::float8 AS "unitCostMinor",
              currency,
              low_stock_threshold::float8 AS "lowStockThreshold",
              active
       FROM inventory_items
       WHERE tenant_id=:tenant AND outlet_id=:outlet
       ORDER BY active DESC, name ASC`,
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }

  async create(
    p: Principal,
    input: {
      id?: string;
      name: string;
      sku?: string;
      unit?: string;
      stockQuantity?: number;
      unitCostMinor?: number;
      currency?: string;
      lowStockThreshold?: number;
    },
  ) {
    const id = input.id ?? randomUUID();
    await this.db.exec(
      `INSERT INTO inventory_items(
         id, tenant_id, outlet_id, name, sku, unit,
         stock_quantity, unit_cost_minor, currency, low_stock_threshold
       ) VALUES (
         :id, :tenant, :outlet, :name, :sku, :unit,
         :stockQuantity, :unitCostMinor, :currency, :lowStockThreshold
       )`,
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        name: input.name.trim(),
        sku: (input.sku ?? "").trim(),
        unit: (input.unit ?? "pcs").trim(),
        stockQuantity: input.stockQuantity ?? 0,
        unitCostMinor: input.unitCostMinor ?? 0,
        currency: input.currency ?? "USD",
        lowStockThreshold: input.lowStockThreshold ?? 5,
      },
    );
    const [created] = await this.db.rows(
      `SELECT id, name, sku, unit,
              stock_quantity::float8 AS "stockQuantity",
              unit_cost_minor::float8 AS "unitCostMinor",
              currency,
              low_stock_threshold::float8 AS "lowStockThreshold",
              active
       FROM inventory_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet`,
      { id, tenant: p.tenantId, outlet: p.outletId },
    );
    return created;
  }

  async update(
    p: Principal,
    id: string,
    input: {
      name?: string;
      sku?: string;
      unit?: string;
      stockQuantity?: number;
      unitCostMinor?: number;
      currency?: string;
      lowStockThreshold?: number;
      active?: boolean;
    },
  ) {
    const [existing] = await this.db.rows(
      "SELECT id FROM inventory_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
      { id, tenant: p.tenantId, outlet: p.outletId },
    );
    if (!existing)
      throw new DomainError("NOT_FOUND", "Inventory item not found", 404);

    await this.db.exec(
      `UPDATE inventory_items
       SET name = COALESCE(:name, name),
           sku = COALESCE(:sku, sku),
           unit = COALESCE(:unit, unit),
           stock_quantity = COALESCE(:stockQuantity, stock_quantity),
           unit_cost_minor = COALESCE(:unitCostMinor, unit_cost_minor),
           currency = COALESCE(:currency, currency),
           low_stock_threshold = COALESCE(:lowStockThreshold, low_stock_threshold),
           active = COALESCE(:active, active),
           updated_at = now()
       WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet`,
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        name: input.name !== undefined ? input.name.trim() : null,
        sku: input.sku !== undefined ? input.sku.trim() : null,
        unit: input.unit !== undefined ? input.unit.trim() : null,
        stockQuantity: input.stockQuantity ?? null,
        unitCostMinor: input.unitCostMinor ?? null,
        currency: input.currency ?? null,
        lowStockThreshold: input.lowStockThreshold ?? null,
        active: input.active ?? null,
      },
    );

    const [updated] = await this.db.rows(
      `SELECT id, name, sku, unit,
              stock_quantity::float8 AS "stockQuantity",
              unit_cost_minor::float8 AS "unitCostMinor",
              currency,
              low_stock_threshold::float8 AS "lowStockThreshold",
              active
       FROM inventory_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet`,
      { id, tenant: p.tenantId, outlet: p.outletId },
    );
    return updated;
  }

  async adjustStock(p: Principal, id: string, delta: number) {
    const [updated] = await this.db.rows(
      `UPDATE inventory_items
       SET stock_quantity = GREATEST(0, stock_quantity + :delta),
           updated_at = now()
       WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet
       RETURNING id, name, sku, unit,
                 stock_quantity::float8 AS "stockQuantity",
                 unit_cost_minor::float8 AS "unitCostMinor",
                 currency,
                 low_stock_threshold::float8 AS "lowStockThreshold",
                 active`,
      { id, tenant: p.tenantId, outlet: p.outletId, delta },
    );
    if (!updated)
      throw new DomainError("NOT_FOUND", "Inventory item not found", 404);
    return updated;
  }
}
