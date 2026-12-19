import { useEffect, useState } from "react";
import {
  computeTenantEntitlements,
  PLAN_PRICING,
  type BillingCycle,
  type PlatformPricing,
  type PlanTier,
  type TenantEntitlements,
} from "@kdsfac/contracts";
import { PasswordInput } from "../components/PasswordInput.js";

interface Registration {
  tenant: {
    id: string;
    name: string;
    country: string;
    region: string | null;
    phone: string | null;
  };
  outlet: { id: string; name: string };
  owner: { id: string; email: string };
  status: "active" | "pending_payment";
  entitlements?: TenantEntitlements;
}

export function RegisterPage() {
  const [tenantName, setTenantName] = useState(""),
    [outletName, setOutletName] = useState("Main Outlet"),
    [country, setCountry] = useState(""),
    [region, setRegion] = useState(""),
    [phone, setPhone] = useState(""),
    [ownerEmail, setOwnerEmail] = useState(""),
    [ownerPassword, setOwnerPassword] = useState(""),
    [planTier, setPlanTier] = useState<PlanTier>("free"),
    [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly"),
    [pricing, setPricing] = useState<PlatformPricing>({
      baseMonthlyMinor: PLAN_PRICING.baseMonthlyMinor,
      addonUserMinor: PLAN_PRICING.addonUserMinor,
      addonScreenMinor: PLAN_PRICING.addonScreenMinor,
      addonOutletMinor: PLAN_PRICING.addonOutletMinor,
      yearlyMonthsBilled: PLAN_PRICING.yearlyMonthsBilled,
    }),
    [extraUsers, setExtraUsers] = useState(0),
    [extraScreens, setExtraScreens] = useState(0),
    [extraOutlets, setExtraOutlets] = useState(0),
    [registration, setRegistration] = useState<Registration | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/v1/public/pricing")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.baseMonthlyMinor === "number") {
          setPricing(data as PlatformPricing);
        }
      })
      .catch(() => {});
  }, []);

  const planPreview = computeTenantEntitlements(
    {
      planTier,
      billingCycle,
      extraUsers,
      extraScreens,
      extraOutlets,
    },
    undefined,
    pricing,
  );
  const mult = billingCycle === "yearly" ? pricing.yearlyMonthsBilled : 1;
  const suffix = billingCycle === "yearly" ? "/yr" : "/mo";
  const savedMonths = Math.max(0, 12 - pricing.yearlyMonthsBilled);

  async function submit(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/public/tenant-registrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantName,
          outletName,
          country,
          region: region.trim() || undefined,
          phone: phone.trim() || undefined,
          ownerEmail,
          ownerPassword,
          planTier,
          billingCycle: planTier === "base" ? billingCycle : "monthly",
          extraUsers: planTier === "base" ? extraUsers : 0,
          extraScreens: planTier === "base" ? extraScreens : 0,
          extraOutlets: planTier === "base" ? extraOutlets : 0,
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result?.error?.message ?? "Tenant registration could not be saved",
        );
      setRegistration(result as Registration);
      setOwnerPassword("");
      setMessage(
        result?.status === "active"
          ? "Free workspace activated! You can sign in right away."
          : "Registration received and awaiting payment activation.",
      );
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header>
        <div className="brand">
          K<span>→</span>F <small>KDSFAC</small>
        </div>
        <a className="portal-link" href="/">
          Manager sign in
        </a>
      </header>
      <section className="intro">
        <p className="eyebrow">TENANT ONBOARDING</p>
        <h1>
          Register your
          <br />
          <span>KDSFAC workspace.</span>
        </h1>
        <p>Register your business and create its first outlet owner account.</p>
      </section>
      {registration ? (
        <section className="registration-result">
          <p className="eyebrow">
            {registration.status === "active"
              ? "WORKSPACE READY"
              : "PAYMENT ACTIVATION PENDING"}
          </p>
          <h2>{registration.tenant.name} is registered</h2>
          <p>
            {registration.status === "active"
              ? "Your Free Order Till workspace is active immediately. Sign in with your email and password to set up your menu and start taking orders."
              : "This Base workspace is locked until payment is confirmed and a Super Admin activates it. Email notifications have been queued for the owner and Super Admin team."}
          </p>
          <dl>
            <div>
              <dt>Tenant ID</dt>
              <dd>{registration.tenant.id}</dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>
                {[registration.tenant.region, registration.tenant.country]
                  .filter(Boolean)
                  .join(", ")}
              </dd>
            </div>
            {registration.tenant.phone && (
              <div>
                <dt>Contact phone</dt>
                <dd>{registration.tenant.phone}</dd>
              </div>
            )}
            <div>
              <dt>Initial outlet ID</dt>
              <dd>{registration.outlet.id}</dd>
            </div>
            <div>
              <dt>Owner email</dt>
              <dd>{registration.owner.email}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                {registration.status === "active"
                  ? "Active (Free · Order Till Only)"
                  : `Awaiting payment activation ($${((registration.entitlements?.monthlyPriceMinor ?? 1000) / 100).toFixed(0)}/mo)`}
              </dd>
            </div>
          </dl>
          {registration.status === "active" && (
            <p style={{ marginTop: 18 }}>
              <a className="portal-link" href="/">
                Sign in to your workspace →
              </a>
            </p>
          )}
          <p className="muted">
            The owner can sign in with their email and password after
            activation. Their workspace and access are assigned automatically.
          </p>
        </section>
      ) : (
        <section className="registration-page">
          <div className="registration-copy">
            <h2>Start your tenant account</h2>
            <p className="muted">
              Your account remains pending until payment is confirmed. After
              activation, sign in with email and password to open your
              workspace.
            </p>
          </div>
          <form onSubmit={(event) => void submit(event)}>
            <label>
              Business / tenant name
              <input
                value={tenantName}
                onChange={(event) => setTenantName(event.target.value)}
                maxLength={100}
                autoComplete="organization"
                required
              />
            </label>
            <label>
              Default outlet name{" "}
              <span className="optional-label">CAN BE CHANGED LATER</span>
              <input
                value={outletName}
                onChange={(event) => setOutletName(event.target.value)}
                placeholder="Main Outlet"
                maxLength={100}
              />
            </label>
            <label>
              Country
              <input
                value={country}
                onChange={(event) => setCountry(event.target.value)}
                maxLength={100}
                autoComplete="country-name"
                required
              />
            </label>
            <label>
              Region / state / province{" "}
              <span className="optional-label">OPTIONAL</span>
              <input
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                maxLength={100}
                autoComplete="address-level1"
              />
            </label>
            <label>
              Business contact phone{" "}
              <span className="optional-label">OPTIONAL</span>
              <input
                type="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                autoComplete="tel"
                placeholder="+263771234567"
                pattern="^\+[1-9][0-9]{7,14}$"
                title="Use international format, for example +263771234567"
              />
            </label>
            <label>
              Owner / manager email
              <input
                type="email"
                value={ownerEmail}
                onChange={(event) => setOwnerEmail(event.target.value)}
                autoComplete="email"
                maxLength={254}
                placeholder="owner@business.com"
                required
              />
            </label>
            <div className="password-field-group">
              <label htmlFor="owner-password">Password</label>
              <PasswordInput
                id="owner-password"
                value={ownerPassword}
                onChange={(event) => setOwnerPassword(event.target.value)}
                autoComplete="new-password"
                minLength={12}
                maxLength={256}
                placeholder="Create a password (12+ characters)"
                required
              />
            </div>
            <div className="cfg-subbox">
              <div className="cfg-subbox-head">
                <strong>Choose Your Plan</strong>
                <div className="profit-periods">
                  <button
                    type="button"
                    className={`profit-period-btn ${billingCycle === "monthly" ? "profit-period-active" : ""}`}
                    onClick={() => setBillingCycle("monthly")}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    className={`profit-period-btn ${billingCycle === "yearly" ? "profit-period-active" : ""}`}
                    onClick={() => setBillingCycle("yearly")}
                  >
                    Yearly{savedMonths > 0 ? ` (${savedMonths}mo free)` : ""}
                  </button>
                </div>
              </div>
              <div className="plan-tier-cards">
                <button
                  type="button"
                  className={`plan-tier-option ${planTier === "free" ? "plan-tier-active" : ""}`}
                  onClick={() => setPlanTier("free")}
                >
                  <div className="plan-tier-head">
                    <strong>Free</strong>
                    <span>$0</span>
                  </div>
                  <small>
                    1 outlet · 1 user · 1 device (Order Till only) · Menu &amp;
                    sales
                  </small>
                </button>
                <button
                  type="button"
                  className={`plan-tier-option ${planTier === "base" ? "plan-tier-active" : ""}`}
                  onClick={() => setPlanTier("base")}
                >
                  <div className="plan-tier-head">
                    <strong>Base</strong>
                    <span>
                      ${((pricing.baseMonthlyMinor * mult) / 100).toFixed(0)}
                      {suffix}
                    </span>
                  </div>
                  <small>
                    1 outlet · 2 users · 2 screens · Full Manager (KDS,
                    Stations, Inventory, Staff, Profit)
                  </small>
                </button>
              </div>
              {planTier === "base" && (
                <div className="plan-addons" style={{ marginTop: 12 }}>
                  <div className="plan-addon-row">
                    <div>
                      <strong>Extra Users</strong>
                      <small>
                        +${((pricing.addonUserMinor * mult) / 100).toFixed(0)}
                        {suffix} each
                      </small>
                    </div>
                    <div className="plan-stepper">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setExtraUsers((n) => Math.max(0, n - 1))}
                      >
                        −
                      </button>
                      <span>{extraUsers}</span>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setExtraUsers((n) => n + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="plan-addon-row">
                    <div>
                      <strong>Extra Screens</strong>
                      <small>
                        +${((pricing.addonScreenMinor * mult) / 100).toFixed(0)}
                        {suffix} each
                      </small>
                    </div>
                    <div className="plan-stepper">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          setExtraScreens((n) => Math.max(0, n - 1))
                        }
                      >
                        −
                      </button>
                      <span>{extraScreens}</span>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setExtraScreens((n) => n + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="plan-addon-row">
                    <div>
                      <strong>Extra Outlets</strong>
                      <small>
                        +${((pricing.addonOutletMinor * mult) / 100).toFixed(0)}
                        {suffix} each
                      </small>
                    </div>
                    <div className="plan-stepper">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          setExtraOutlets((n) => Math.max(0, n - 1))
                        }
                      >
                        −
                      </button>
                      <span>{extraOutlets}</span>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setExtraOutlets((n) => n + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div className="plan-summary-box" style={{ marginTop: 12 }}>
                <div>
                  <strong>Selected Capacity</strong>
                  <small>
                    {planPreview.limits.maxOutlets} outlet(s) ·{" "}
                    {planPreview.limits.maxUsers} user(s) ·{" "}
                    {planPreview.limits.maxScreens} screen(s)
                  </small>
                </div>
                <span className="plan-summary-price">
                  ${(planPreview.billedPriceMinor / 100).toFixed(0)}
                  {planTier === "free" ? "/mo" : suffix}
                </span>
              </div>
            </div>
            <p className="muted signin-help">
              {planTier === "free"
                ? "Free workspaces activate immediately with 1 Order Till device and menu setup."
                : "Base workspaces activate once payment is confirmed by a Super Admin."}
            </p>
            <button disabled={busy}>
              {busy
                ? "Submitting…"
                : planTier === "free"
                  ? "Create free workspace"
                  : `Register Base workspace ($${(planPreview.billedPriceMinor / 100).toFixed(0)}${suffix})`}
            </button>
          </form>
        </section>
      )}
      <p className="status" role="status">
        {message}
      </p>
      <footer>
        <span>Independent by design.</span>
        <span>Payment required before manager access.</span>
      </footer>
    </main>
  );
}
