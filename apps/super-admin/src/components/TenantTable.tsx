import { useState } from "react";
import type { PlatformPricing, Tenant, TenantPlanUpdate } from "../types.js";

function calcBilledUsd(
  pricing: PlatformPricing,
  tier: "free" | "base",
  cycle: "monthly" | "yearly",
  extraUsers: number,
  extraScreens: number,
  extraOutlets: number,
) {
  if (tier === "free") return 0;
  const monthlyMinor =
    pricing.baseMonthlyMinor +
    extraUsers * pricing.addonUserMinor +
    extraScreens * pricing.addonScreenMinor +
    extraOutlets * pricing.addonOutletMinor;
  const totalMinor =
    cycle === "yearly" ? monthlyMinor * pricing.yearlyMonthsBilled : monthlyMinor;
  return Math.round(totalMinor / 100);
}

export function TenantTable({
  tenants,
  pricing,
  busy,
  onActivate,
  onUpdatePlan,
  emptyMessage,
}: {
  tenants: Tenant[];
  pricing: PlatformPricing;
  busy: boolean;
  onActivate: (tenant: Tenant) => void;
  onUpdatePlan: (tenant: Tenant, plan: TenantPlanUpdate) => Promise<void>;
  emptyMessage: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [planTier, setPlanTier] = useState<"free" | "base">("base");
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly">(
    "monthly",
  );
  const [extraUsers, setExtraUsers] = useState(0);
  const [extraScreens, setExtraScreens] = useState(0);
  const [extraOutlets, setExtraOutlets] = useState(0);

  function startEdit(tenant: Tenant) {
    setEditingId(tenant.id);
    setPlanTier(tenant.planTier === "free" ? "free" : "base");
    setBillingCycle(tenant.billingCycle === "yearly" ? "yearly" : "monthly");
    setExtraUsers(tenant.extraUsers ?? 0);
    setExtraScreens(tenant.extraScreens ?? 0);
    setExtraOutlets(tenant.extraOutlets ?? 0);
  }

  return tenants.length ? (
    <div className="platform-admin-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Tenant</th>
            <th>Plan &amp; Capacity</th>
            <th>Registered</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {tenants.map((tenant) => {
            const tier = tenant.planTier === "free" ? "free" : "base";
            const cycle =
              tenant.billingCycle === "yearly" ? "yearly" : "monthly";
            const priceUsd =
              tenant.billedPriceMinor !== undefined
                ? Math.round(tenant.billedPriceMinor / 100)
                : calcBilledUsd(
                    pricing,
                    tier,
                    cycle,
                    tenant.extraUsers ?? 0,
                    tenant.extraScreens ?? 0,
                    tenant.extraOutlets ?? 0,
                  );
            const isEditing = editingId === tenant.id;
            return (
              <tr key={tenant.id}>
                <td data-label="Tenant">
                  <strong>{tenant.name}</strong>
                  {(tenant.region || tenant.country) && (
                    <small>
                      {[tenant.region, tenant.country]
                        .filter(Boolean)
                        .join(", ")}
                    </small>
                  )}
                  {tenant.phone && <small>{tenant.phone}</small>}
                  <small>{tenant.id}</small>
                </td>
                <td data-label="Plan & Capacity">
                  {isEditing ? (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        minWidth: 230,
                      }}
                    >
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          gap: 6,
                        }}
                      >
                        <select
                          value={planTier}
                          onChange={(e) =>
                            setPlanTier(e.target.value as "free" | "base")
                          }
                        >
                          <option value="free">Free (Till only)</option>
                          <option value="base">Base (Full)</option>
                        </select>
                        <select
                          value={billingCycle}
                          disabled={planTier === "free"}
                          onChange={(e) =>
                            setBillingCycle(
                              e.target.value as "monthly" | "yearly",
                            )
                          }
                        >
                          <option value="monthly">Monthly</option>
                          <option value="yearly">Yearly</option>
                        </select>
                      </div>
                      {planTier === "base" && (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(3, 1fr)",
                            gap: 4,
                            fontSize: 11,
                          }}
                        >
                          <label>
                            +Users
                            <input
                              type="number"
                              min={0}
                              value={extraUsers}
                              onChange={(e) =>
                                setExtraUsers(
                                  Math.max(0, Number(e.target.value) || 0),
                                )
                              }
                            />
                          </label>
                          <label>
                            +Screens
                            <input
                              type="number"
                              min={0}
                              value={extraScreens}
                              onChange={(e) =>
                                setExtraScreens(
                                  Math.max(0, Number(e.target.value) || 0),
                                )
                              }
                            />
                          </label>
                          <label>
                            +Outlets
                            <input
                              type="number"
                              min={0}
                              value={extraOutlets}
                              onChange={(e) =>
                                setExtraOutlets(
                                  Math.max(0, Number(e.target.value) || 0),
                                )
                              }
                            />
                          </label>
                        </div>
                      )}
                      <div
                        style={{
                          display: "flex",
                          gap: 6,
                          alignItems: "center",
                        }}
                      >
                        <strong style={{ fontSize: 12 }}>
                          $
                          {calcBilledUsd(
                            pricing,
                            planTier,
                            billingCycle,
                            extraUsers,
                            extraScreens,
                            extraOutlets,
                          )}
                          /{billingCycle === "yearly" ? "yr" : "mo"}
                        </strong>
                        <button
                          type="button"
                          className="tenant-activate"
                          disabled={busy}
                          onClick={async () => {
                            await onUpdatePlan(tenant, {
                              planTier,
                              billingCycle:
                                planTier === "base" ? billingCycle : "monthly",
                              extraUsers: planTier === "base" ? extraUsers : 0,
                              extraScreens:
                                planTier === "base" ? extraScreens : 0,
                              extraOutlets:
                                planTier === "base" ? extraOutlets : 0,
                            });
                            setEditingId(null);
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="platform-admin-secondary"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <strong>
                        {tier === "free"
                          ? "Free · $0/mo"
                          : `Base (${cycle}) · $${priceUsd}/${cycle === "yearly" ? "yr" : "mo"}`}
                      </strong>
                      <small style={{ display: "block" }}>
                        Outlets: {tenant.usage?.outlets ?? tenant.outletCount}/
                        {tenant.limits?.maxOutlets ?? 1} · Users:{" "}
                        {tenant.usage?.users ?? tenant.userCount ?? 0}/
                        {tenant.limits?.maxUsers ?? (tier === "free" ? 1 : 2)} ·
                        Screens:{" "}
                        {tenant.usage?.screens ?? tenant.screenCount ?? 0}/
                        {tenant.limits?.maxScreens ?? (tier === "free" ? 1 : 2)}
                      </small>
                      <button
                        type="button"
                        className="platform-admin-secondary"
                        style={{
                          marginTop: 6,
                          padding: "4px 10px",
                          fontSize: 11,
                        }}
                        disabled={busy}
                        onClick={() => startEdit(tenant)}
                      >
                        Edit plan
                      </button>
                    </div>
                  )}
                </td>
                <td className="tenant-created" data-label="Registered">
                  {new Date(tenant.createdAt).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                </td>
                <td className="tenant-actions-cell" data-label="Status">
                  <span className={`tenant-status ${tenant.status}`}>
                    <span className="tenant-status-dot" aria-hidden="true" />
                    {tenant.status.replaceAll("_", " ")}
                  </span>
                  {tenant.status !== "active" && (
                    <button
                      className="tenant-activate"
                      type="button"
                      disabled={busy}
                      onClick={() => onActivate(tenant)}
                    >
                      Confirm and activate
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : (
    <div className="platform-admin-empty-state">
      <span className="platform-admin-empty-icon" aria-hidden="true">
        K
      </span>
      <strong>{emptyMessage}</strong>
      <span>Tenant workspaces will appear here once they are registered.</span>
    </div>
  );
}
