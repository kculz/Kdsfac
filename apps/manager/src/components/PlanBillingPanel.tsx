import { useState } from "react";
import {
  type BillingCycle,
  type TenantEntitlements,
} from "@kdsfac/contracts";
import { BuildingIcon, DevicesIcon, UsersIcon, ZapIcon } from "./Icons.js";

function usd(minor: number) {
  return `$${(minor / 100).toFixed(0)}`;
}

export function PlanBillingPanel({
  entitlements,
  tenantId,
}: {
  entitlements: TenantEntitlements;
  tenantId: string;
}) {
  const [viewCycle, setViewCycle] = useState<BillingCycle>(
    entitlements.billingCycle,
  );
  const [copied, setCopied] = useState(false);

  const p = entitlements.pricing;
  const mult = viewCycle === "yearly" ? p.yearlyMonthsBilled : 1;
  const suffix = viewCycle === "yearly" ? "/yr" : "/mo";
  const savedMonths = Math.max(0, 12 - p.yearlyMonthsBilled);

  const meters = [
    {
      label: "Outlets",
      used: entitlements.usage.outlets,
      max: entitlements.limits.maxOutlets,
      addon: `+${usd(p.addonOutletMinor * mult)}${suffix} each`,
      icon: <BuildingIcon size={16} />,
      tone: "lime",
    },
    {
      label: "Users",
      used: entitlements.usage.users,
      max: entitlements.limits.maxUsers,
      addon: `+${usd(p.addonUserMinor * mult)}${suffix} each`,
      icon: <UsersIcon size={16} />,
      tone: "teal",
    },
    {
      label: "Screens / Devices",
      used: entitlements.usage.screens,
      max: entitlements.limits.maxScreens,
      addon: `+${usd(p.addonScreenMinor * mult)}${suffix} each`,
      icon: <DevicesIcon size={16} />,
      tone: "sky",
    },
  ];

  const handleCopyDetails = async () => {
    const summary = `KDSFAC Upgrade Request | Tenant ID: ${tenantId} | Current Plan: ${entitlements.planTier.toUpperCase()} (${entitlements.billingCycle}) | Preferred Billing: ${viewCycle.toUpperCase()}`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="dash-root">
      <section className="dash-hero">
        <div className="dash-hero-copy">
          <span className="dash-hero-eyebrow">YOUR SUBSCRIPTION &amp; CAPACITY</span>
          <h2>
            {entitlements.planTier === "free"
              ? "Free Plan · Order Till Only"
              : `Base Plan · ${entitlements.billingCycle === "yearly" ? "Yearly" : "Monthly"}`}
          </h2>
          <p>
            {entitlements.planTier === "free"
              ? "Your workspace is on the Free tier (1 outlet, 1 user, 1 Order Till device, and menu setup). Upgrade to Base to unlock KDS displays, stations, inventory, staff management, printing and profit reports."
              : `Active capacity: ${entitlements.limits.maxOutlets} outlet(s), ${entitlements.limits.maxUsers} user(s), and ${entitlements.limits.maxScreens} screen(s) with full Manager access.`}
          </p>
        </div>
        <div className="plan-price-badge">
          <strong>{usd(entitlements.billedPriceMinor)}</strong>
          <span>
            / {entitlements.billingCycle === "yearly" ? "year" : "month"}
          </span>
        </div>
      </section>

      <section className="plan-meters-grid">
        {meters.map((m) => {
          const pct = Math.min(
            100,
            Math.round((m.used / Math.max(m.max, 1)) * 100),
          );
          const full = m.used >= m.max;
          return (
            <div className="dash-card" key={m.label}>
              <div className="dash-kpi-top">
                <span className="dash-kpi-label">{m.label}</span>
                <span className={`dash-kpi-icon dash-icon-${m.tone}`}>
                  {m.icon}
                </span>
              </div>
              <div className="plan-meter-nums">
                <strong>
                  {m.used} <small>/ {m.max}</small>
                </strong>
                <span
                  className={`cfg-pill ${full ? "cfg-pill-warn" : "cfg-pill-lime"}`}
                >
                  {full ? "At limit" : `${m.max - m.used} available`}
                </span>
              </div>
              <div className="dash-bar-track">
                <div
                  className={`dash-bar-fill ${full ? "dash-fill-amber" : "dash-fill-lime"}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <small className="dash-kpi-sub">Add-on rate: {m.addon}</small>
            </div>
          );
        })}
      </section>

      <section className="dash-split">
        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <p className="dash-card-eyebrow">HOW TO UPGRADE OR ADD CAPACITY</p>
              <h3>Upgrade &amp; Add-On Guide</h3>
            </div>
            <div className="profit-periods" role="tablist" aria-label="Billing cycle">
              <button
                type="button"
                role="tab"
                aria-selected={viewCycle === "monthly"}
                className={`profit-period-btn ${viewCycle === "monthly" ? "profit-period-active" : ""}`}
                onClick={() => setViewCycle("monthly")}
              >
                Monthly
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewCycle === "yearly"}
                className={`profit-period-btn ${viewCycle === "yearly" ? "profit-period-active" : ""}`}
                onClick={() => setViewCycle("yearly")}
              >
                Yearly{savedMonths > 0 ? ` (${savedMonths}mo free)` : ""}
              </button>
            </div>
          </div>

          <div className="dash-order-list">
            <div className="dash-order-row">
              <div>
                <strong>Base Plan (Full Manager + KDS)</strong>
                <small style={{ display: "block", color: "#82968d" }}>
                  Includes 1 outlet, 2 users, 2 screens &amp; all features
                </small>
              </div>
              <strong style={{ color: "#b9ee6a" }}>
                {usd(p.baseMonthlyMinor * mult)}
                {suffix}
              </strong>
            </div>
            <div className="dash-order-row">
              <div>
                <strong>Extra User Add-On</strong>
                <small style={{ display: "block", color: "#82968d" }}>
                  Add cooks, cashiers or branch managers
                </small>
              </div>
              <strong>
                +{usd(p.addonUserMinor * mult)}
                {suffix}
              </strong>
            </div>
            <div className="dash-order-row">
              <div>
                <strong>Extra Screen / Device Add-On</strong>
                <small style={{ display: "block", color: "#82968d" }}>
                  Add more KDS kitchen displays or order tills
                </small>
              </div>
              <strong>
                +{usd(p.addonScreenMinor * mult)}
                {suffix}
              </strong>
            </div>
            <div className="dash-order-row">
              <div>
                <strong>Extra Outlet Add-On</strong>
                <small style={{ display: "block", color: "#82968d" }}>
                  Expand with independent branches &amp; menus
                </small>
              </div>
              <strong>
                +{usd(p.addonOutletMinor * mult)}
                {suffix}
              </strong>
            </div>
          </div>

          <div className="dash-divider" />

          <div className="cfg-subbox" style={{ margin: 0 }}>
            <div className="cfg-subbox-head">
              <strong>Steps to Upgrade</strong>
              <small>Activated by KDSFAC Super Admin</small>
            </div>
            <ol
              style={{
                margin: "0 0 12px",
                paddingLeft: 18,
                color: "#b4c6be",
                fontSize: 13,
                lineHeight: 1.65,
              }}
            >
              <li>
                Decide whether you want <strong>Monthly</strong> or{" "}
                <strong>Yearly</strong> billing and any extra Users, Screens, or
                Outlets.
              </li>
              <li>
                Share your Tenant ID (<code>{tenantId.slice(0, 8)}…</code>) and
                upgrade selection with KDSFAC Billing / Super Admin.
              </li>
              <li>
                Once payment is confirmed, your upgraded plan and capacity
                unlock immediately on your next sync.
              </li>
            </ol>
            <button
              type="button"
              className="dash-btn-primary"
              onClick={() => void handleCopyDetails()}
            >
              <ZapIcon size={14} />
              <span>
                {copied
                  ? "Copied upgrade details!"
                  : "Copy Tenant ID & Upgrade Request"}
              </span>
            </button>
          </div>
        </div>

        <div className="dash-card">
          <div className="dash-card-head">
            <div>
              <p className="dash-card-eyebrow">INCLUDED FEATURES</p>
              <h3>What Your Plan Unlocks</h3>
            </div>
          </div>

          <div className="dash-order-list">
            {[
              ["Order Till & Sales", entitlements.features.orders],
              ["Menu Items, Extras & Prep Times", entitlements.features.menu],
              [
                "Kitchen Displays & Stations Setup",
                entitlements.features.stations,
              ],
              [
                "Inventory & Recipe Stock Deduction",
                entitlements.features.inventory,
              ],
              ["Staff, Roles, Outlets & Salaries", entitlements.features.staff],
              [
                "Profit & Sales Analytics (COGS + Payroll)",
                entitlements.features.profit,
              ],
              ["Station Ticket Printing", entitlements.features.printing],
            ].map(([label, enabled]) => (
              <div className="dash-order-row" key={String(label)}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <ZapIcon size={14} />
                  <strong>{label}</strong>
                </span>
                <span
                  className={`cfg-pill ${enabled ? "cfg-pill-lime" : "cfg-pill-muted"}`}
                >
                  {enabled ? "Included" : "Base Plan"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
