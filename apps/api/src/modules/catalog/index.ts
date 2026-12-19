import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import type { Principal } from "../identity/index.js";
import { assertVersion, DomainError } from "@kdsfac/domain";
import type { StationService } from "../routing/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";

export interface MenuExtraInput {
  id?: string;
  name: string;
  priceMinor: number;
  active?: boolean;
}

export interface MenuRecipeInput {
  inventoryItemId: string;
  quantityPerUnit: number;
}

export interface MenuInput {
  name: string;
  stationId?: string;
  priceMinor: number;
  currency: string;
  minPrepMinutes?: number | null;
  maxPrepMinutes?: number | null;
  trackInventory?: boolean;
  costMinor?: number;
  extras?: MenuExtraInput[];
  recipe?: MenuRecipeInput[];
}

export class CatalogService {
  constructor(
    private db: Database,
    private stations: StationService,
    private commands: CommandService,
  ) {}

  private validatePrepTime(min?: number | null, max?: number | null) {
    if (
      min !== undefined &&
      min !== null &&
      max !== undefined &&
      max !== null &&
      max < min
    ) {
      throw new DomainError(
        "INVALID_PREP_TIME",
        "Max preparation time must be greater than or equal to min preparation time",
        422,
      );
    }
  }

  private async replaceExtras(
    p: Principal,
    menuItemId: string,
    extras: MenuExtraInput[] | undefined,
    tx: Tx,
  ) {
    if (extras === undefined) return;
    await this.db.exec(
      "DELETE FROM menu_item_extras WHERE tenant_id=:tenant AND outlet_id=:outlet AND menu_item_id=:menuItemId",
      { tenant: p.tenantId, outlet: p.outletId, menuItemId },
      tx,
    );
    for (const extra of extras) {
      await this.db.exec(
        "INSERT INTO menu_item_extras(id,tenant_id,outlet_id,menu_item_id,name,price_minor,active) VALUES (:id,:tenant,:outlet,:menuItemId,:name,:priceMinor,:active)",
        {
          id: extra.id ?? randomUUID(),
          tenant: p.tenantId,
          outlet: p.outletId,
          menuItemId,
          name: extra.name.trim(),
          priceMinor: extra.priceMinor,
          active: extra.active ?? true,
        },
        tx,
      );
    }
  }

  private async replaceRecipe(
    p: Principal,
    menuItemId: string,
    recipe: MenuRecipeInput[] | undefined,
    tx: Tx,
  ) {
    if (recipe === undefined) return;
    await this.db.exec(
      "DELETE FROM menu_item_recipes WHERE tenant_id=:tenant AND outlet_id=:outlet AND menu_item_id=:menuItemId",
      { tenant: p.tenantId, outlet: p.outletId, menuItemId },
      tx,
    );
    for (const entry of recipe) {
      const [inv] = await this.db.rows(
        "SELECT id FROM inventory_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
        {
          id: entry.inventoryItemId,
          tenant: p.tenantId,
          outlet: p.outletId,
        },
        tx,
      );
      if (!inv) {
        throw new DomainError(
          "NOT_FOUND",
          "Referenced inventory item was not found in this outlet",
          404,
        );
      }
      await this.db.exec(
        "INSERT INTO menu_item_recipes(id,tenant_id,outlet_id,menu_item_id,inventory_item_id,quantity_per_unit) VALUES (:id,:tenant,:outlet,:menuItemId,:inventoryItemId,:qty)",
        {
          id: randomUUID(),
          tenant: p.tenantId,
          outlet: p.outletId,
          menuItemId,
          inventoryItemId: entry.inventoryItemId,
          qty: entry.quantityPerUnit,
        },
        tx,
      );
    }
  }

  async menu(p: Principal, all = false, tx?: Tx) {
    const items = await this.db.rows<{
      id: string;
      name: string;
      priceMinor: number;
      currency: string;
      stationId: string;
      version: number;
      active: boolean;
      minPrepMinutes: number | null;
      maxPrepMinutes: number | null;
      trackInventory: boolean;
      costMinor: number;
    }>(
      `SELECT id, name, price_minor::float8 AS "priceMinor", currency,
              station_id AS "stationId", version, active,
              min_prep_minutes AS "minPrepMinutes",
              max_prep_minutes AS "maxPrepMinutes",
              track_inventory AS "trackInventory",
              cost_minor::float8 AS "costMinor"
       FROM menu_items
       WHERE tenant_id=:tenant AND outlet_id=:outlet AND (active=true OR :all = true)
       ORDER BY name`,
      { tenant: p.tenantId, outlet: p.outletId, all },
      tx,
    );

    if (!items.length) return [];

    const extras = await this.db.rows<{
      id: string;
      menuItemId: string;
      name: string;
      priceMinor: number;
      active: boolean;
    }>(
      `SELECT id, menu_item_id AS "menuItemId", name,
              price_minor::float8 AS "priceMinor", active
       FROM menu_item_extras
       WHERE tenant_id=:tenant AND outlet_id=:outlet
       ORDER BY created_at, name`,
      { tenant: p.tenantId, outlet: p.outletId },
      tx,
    );

    const recipes = await this.db.rows<{
      menuItemId: string;
      inventoryItemId: string;
      quantityPerUnit: number;
      inventoryItemName: string;
      unit: string;
      unitCostMinor: number;
    }>(
      `SELECT r.menu_item_id AS "menuItemId",
              r.inventory_item_id AS "inventoryItemId",
              r.quantity_per_unit::float8 AS "quantityPerUnit",
              i.name AS "inventoryItemName",
              i.unit AS "unit",
              i.unit_cost_minor::float8 AS "unitCostMinor"
       FROM menu_item_recipes r
       JOIN inventory_items i ON i.id=r.inventory_item_id AND i.tenant_id=r.tenant_id
       WHERE r.tenant_id=:tenant AND r.outlet_id=:outlet
       ORDER BY i.name`,
      { tenant: p.tenantId, outlet: p.outletId },
      tx,
    );

    const extrasByMenu = new Map<string, typeof extras>();
    for (const ex of extras) {
      const list = extrasByMenu.get(ex.menuItemId) ?? [];
      list.push(ex);
      extrasByMenu.set(ex.menuItemId, list);
    }

    const recipeByMenu = new Map<string, typeof recipes>();
    for (const r of recipes) {
      const list = recipeByMenu.get(r.menuItemId) ?? [];
      list.push(r);
      recipeByMenu.set(r.menuItemId, list);
    }

    return items.map((item) => ({
      ...item,
      extras: (extrasByMenu.get(item.id) ?? []).map(({ menuItemId: _, ...rest }) => rest),
      recipe: (recipeByMenu.get(item.id) ?? []).map(({ menuItemId: _, ...rest }) => rest),
    }));
  }

  private async resolveStationId(
    p: Principal,
    requestedStationId: string | undefined,
    tx: Tx,
  ): Promise<string> {
    if (requestedStationId) {
      await this.stations.assertOwned(p, [requestedStationId], tx);
      return requestedStationId;
    }
    const [existing] = await this.db.rows<{ id: string }>(
      "SELECT id FROM stations WHERE tenant_id=:tenant AND outlet_id=:outlet ORDER BY name LIMIT 1",
      { tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (existing) return existing.id;
    const defaultId = randomUUID();
    await this.db.exec(
      "INSERT INTO stations(id,tenant_id,outlet_id,name) VALUES (:id,:tenant,:outlet,'Order Till')",
      { id: defaultId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    return defaultId;
  }

  async create(ctx: CommandContext, input: MenuInput & { id: string }) {
    const p = ctx.principal;
    this.validatePrepTime(input.minPrepMinutes, input.maxPrepMinutes);
    const stationId = await this.resolveStationId(p, input.stationId, ctx.tx);
    await this.db.exec(
      `INSERT INTO menu_items(
         id, tenant_id, outlet_id, station_id, name, price_minor, currency,
         min_prep_minutes, max_prep_minutes, track_inventory, cost_minor
       ) VALUES (
         :id, :tenant, :outlet, :stationId, :name, :priceMinor, :currency,
         :minPrep, :maxPrep, :trackInventory, :costMinor
       )`,
      {
        id: input.id,
        tenant: p.tenantId,
        outlet: p.outletId,
        stationId,
        name: input.name,
        priceMinor: input.priceMinor,
        currency: input.currency,
        minPrep: input.minPrepMinutes ?? null,
        maxPrep: input.maxPrepMinutes ?? null,
        trackInventory: input.trackInventory ?? false,
        costMinor: input.costMinor ?? 0,
      },
      ctx.tx,
    );
    await this.replaceExtras(p, input.id, input.extras, ctx.tx);
    await this.replaceRecipe(
      p,
      input.id,
      input.trackInventory ? input.recipe : [],
      ctx.tx,
    );
    await this.commands.event(ctx, "menu.created", input.id, 1, {
      name: input.name,
      stationId,
      priceMinor: input.priceMinor,
      currency: input.currency,
    });
    return {
      id: input.id,
      name: input.name,
      stationId,
      priceMinor: input.priceMinor,
      currency: input.currency,
      minPrepMinutes: input.minPrepMinutes ?? null,
      maxPrepMinutes: input.maxPrepMinutes ?? null,
      trackInventory: input.trackInventory ?? false,
      costMinor: input.costMinor ?? 0,
      active: true,
      version: 1,
    };
  }

  async update(
    ctx: CommandContext,
    id: string,
    input: MenuInput & { expectedVersion: number; active: boolean },
  ) {
    const p = ctx.principal;
    this.validatePrepTime(input.minPrepMinutes, input.maxPrepMinutes);
    const [row] = await this.db.rows(
      "SELECT version FROM menu_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!row) throw new DomainError("NOT_FOUND", "Menu item unavailable", 404);
    assertVersion(row.version, input.expectedVersion);
    const stationId = await this.resolveStationId(p, input.stationId, ctx.tx);
    await this.db.exec(
      `UPDATE menu_items
       SET name=:name,
           station_id=:stationId,
           price_minor=:priceMinor,
           currency=:currency,
           active=:active,
           min_prep_minutes=:minPrep,
           max_prep_minutes=:maxPrep,
           track_inventory=COALESCE(:trackInventory, track_inventory),
           cost_minor=COALESCE(:costMinor, cost_minor),
           version=version+1
       WHERE id=:id`,
      {
        id,
        name: input.name,
        stationId,
        priceMinor: input.priceMinor,
        currency: input.currency,
        active: input.active,
        minPrep: input.minPrepMinutes ?? null,
        maxPrep: input.maxPrepMinutes ?? null,
        trackInventory:
          input.trackInventory === undefined ? null : input.trackInventory,
        costMinor: input.costMinor === undefined ? null : input.costMinor,
      },
      ctx.tx,
    );
    await this.replaceExtras(p, id, input.extras, ctx.tx);
    if (input.trackInventory === false) {
      await this.replaceRecipe(p, id, [], ctx.tx);
    } else if (input.recipe !== undefined) {
      await this.replaceRecipe(p, id, input.recipe, ctx.tx);
    }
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
        stationId,
      },
    );
    return {
      id,
      name: input.name,
      stationId,
      priceMinor: input.priceMinor,
      currency: input.currency,
      minPrepMinutes: input.minPrepMinutes ?? null,
      maxPrepMinutes: input.maxPrepMinutes ?? null,
      trackInventory: input.trackInventory ?? false,
      costMinor: input.costMinor ?? 0,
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

  async computeUnitCost(p: Principal, menuItemId: string, tx: Tx): Promise<number> {
    const [item] = await this.db.rows<{
      trackInventory: boolean;
      costMinor: number;
    }>(
      `SELECT track_inventory AS "trackInventory", cost_minor::float8 AS "costMinor"
       FROM menu_items WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet`,
      { id: menuItemId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (!item) return 0;
    if (item.trackInventory) {
      const [recipeCost] = await this.db.rows<{ total: number }>(
        `SELECT COALESCE(SUM(r.quantity_per_unit * i.unit_cost_minor), 0)::float8 AS total
         FROM menu_item_recipes r
         JOIN inventory_items i ON i.id=r.inventory_item_id AND i.tenant_id=r.tenant_id
         WHERE r.tenant_id=:tenant AND r.outlet_id=:outlet AND r.menu_item_id=:menuItemId`,
        { tenant: p.tenantId, outlet: p.outletId, menuItemId },
        tx,
      );
      if (recipeCost && recipeCost.total > 0) {
        return Math.round(recipeCost.total);
      }
    }
    return Math.round(Number(item.costMinor || 0));
  }

  async deductStockForOrder(
    p: Principal,
    lines: Array<{ menuItemId: string; quantity: number }>,
    tx: Tx,
  ) {
    for (const line of lines) {
      const ingredients = await this.db.rows<{
        inventoryItemId: string;
        quantityPerUnit: number;
      }>(
        `SELECT r.inventory_item_id AS "inventoryItemId",
                r.quantity_per_unit::float8 AS "quantityPerUnit"
         FROM menu_item_recipes r
         JOIN menu_items m ON m.id=r.menu_item_id AND m.tenant_id=r.tenant_id AND m.outlet_id=r.outlet_id
         WHERE r.tenant_id=:tenant AND r.outlet_id=:outlet
           AND r.menu_item_id=:menuItemId AND m.track_inventory=true`,
        {
          tenant: p.tenantId,
          outlet: p.outletId,
          menuItemId: line.menuItemId,
        },
        tx,
      );
      for (const ing of ingredients) {
        const deductQty = ing.quantityPerUnit * line.quantity;
        await this.db.exec(
          `UPDATE inventory_items
           SET stock_quantity = GREATEST(0, stock_quantity - :deductQty),
               updated_at = now()
           WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet`,
          {
            id: ing.inventoryItemId,
            tenant: p.tenantId,
            outlet: p.outletId,
            deductQty,
          },
          tx,
        );
      }
    }
  }
}
