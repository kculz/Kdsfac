import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deviceSchema,
  orderSummarySchema,
  stationSchema,
  type Device,
  type MenuItem,
  type OrderView,
  type SessionContext,
  type Station,
} from "@kdsfac/contracts";
import {
  ArrowRightIcon,
  BuildingIcon,
  DevicesIcon,
  FlameIcon,
  OrdersIcon,
  PrinterIcon,
  RefreshIcon,
  UsersIcon,
  UtensilsIcon,
} from "./Icons.js";
import type { ManagerSection } from "./ManagerShell.js";

type RequestFn = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;

type OrderSummary = Pick<
  OrderView,
  "id" | "version" | "status" | "totalMinor" | "currency"
>;

function formatMoney(amountMinor: number, currency: string) {
  try {
    const fmt = new Intl.NumberFormat("en", { style: "currency", currency });
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(amountMinor / 10 ** digits);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

export function DashboardPanel({
  context,
  menu,
  request,
  onNavigate,
  onSwitchOutlet,
  revision,
}: {
  context: SessionContext;
  menu: MenuItem[];
  request: RequestFn;
  onNavigate: (section: ManagerSection) => void;
  onSwitchOutlet: (outletId: string) => Promise<void>;
  revision: number;
}) {
  const permissions = context.principal.permissions;
  const canWrite = context.server.canWrite;

  const canOrders = permissions.includes("orders.read");
  const canStations = permissions.some((p) =>
    ["routing.manage", "catalog.manage", "devices.manage"].includes(p),
  );
  const canRouting = permissions.includes("routing.manage");
  const canMenu = permissions.includes("catalog.manage");
  const canDevices = permissions.includes("devices.manage");
  const canStaff = permissions.includes("staff.manage");
  const canOutlets = permissions.includes("outlets.create");
  const canPrinting = permissions.includes("printing.manage");

  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [staffCount, setStaffCount] = useState<number | null>(null);
  const [printerCount, setPrinterCount] = useState<number | null>(null);
  const [outlets, setOutlets] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [switchingOutletId, setSwitchingOutletId] = useState<string | null>(
    null,
  );

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([
        canOrders
          ? request("/orders")
              .then((res) => setOrders(orderSummarySchema.array().parse(res)))
              .catch(() => {})
          : Promise.resolve(),
        canStations
          ? request("/stations")
              .then((res) => setStations(stationSchema.array().parse(res)))
              .catch(() => {})
          : Promise.resolve(),
        canDevices
          ? request("/devices")
              .then((res) => setDevices(deviceSchema.array().parse(res)))
              .catch(() => {})
          : Promise.resolve(),
        canStaff
          ? request("/staff")
              .then((res) =>
                setStaffCount(Array.isArray(res) ? res.length : 0),
              )
              .catch(() => {})
          : Promise.resolve(),
        canOutlets
          ? request("/outlets")
              .then((res) =>
                setOutlets(
                  Array.isArray(res)
                    ? (res as Array<{ id: string; name: string }>)
                    : [],
                ),
              )
              .catch(() => {})
          : Promise.resolve(),
        canPrinting
          ? request("/station-printers")
              .then((res) =>
                setPrinterCount(Array.isArray(res) ? res.length : 0),
              )
              .catch(() => {})
          : Promise.resolve(),
      ]);
    } finally {
      setLoading(false);
    }
  }, [
    canOrders,
    canStations,
    canDevices,
    canStaff,
    canOutlets,
    canPrinting,
    request,
  ]);

  useEffect(() => {
    void loadStats();
  }, [loadStats, context.outlet.id, revision]);

  const metrics = useMemo(() => {
    const activeOrders = orders.filter(
      (o) => o.status !== "cancelled" && o.status !== "draft",
    );
    const draftOrders = orders.filter((o) => o.status === "draft");
    const cancelledOrders = orders.filter((o) => o.status === "cancelled");
    const primaryCurrency =
      orders[0]?.currency || menu[0]?.currency || "USD";
    const totalVolumeMinor = activeOrders
      .filter((o) => o.currency === primaryCurrency)
      .reduce((sum, o) => sum + o.totalMinor, 0);

    const activeMenuItems = menu.filter((item) => item.active !== false).length;
    const activeDevices = devices.filter((d) => !d.revokedAt).length;
    const revokedDevices = devices.length - activeDevices;

    return {
      totalOrders: orders.length,
      activeOrdersCount: activeOrders.length,
      draftCount: draftOrders.length,
      cancelledCount: cancelledOrders.length,
      primaryCurrency,
      totalVolumeLabel: formatMoney(totalVolumeMinor, primaryCurrency),
      activeMenuItems,
      totalMenuItems: menu.length,
      activeDevices,
      revokedDevices,
    };
  }, [orders, menu, devices]);

  const statusBars = useMemo(() => {
    const total = Math.max(metrics.totalOrders, 1);
    return [
      {
        key: "active",
        label: "Submitted / In Kitchen",
        count: metrics.activeOrdersCount,
        pct: Math.round((metrics.activeOrdersCount / total) * 100),
        tone: "lime",
      },
      {
        key: "draft",
        label: "Draft Orders",
        count: metrics.draftCount,
        pct: Math.round((metrics.draftCount / total) * 100),
        tone: "amber",
      },
      {
        key: "cancelled",
        label: "Cancelled",
        count: metrics.cancelledCount,
        pct: Math.round((metrics.cancelledCount / total) * 100),
        tone: "rose",
      },
    ];
  }, [metrics]);

  const handleOutletSwitch = async (id: string) => {
    if (id === context.outlet.id || switchingOutletId) return;
    setSwitchingOutletId(id);
    try {
      await onSwitchOutlet(id);
    } finally {
      setSwitchingOutletId(null);
    }
  };

  return (
    <div className="dash-root">
      {/* Hero Banner */}
      <section className="dash-hero">
        <div className="dash-hero-copy">
          <span className="dash-hero-eyebrow">ACTIVE OUTLET OVERVIEW</span>
          <h2>{context.outlet.name}</h2>
          <p>
            {canWrite
              ? "Connected to the primary outlet write authority. All kitchen commands, device pairings and menu updates sync in real time."
              : "Connected in read-only mode. Switch to the assigned authority server to edit orders, menu or devices."}
          </p>
        </div>
        <div className="dash-hero-actions">
          <button
            type="button"
            className="dash-btn-secondary"
            disabled={loading}
            onClick={() => void loadStats()}
          >
            <RefreshIcon size={15} />
            <span>{loading ? "Syncing…" : "Refresh Stats"}</span>
          </button>
          {canOrders && (
            <button
              type="button"
              className="dash-btn-primary"
              onClick={() => onNavigate("orders")}
            >
              <OrdersIcon size={15} />
              <span>Open Orders</span>
              <ArrowRightIcon size={14} />
            </button>
          )}
        </div>
      </section>

      {/* Primary KPI Grid */}
      <section className="dash-kpi-grid" aria-label="Outlet key statistics">
        <button
          type="button"
          className="dash-kpi-card dash-kpi-accent"
          onClick={() => canOrders && onNavigate("orders")}
          disabled={!canOrders}
        >
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Order Volume</span>
            <span className="dash-kpi-icon dash-icon-lime">
              <OrdersIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {canOrders ? metrics.totalVolumeLabel : "—"}
          </strong>
          <span className="dash-kpi-sub">
            {canOrders
              ? `${metrics.activeOrdersCount} active · ${metrics.draftCount} draft`
              : "No order read access"}
          </span>
        </button>

        <button
          type="button"
          className="dash-kpi-card"
          onClick={() =>
            canMenu
              ? onNavigate("menu")
              : canRouting && onNavigate("stations")
          }
          disabled={!canMenu && !canRouting}
        >
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Stations &amp; Menu</span>
            <span className="dash-kpi-icon dash-icon-teal">
              <UtensilsIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {canStations ? stations.length : "—"}
            <small> stations</small>
          </strong>
          <span className="dash-kpi-sub">
            {metrics.activeMenuItems} active of {metrics.totalMenuItems} menu
            items
          </span>
        </button>

        <button
          type="button"
          className="dash-kpi-card"
          onClick={() => canDevices && onNavigate("devices")}
          disabled={!canDevices}
        >
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">KDS Devices</span>
            <span className="dash-kpi-icon dash-icon-sky">
              <DevicesIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {canDevices ? metrics.activeDevices : "—"}
            <small> active</small>
          </strong>
          <span className="dash-kpi-sub">
            {canDevices
              ? `${devices.length} total${metrics.revokedDevices ? ` · ${metrics.revokedDevices} revoked` : ""}`
              : "Device access restricted"}
          </span>
        </button>

        <button
          type="button"
          className="dash-kpi-card"
          onClick={() =>
            canStaff
              ? onNavigate("staff")
              : canPrinting && onNavigate("printing")
          }
          disabled={!canStaff && !canPrinting}
        >
          <div className="dash-kpi-top">
            <span className="dash-kpi-label">Team &amp; Printers</span>
            <span className="dash-kpi-icon dash-icon-amber">
              <UsersIcon size={17} />
            </span>
          </div>
          <strong className="dash-kpi-value">
            {staffCount !== null ? staffCount : "—"}
            <small> staff</small>
          </strong>
          <span className="dash-kpi-sub">
            {printerCount !== null
              ? `${printerCount} station printer${printerCount === 1 ? "" : "s"}`
              : `${outlets.length || 1} outlet${outlets.length === 1 ? "" : "s"}`}
          </span>
        </button>
      </section>

      {/* Main 2-Column Analytics & Operations Split */}
      <section className="dash-split">
        {/* Left: Order Pipeline & Recent Orders */}
        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <p className="dash-card-eyebrow">ORDER PIPELINE</p>
              <h3>Status Breakdown &amp; Recent Activity</h3>
            </div>
            {canOrders && (
              <button
                type="button"
                className="dash-link-btn"
                onClick={() => onNavigate("orders")}
              >
                Manage orders <ArrowRightIcon size={13} />
              </button>
            )}
          </div>

          <div className="dash-bars">
            {statusBars.map((bar) => (
              <div className="dash-bar-row" key={bar.key}>
                <div className="dash-bar-meta">
                  <span>{bar.label}</span>
                  <strong>
                    {bar.count} <small>({bar.pct}%)</small>
                  </strong>
                </div>
                <div className="dash-bar-track">
                  <div
                    className={`dash-bar-fill dash-fill-${bar.tone}`}
                    style={{ width: `${bar.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="dash-divider" />

          <div className="dash-recent-head">
            <h4>Recent Outlet Orders</h4>
            <span>{orders.length} total</span>
          </div>

          {orders.length === 0 ? (
            <div className="dash-empty">
              <p>No orders recorded in this outlet yet.</p>
              {canOrders && (
                <button
                  type="button"
                  className="dash-btn-secondary"
                  onClick={() => onNavigate("orders")}
                >
                  Create first order
                </button>
              )}
            </div>
          ) : (
            <div className="dash-order-list">
              {orders.slice(0, 6).map((order) => (
                <div className="dash-order-row" key={order.id}>
                  <div className="dash-order-id">
                    <strong>#{order.id.slice(0, 8).toUpperCase()}</strong>
                    <small>v{order.version}</small>
                  </div>
                  <span
                    className={`dash-status-pill dash-pill-${order.status}`}
                  >
                    {order.status}
                  </span>
                  <strong className="dash-order-amt">
                    {formatMoney(order.totalMinor, order.currency)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Quick Actions, Stations & Outlet Switcher */}
        <div className="dash-right-col">
          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <p className="dash-card-eyebrow">QUICK ACTIONS</p>
                <h3>Jump to Operations</h3>
              </div>
            </div>

            <div className="dash-actions-grid">
              {canOrders && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("orders")}
                >
                  <span className="dash-kpi-icon dash-icon-lime">
                    <OrdersIcon size={16} />
                  </span>
                  <strong>Orders Console</strong>
                  <small>Drafts, submissions &amp; cancellations</small>
                </button>
              )}
              {canMenu && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("menu")}
                >
                  <span className="dash-kpi-icon dash-icon-teal">
                    <UtensilsIcon size={16} />
                  </span>
                  <strong>Menu Items</strong>
                  <small>Prices, currency &amp; routing</small>
                </button>
              )}
              {canRouting && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("stations")}
                >
                  <span className="dash-kpi-icon dash-icon-amber">
                    <FlameIcon size={16} />
                  </span>
                  <strong>Kitchen Stations</strong>
                  <small>Prep areas &amp; ticket routes</small>
                </button>
              )}
              {canStaff && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("staff")}
                >
                  <span className="dash-kpi-icon dash-icon-teal">
                    <UsersIcon size={16} />
                  </span>
                  <strong>Staff &amp; Roles</strong>
                  <small>Cooks, cashiers &amp; managers</small>
                </button>
              )}
              {canDevices && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("devices")}
                >
                  <span className="dash-kpi-icon dash-icon-sky">
                    <DevicesIcon size={16} />
                  </span>
                  <strong>KDS Displays</strong>
                  <small>Pair screens &amp; manage keys</small>
                </button>
              )}
              {canPrinting && (
                <button
                  type="button"
                  className="dash-action-tile"
                  onClick={() => onNavigate("printing")}
                >
                  <span className="dash-kpi-icon dash-icon-amber">
                    <PrinterIcon size={16} />
                  </span>
                  <strong>Station Printers</strong>
                  <small>Route tickets to printers</small>
                </button>
              )}
            </div>
          </div>

          <div className="dash-card">
            <div className="dash-card-head">
              <div>
                <p className="dash-card-eyebrow">KITCHEN TOPOLOGY</p>
                <h3>Stations &amp; Outlets</h3>
              </div>
            </div>

            <div className="dash-sub-block">
              <span className="dash-sub-label">Active Kitchen Stations</span>
              {stations.length === 0 ? (
                <p className="dash-muted-note">
                  No stations configured yet. Add stations in Outlets, Menu &amp;
                  Staff.
                </p>
              ) : (
                <div className="dash-chip-wrap">
                  {stations.map((station) => (
                    <span className="dash-station-chip" key={station.id}>
                      <span className="mgr-status-dot mgr-dot-online" />
                      {station.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {outlets.length > 0 && (
              <>
                <div className="dash-divider" />
                <div className="dash-sub-block">
                  <span className="dash-sub-label">
                    Switch Outlet ({outlets.length})
                  </span>
                  <div className="dash-outlet-list">
                    {outlets.map((outlet) => {
                      const isCurrent = outlet.id === context.outlet.id;
                      return (
                        <button
                          key={outlet.id}
                          type="button"
                          className={`dash-outlet-row ${isCurrent ? "dash-outlet-active" : ""}`}
                          disabled={isCurrent || switchingOutletId !== null}
                          onClick={() => void handleOutletSwitch(outlet.id)}
                        >
                          <span className="dash-outlet-row-left">
                            <BuildingIcon size={15} />
                            <span>{outlet.name}</span>
                          </span>
                          <small>
                            {isCurrent
                              ? "Active"
                              : switchingOutletId === outlet.id
                                ? "Switching…"
                                : "Switch"}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
