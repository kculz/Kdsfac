import { useEffect, useState } from "react";
import type { PlatformPricing } from "../types.js";

export function PricingSettingsCard({
  pricing,
  busy,
  onSave,
}: {
  pricing: PlatformPricing;
  busy: boolean;
  onSave: (next: PlatformPricing) => Promise<void>;
}) {
  const [baseUsd, setBaseUsd] = useState(
    String(Math.round(pricing.baseMonthlyMinor / 100)),
  );
  const [userUsd, setUserUsd] = useState(
    String(Math.round(pricing.addonUserMinor / 100)),
  );
  const [screenUsd, setScreenUsd] = useState(
    String(Math.round(pricing.addonScreenMinor / 100)),
  );
  const [outletUsd, setOutletUsd] = useState(
    String(Math.round(pricing.addonOutletMinor / 100)),
  );
  const [yearlyMonths, setYearlyMonths] = useState(
    String(pricing.yearlyMonthsBilled),
  );

  useEffect(() => {
    setBaseUsd(String(Math.round(pricing.baseMonthlyMinor / 100)));
    setUserUsd(String(Math.round(pricing.addonUserMinor / 100)));
    setScreenUsd(String(Math.round(pricing.addonScreenMinor / 100)));
    setOutletUsd(String(Math.round(pricing.addonOutletMinor / 100)));
    setYearlyMonths(String(pricing.yearlyMonthsBilled));
  }, [pricing]);

  const baseNum = Math.max(0, Number(baseUsd) || 0);
  const userNum = Math.max(0, Number(userUsd) || 0);
  const screenNum = Math.max(0, Number(screenUsd) || 0);
  const outletNum = Math.max(0, Number(outletUsd) || 0);
  const ym = Math.min(12, Math.max(1, Math.round(Number(yearlyMonths) || 10)));

  return (
    <section
      className="platform-admin-card"
      id="pricing-settings"
      style={{ marginTop: 24 }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <span className="platform-admin-eyebrow">PLATFORM PRICING</span>
          <h2 style={{ margin: "4px 0 0" }}>Capacity Pricing &amp; Yearly Billing</h2>
        </div>
        <small style={{ opacity: 0.75 }}>
          Yearly charges {ym} months/yr ({Math.max(0, 12 - ym)} months free) ·
          Base: ${baseNum}/mo (${baseNum * ym}/yr)
        </small>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave({
            baseMonthlyMinor: Math.round(baseNum * 100),
            addonUserMinor: Math.round(userNum * 100),
            addonScreenMinor: Math.round(screenNum * 100),
            addonOutletMinor: Math.round(outletNum * 100),
            yearlyMonthsBilled: ym,
          });
        }}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: 12,
          alignItems: "end",
        }}
      >
        <label>
          Base Plan ($/mo)
          <input
            type="number"
            min={0}
            step="1"
            value={baseUsd}
            onChange={(e) => setBaseUsd(e.target.value)}
            required
          />
        </label>
        <label>
          Extra User ($/mo)
          <input
            type="number"
            min={0}
            step="1"
            value={userUsd}
            onChange={(e) => setUserUsd(e.target.value)}
            required
          />
        </label>
        <label>
          Extra Screen ($/mo)
          <input
            type="number"
            min={0}
            step="1"
            value={screenUsd}
            onChange={(e) => setScreenUsd(e.target.value)}
            required
          />
        </label>
        <label>
          Extra Outlet ($/mo)
          <input
            type="number"
            min={0}
            step="1"
            value={outletUsd}
            onChange={(e) => setOutletUsd(e.target.value)}
            required
          />
        </label>
        <label>
          Yearly Months Billed (1–12)
          <input
            type="number"
            min={1}
            max={12}
            step="1"
            value={yearlyMonths}
            onChange={(e) => setYearlyMonths(e.target.value)}
            required
          />
        </label>
        <button className="platform-admin-primary" disabled={busy}>
          {busy ? "Saving…" : "Save pricing"}
        </button>
      </form>
    </section>
  );
}
