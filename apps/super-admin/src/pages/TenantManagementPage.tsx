import { useState } from "react";
import { TenantCreationForm } from "../components/TenantCreationForm.js";
import { TenantTable } from "../components/TenantTable.js";
import { PricingSettingsCard } from "../components/PricingSettingsCard.js";
import type { PlatformPricing, Tenant, TenantPlanUpdate } from "../types.js";

export function TenantManagementPage({
  tenants,
  pricing,
  busy,
  tenantName,
  outletName,
  ownerEmail,
  ownerPassword,
  onRefresh,
  onActivate,
  onUpdatePlan,
  onSavePricing,
  onTenantNameChange,
  onOutletNameChange,
  onOwnerEmailChange,
  onOwnerPasswordChange,
  onCreateTenant,
}: {
  tenants: Tenant[];
  pricing: PlatformPricing;
  busy: boolean;
  tenantName: string;
  outletName: string;
  ownerEmail: string;
  ownerPassword: string;
  onRefresh: () => void;
  onActivate: (tenant: Tenant) => void;
  onUpdatePlan: (tenant: Tenant, plan: TenantPlanUpdate) => Promise<void>;
  onSavePricing: (pricing: PlatformPricing) => Promise<void>;
  onTenantNameChange: (value: string) => void;
  onOutletNameChange: (value: string) => void;
  onOwnerEmailChange: (value: string) => void;
  onOwnerPasswordChange: (value: string) => void;
  onCreateTenant: (event: React.SubmitEvent) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "review">("all");
  const activeCount = tenants.filter(
    (tenant) => tenant.status === "active",
  ).length;
  const reviewCount = tenants.length - activeCount;
  const outletCount = tenants.reduce(
    (count, tenant) => count + tenant.outletCount,
    0,
  );
  const normalizedQuery = query.trim().toLowerCase();
  const visibleTenants = tenants.filter((tenant) => {
    const matchesStatus =
      filter === "all" ||
      (filter === "active"
        ? tenant.status === "active"
        : tenant.status !== "active");
    const matchesQuery =
      !normalizedQuery ||
      [tenant.name, tenant.country, tenant.region, tenant.phone, tenant.id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    return matchesStatus && matchesQuery;
  });

  return (
    <>
      <header className="platform-admin-heading" id="overview">
        <div>
          <span className="platform-admin-eyebrow">NETWORK OVERVIEW</span>
          <h1>Tenant operations</h1>
          <p>Review registrations and keep every KDSFAC workspace moving.</p>
        </div>
        <div className="platform-admin-heading-actions">
          <button
            type="button"
            className="platform-admin-secondary"
            onClick={onRefresh}
            disabled={busy}
          >
            <span aria-hidden="true">↻</span>
            Refresh list
          </button>
          <a className="platform-admin-primary" href="#create-tenant">
            <span aria-hidden="true">+</span>
            New tenant
          </a>
        </div>
      </header>
      <section className="platform-admin-metrics" aria-label="Tenant summary">
        <article className="platform-admin-metric">
          <div className="platform-admin-metric-heading">
            <span>Total tenants</span>
            <span className="platform-admin-metric-icon">ALL</span>
          </div>
          <strong>{tenants.length}</strong>
          <small>Registered workspaces</small>
        </article>
        <article className="platform-admin-metric metric-active">
          <div className="platform-admin-metric-heading">
            <span>Active</span>
            <span className="platform-admin-metric-icon">ON</span>
          </div>
          <strong>{activeCount}</strong>
          <small>Ready for operations</small>
        </article>
        <article className="platform-admin-metric metric-review">
          <div className="platform-admin-metric-heading">
            <span>Needs review</span>
            <span className="platform-admin-metric-icon">!</span>
          </div>
          <strong>{reviewCount}</strong>
          <small>Payment or activation pending</small>
        </article>
        <article className="platform-admin-metric">
          <div className="platform-admin-metric-heading">
            <span>Outlets</span>
            <span className="platform-admin-metric-icon">LOC</span>
          </div>
          <strong>{outletCount}</strong>
          <small>Across all tenants</small>
        </article>
      </section>
      {reviewCount > 0 && (
        <aside className="platform-admin-notice">
          <span className="platform-admin-notice-mark" aria-hidden="true">
            !
          </span>
          <div>
            <strong>Payment checks are currently manual</strong>
            <p>
              Confirm payment outside KDSFAC before activating a tenant with a
              pending or failed payment. Payment-provider automation is not
              configured yet.
            </p>
          </div>
        </aside>
      )}
      <div className="platform-admin-grid">
        <section
          className="platform-admin-card platform-admin-tenants"
          id="tenants"
        >
          <div className="platform-admin-card-heading">
            <div>
              <span className="platform-admin-eyebrow">
                WORKSPACE DIRECTORY
              </span>
              <h2>All tenants</h2>
              <p>Search, review status and manage tenant access.</p>
            </div>
            <span className="platform-admin-count">
              {visibleTenants.length}
            </span>
          </div>
          <div className="platform-admin-tenant-tools">
            <div
              className="platform-admin-filters"
              role="group"
              aria-label="Filter tenants"
            >
              <button
                type="button"
                aria-pressed={filter === "all"}
                className={filter === "all" ? "is-selected" : ""}
                onClick={() => setFilter("all")}
              >
                All <span>{tenants.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={filter === "review"}
                className={filter === "review" ? "is-selected" : ""}
                onClick={() => setFilter("review")}
              >
                Needs review <span>{reviewCount}</span>
              </button>
              <button
                type="button"
                aria-pressed={filter === "active"}
                className={filter === "active" ? "is-selected" : ""}
                onClick={() => setFilter("active")}
              >
                Active <span>{activeCount}</span>
              </button>
            </div>
            <label className="platform-admin-search">
              <span className="visually-hidden">Search tenants</span>
              <span className="platform-admin-search-icon" aria-hidden="true">
                ⌕
              </span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search tenants"
              />
            </label>
          </div>
          <TenantTable
            tenants={visibleTenants}
            pricing={pricing}
            busy={busy}
            onActivate={onActivate}
            onUpdatePlan={onUpdatePlan}
            emptyMessage={
              tenants.length
                ? "No tenants match this search or filter."
                : "No tenant workspaces yet. Create the first one to get started."
            }
          />
        </section>
        <div id="create-tenant" className="platform-admin-create-anchor">
          <PricingSettingsCard
        pricing={pricing}
        busy={busy}
        onSave={onSavePricing}
      />
      <TenantCreationForm
            busy={busy}
            tenantName={tenantName}
            outletName={outletName}
            ownerEmail={ownerEmail}
            ownerPassword={ownerPassword}
            onTenantNameChange={onTenantNameChange}
            onOutletNameChange={onOutletNameChange}
            onOwnerEmailChange={onOwnerEmailChange}
            onOwnerPasswordChange={onOwnerPasswordChange}
            onSubmit={onCreateTenant}
          />
        </div>
      </div>
    </>
  );
}
