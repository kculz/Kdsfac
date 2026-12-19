import type { Database } from "@kdsfac/database";
import type { Principal } from "../identity/index.js";

export type ProfitPeriod = "today" | "week" | "month" | "all";

export class ReportsService {
  constructor(private db: Database) {}

  async profitSummary(p: Principal, period: ProfitPeriod = "month") {
    const dateFilter =
      period === "today"
        ? "AND o.created_at >= date_trunc('day', now())"
        : period === "week"
          ? "AND o.created_at >= now() - interval '7 days'"
          : period === "month"
            ? "AND o.created_at >= date_trunc('month', now())"
            : "";

    const [orderStats] = await this.db.rows<{
      orderCount: number;
      cancelledCount: number;
      grossSalesMinor: number;
      currency: string | null;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE o.status NOT IN ('draft', 'cancelled'))::int AS "orderCount",
         COUNT(*) FILTER (WHERE o.status = 'cancelled')::int AS "cancelledCount",
         COALESCE(SUM(o.total_minor) FILTER (WHERE o.status NOT IN ('draft', 'cancelled')), 0)::float8 AS "grossSalesMinor",
         MAX(o.currency) AS currency
       FROM orders o
       WHERE o.tenant_id=:tenant AND o.outlet_id=:outlet ${dateFilter}`,
      { tenant: p.tenantId, outlet: p.outletId },
    );

    const [cogsStats] = await this.db.rows<{ cogsMinor: number }>(
      `SELECT
         COALESCE(SUM(
           oi.quantity * CASE
             WHEN oi.unit_cost_minor > 0 THEN oi.unit_cost_minor
             ELSE COALESCE(m.cost_minor, 0)
           END
         ), 0)::float8 AS "cogsMinor"
       FROM order_items oi
       JOIN orders o ON o.id=oi.order_id AND o.tenant_id=oi.tenant_id AND o.outlet_id=oi.outlet_id
       LEFT JOIN menu_items m ON m.id=oi.menu_item_id AND m.tenant_id=oi.tenant_id AND m.outlet_id=oi.outlet_id
       WHERE o.tenant_id=:tenant AND o.outlet_id=:outlet
         AND o.status NOT IN ('draft', 'cancelled') ${dateFilter}`,
      { tenant: p.tenantId, outlet: p.outletId },
    );

    const [salaryStats] = await this.db.rows<{
      monthlyTotal: number;
      activeStaffCount: number;
    }>(
      `SELECT
         COALESCE(SUM(u.monthly_salary_minor), 0)::float8 AS "monthlyTotal",
         COUNT(DISTINCT u.id)::int AS "activeStaffCount"
       FROM users u
       WHERE u.tenant_id=:tenant
         AND u.disabled_at IS NULL
         AND EXISTS (
           SELECT 1 FROM user_outlet_roles r
           WHERE r.user_id=u.id AND r.tenant_id=u.tenant_id AND r.outlet_id=:outlet
         )`,
      { tenant: p.tenantId, outlet: p.outletId },
    );

    const topItems = await this.db.rows<{
      menuItemId: string;
      name: string;
      quantitySold: number;
      revenueMinor: number;
      cogsMinor: number;
    }>(
      `SELECT
         oi.menu_item_id AS "menuItemId",
         oi.name AS name,
         SUM(oi.quantity)::int AS "quantitySold",
         SUM(oi.quantity * oi.price_minor)::float8 AS "revenueMinor",
         SUM(
           oi.quantity * CASE
             WHEN oi.unit_cost_minor > 0 THEN oi.unit_cost_minor
             ELSE COALESCE(m.cost_minor, 0)
           END
         )::float8 AS "cogsMinor"
       FROM order_items oi
       JOIN orders o ON o.id=oi.order_id AND o.tenant_id=oi.tenant_id AND o.outlet_id=oi.outlet_id
       LEFT JOIN menu_items m ON m.id=oi.menu_item_id AND m.tenant_id=oi.tenant_id AND m.outlet_id=oi.outlet_id
       WHERE o.tenant_id=:tenant AND o.outlet_id=:outlet
         AND o.status NOT IN ('draft', 'cancelled') ${dateFilter}
       GROUP BY oi.menu_item_id, oi.name
       ORDER BY SUM(oi.quantity * oi.price_minor) DESC
       LIMIT 10`,
      { tenant: p.tenantId, outlet: p.outletId },
    );

    const monthlySalaries = Math.round(Number(salaryStats?.monthlyTotal || 0));
    const salariesMinor =
      period === "today"
        ? Math.round(monthlySalaries / 30)
        : period === "week"
          ? Math.round((monthlySalaries * 7) / 30)
          : monthlySalaries;

    const grossSalesMinor = Math.round(Number(orderStats?.grossSalesMinor || 0));
    const cogsMinor = Math.round(Number(cogsStats?.cogsMinor || 0));
    const grossProfitMinor = grossSalesMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - salariesMinor;
    const grossMarginPct =
      grossSalesMinor > 0
        ? Math.round((grossProfitMinor / grossSalesMinor) * 1000) / 10
        : 0;
    const netMarginPct =
      grossSalesMinor > 0
        ? Math.round((netProfitMinor / grossSalesMinor) * 1000) / 10
        : 0;

    return {
      period,
      currency: orderStats?.currency || "USD",
      orderCount: Number(orderStats?.orderCount || 0),
      cancelledOrderCount: Number(orderStats?.cancelledCount || 0),
      grossSalesMinor,
      cogsMinor,
      grossProfitMinor,
      salariesMinor,
      netProfitMinor,
      grossMarginPct,
      netMarginPct,
      activeStaffCount: Number(salaryStats?.activeStaffCount || 0),
      topItems: topItems.map((row) => {
        const rev = Math.round(Number(row.revenueMinor || 0));
        const cogs = Math.round(Number(row.cogsMinor || 0));
        return {
          menuItemId: row.menuItemId,
          name: row.name,
          quantitySold: Number(row.quantitySold || 0),
          revenueMinor: rev,
          cogsMinor: cogs,
          profitMinor: rev - cogs,
        };
      }),
    };
  }
}
