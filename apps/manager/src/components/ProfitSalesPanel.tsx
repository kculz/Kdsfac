import { useCallback, useEffect, useState } from "react";
import { profitReportSchema, type ProfitReport } from "@kdsfac/contracts";
import {
  OrdersIcon,
  RefreshIcon,
  TrendingUpIcon,
  UsersIcon,
} from "./Icons.js";

type RequestFn = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;

type Period = "today" | "week" | "month" | "all";

function formatMoney(amountMinor: number, currency: string) {
  try {
    const fmt = new Intl.NumberFormat("en", { style: "currency", currency });
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(amountMinor / 10 ** digits);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

export function ProfitSalesPanel({ request }: { request: RequestFn }) {
  const [period, setPeriod] = useState<Period>("month");
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await request(`/reports/profit-summary?period=${period}`);
      setReport(profitReportSchema.parse(data));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [period, request]);

  useEffect(() => {
    void load();
  }, [load]);

  const currency = report?.currency ?? "USD";
  const grossSales = report?.grossSalesMinor ?? 0;
  const cogs = report?.cogsMinor ?? 0;
  const salaries = report?.salariesMinor ?? 0;
  const netProfit = report?.netProfitMinor ?? 0;
  const baseTotal = Math.max(grossSales, cogs + salaries, 1);

  return (
    <div className="dash-root">
      <div className="profit-toolbar">
        <div className="profit-periods" role="tablist" aria-label="Report period">
          {(
            [
              ["today", "Today"],
              ["week", "Last 7 Days"],
              ["month", "This Month"],
              ["all", "All Time"],
            ] as Array<[Period, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={period === id}
              className={`profit-period-btn ${period === id ? "profit-period-active" : ""}`}
              onClick={() => setPeriod(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="dash-btn-secondary"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshIcon size={15} />
          <span>{loading ? "Calculating…" : "Refresh"}</span>
        </button>
      </div>

      {error && <p className="mgr-status-banner">{error}</p>}

      <section className="dash-kpi-grid">
        <div className="dash-kpi-card dash-kpi-accent">
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Gross Sales</span>
            <span className="dash-kpi-icon dash-icon-lime">
              <OrdersIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {formatMoney(grossSales, currency)}
          </strong>
          <span className="dash-kpi-sub">
            {report?.orderCount ?? 0} completed/submitted orders
            {report?.cancelledOrderCount
              ? ` · ${report.cancelledOrderCount} cancelled`
              : ""}
          </span>
        </div>

        <div className="dash-kpi-card">
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Cost of Goods (COGS)</span>
            <span className="dash-kpi-icon dash-icon-amber">
              <TrendingUpIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {formatMoney(cogs, currency)}
          </strong>
          <span className="dash-kpi-sub">
            Gross margin: {report?.grossMarginPct ?? 0}% (recipes &amp; item
            costs)
          </span>
        </div>

        <div className="dash-kpi-card">
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Employee Salaries</span>
            <span className="dash-kpi-icon dash-icon-sky">
              <UsersIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {formatMoney(salaries, currency)}
          </strong>
          <span className="dash-kpi-sub">
            {report?.activeStaffCount ?? 0} active outlet staff
            {period === "today"
              ? " (daily prorated)"
              : period === "week"
                ? " (7-day prorated)"
                : " (monthly payroll)"}
          </span>
        </div>

        <div className="dash-kpi-card">
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Net Profit</span>
            <span
              className={`dash-kpi-icon ${netProfit >= 0 ? "dash-icon-lime" : "dash-icon-rose"}`}
            >
              <TrendingUpIcon size={17} />
            </span>
          </div>
          <strong
            className={`dash-kpi-value ${netProfit < 0 ? "profit-negative" : ""}`}
          >
            {formatMoney(netProfit, currency)}
          </strong>
          <span className="dash-kpi-sub">
            Net margin: {report?.netMarginPct ?? 0}% (Sales − COGS − Salaries)
          </span>
        </div>
      </section>

      <section className="dash-split">
        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <p className="dash-card-eyebrow">PROFITABILITY BREAKDOWN</p>
              <h3>Revenue vs Costs</h3>
            </div>
          </div>

          <div className="dash-bars">
            <div className="dash-bar-row">
              <div className="dash-bar-meta">
                <span>Gross Sales Revenue</span>
                <strong>{formatMoney(grossSales, currency)}</strong>
              </div>
              <div className="dash-bar-track">
                <div
                  className="dash-bar-fill dash-fill-lime"
                  style={{
                    width: `${Math.min(100, Math.round((grossSales / baseTotal) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div className="dash-bar-row">
              <div className="dash-bar-meta">
                <span>Cost of Goods Sold (COGS)</span>
                <strong>{formatMoney(cogs, currency)}</strong>
              </div>
              <div className="dash-bar-track">
                <div
                  className="dash-bar-fill dash-fill-amber"
                  style={{
                    width: `${Math.min(100, Math.round((cogs / baseTotal) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div className="dash-bar-row">
              <div className="dash-bar-meta">
                <span>Employee Salaries</span>
                <strong>{formatMoney(salaries, currency)}</strong>
              </div>
              <div className="dash-bar-track">
                <div
                  className="dash-bar-fill dash-fill-rose"
                  style={{
                    width: `${Math.min(100, Math.round((salaries / baseTotal) * 100))}%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="dash-divider" />
          <p className="dash-muted-note">
            COGS is automatically computed from linked recipe ingredients when
            inventory tracking is enabled on a menu item, or from the item&apos;s
            unit cost when untracked. Salaries pull from active staff assigned
            to this outlet.
          </p>
        </div>

        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <p className="dash-card-eyebrow">ITEM PERFORMANCE</p>
              <h3>Top Menu Items by Sales</h3>
            </div>
          </div>

          {!report?.topItems.length ? (
            <div className="dash-empty">
              <p>No submitted sales recorded in this period yet.</p>
            </div>
          ) : (
            <div className="dash-order-list">
              {report.topItems.map((item) => (
                <div className="dash-order-row" key={item.menuItemId}>
                  <div className="profit-item-meta">
                    <strong>{item.name}</strong>
                    <small>
                      {item.quantitySold} sold · COGS{" "}
                      {formatMoney(item.cogsMinor, currency)}
                    </small>
                  </div>
                  <div className="profit-item-nums">
                    <strong>{formatMoney(item.revenueMinor, currency)}</strong>
                    <small>
                      Profit {formatMoney(item.profitMinor, currency)}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
