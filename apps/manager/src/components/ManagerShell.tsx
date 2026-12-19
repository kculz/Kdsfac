import { useState, type ReactNode } from "react";
import {
  BoxIcon,
  BuildingIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DashboardIcon,
  DevicesIcon,
  FlameIcon,
  LogoutIcon,
  MenuIcon,
  OrdersIcon,
  PrinterIcon,
  RefreshIcon,
  TrendingUpIcon,
  UsersIcon,
  UtensilsIcon,
  ZapIcon,
} from "./Icons.js";

export type ManagerSection =
  | "dashboard"
  | "plan"
  | "orders"
  | "profit"
  | "menu"
  | "inventory"
  | "stations"
  | "outlets"
  | "staff"
  | "devices"
  | "printing";

export type NavGroupName =
  | "Overview"
  | "Operations"
  | "Configuration"
  | "Devices & Hardware";

export interface NavItemConfig {
  id: ManagerSection;
  label: string;
  group: NavGroupName;
  visible: boolean;
}

const SECTION_META: Record<
  ManagerSection,
  { title: string; subtitle: string }
> = {
  dashboard: {
    title: "Operations Dashboard",
    subtitle: "Live kitchen performance, order flow and outlet readiness.",
  },
  plan: {
    title: "Plan & Capacity",
    subtitle:
      "Review your current tier, live outlet/user/screen usage and capacity add-on pricing.",
  },
  orders: {
    title: "Orders & Kitchen Flow",
    subtitle: "Create drafts, submit tickets to stations and monitor status.",
  },
  profit: {
    title: "Profit & Sales",
    subtitle:
      "Track revenue, Cost of Goods Sold (COGS), employee salaries and net profit.",
  },
  menu: {
    title: "Menu Items & Extras",
    subtitle:
      "Manage menu prices, prep time ranges, priced extras/toppings and optional recipe links.",
  },
  inventory: {
    title: "Inventory & Recipes Stock",
    subtitle:
      "Optional ingredient stock tracking that auto-deducts when recipe-linked items are ordered.",
  },
  stations: {
    title: "Kitchen Stations",
    subtitle: "Configure preparation stations for kitchen routing and displays.",
  },
  outlets: {
    title: "Outlets",
    subtitle: "Create new branches and switch between your active outlets.",
  },
  staff: {
    title: "Users, Roles & Salaries",
    subtitle:
      "Manage staff accounts, assign roles and outlets, and configure monthly salaries.",
  },
  devices: {
    title: "KDS Devices & Pairing",
    subtitle:
      "Manage KDS displays independently — pair screens, issue keys, assign stations and revoke access.",
  },
  printing: {
    title: "Station Printing",
    subtitle: "Configure receipt and kitchen ticket printers per station.",
  },
};

function SectionIcon({ id, size = 18 }: { id: ManagerSection; size?: number }) {
  switch (id) {
    case "dashboard":
      return <DashboardIcon size={size} />;
    case "plan":
      return <ZapIcon size={size} />;
    case "orders":
      return <OrdersIcon size={size} />;
    case "profit":
      return <TrendingUpIcon size={size} />;
    case "menu":
      return <UtensilsIcon size={size} />;
    case "inventory":
      return <BoxIcon size={size} />;
    case "stations":
      return <FlameIcon size={size} />;
    case "outlets":
      return <BuildingIcon size={size} />;
    case "staff":
      return <UsersIcon size={size} />;
    case "devices":
      return <DevicesIcon size={size} />;
    case "printing":
      return <PrinterIcon size={size} />;
  }
}

export function ManagerShell({
  activeSection,
  onSelectSection,
  navItems,
  outletName,
  canWrite,
  busy,
  message,
  onRefresh,
  onLogout,
  children,
}: {
  activeSection: ManagerSection;
  onSelectSection: (section: ManagerSection) => void;
  navItems: NavItemConfig[];
  outletName: string;
  canWrite: boolean;
  busy: boolean;
  message: string;
  onRefresh: () => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("kdsfac-manager-sidebar-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = localStorage.getItem("kdsfac-manager-collapsed-groups");
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("kdsfac-manager-sidebar-collapsed", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleGroup = (group: NavGroupName) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [group]: !prev[group] };
      try {
        localStorage.setItem(
          "kdsfac-manager-collapsed-groups",
          JSON.stringify(next),
        );
      } catch {
        // ignore
      }
      return next;
    });
  };

  const visibleItems = navItems.filter((item) => item.visible);
  const groups: NavGroupName[] = [
    "Overview",
    "Operations",
    "Configuration",
    "Devices & Hardware",
  ];
  const meta = SECTION_META[activeSection];

  const handleSelect = (section: ManagerSection) => {
    onSelectSection(section);
    setMobileOpen(false);
  };

  const isMini = collapsed && !mobileOpen;

  return (
    <div className="mgr-shell">
      {mobileOpen && (
        <div
          className="mgr-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`mgr-sidebar ${isMini ? "mgr-sidebar-collapsed" : ""} ${
          mobileOpen ? "mgr-sidebar-open" : ""
        }`}
      >
        <div className="mgr-sidebar-header">
          <button
            type="button"
            className="mgr-brand-btn"
            onClick={() => handleSelect("dashboard")}
            title="KDSFAC Manager Dashboard"
          >
            <span className="mgr-brand-mark">
              K<span>→</span>F
            </span>
            {!isMini && (
              <span className="mgr-brand-text">
                <strong>KDSFAC</strong>
                <small>MANAGER</small>
              </span>
            )}
          </button>

          <button
            type="button"
            className="mgr-collapse-btn"
            onClick={toggleCollapsed}
            title={isMini ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={isMini ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isMini ? (
              <ChevronRightIcon size={16} />
            ) : (
              <ChevronLeftIcon size={16} />
            )}
          </button>

          <button
            type="button"
            className="mgr-mobile-close-btn"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <nav className="mgr-nav" aria-label="Manager sections">
          {groups.map((group) => {
            const items = visibleItems.filter((item) => item.group === group);
            if (!items.length) return null;
            const isGroupCollapsed = !isMini && Boolean(collapsedGroups[group]);
            return (
              <div className="mgr-nav-group" key={group}>
                {!isMini && (
                  <button
                    type="button"
                    className="mgr-nav-group-toggle"
                    onClick={() => toggleGroup(group)}
                    aria-expanded={!isGroupCollapsed}
                  >
                    <span>{group}</span>
                    <span
                      className={`mgr-group-chevron ${isGroupCollapsed ? "mgr-group-chevron-closed" : ""}`}
                    >
                      <ChevronDownIcon size={13} />
                    </span>
                  </button>
                )}
                {!isGroupCollapsed &&
                  items.map((item) => {
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`mgr-nav-item ${active ? "mgr-nav-item-active" : ""}`}
                        onClick={() => handleSelect(item.id)}
                        title={isMini ? item.label : undefined}
                        aria-current={active ? "page" : undefined}
                      >
                        <span className="mgr-nav-icon">
                          <SectionIcon id={item.id} size={18} />
                        </span>
                        {!isMini && (
                          <span className="mgr-nav-label">{item.label}</span>
                        )}
                      </button>
                    );
                  })}
              </div>
            );
          })}
        </nav>

        <div className="mgr-sidebar-footer">
          {!isMini && (
            <div className="mgr-outlet-pill">
              <span
                className={`mgr-status-dot ${canWrite ? "mgr-dot-online" : "mgr-dot-readonly"}`}
              />
              <div className="mgr-outlet-pill-copy">
                <strong>{outletName}</strong>
                <span>{canWrite ? "Write authority" : "Read-only mirror"}</span>
              </div>
            </div>
          )}

          <div
            className={`mgr-powered-badge ${isMini ? "mgr-powered-mini" : ""}`}
            title="Powered by POSFAC"
          >
            <ZapIcon size={13} />
            {!isMini && (
              <span>
                Powered by <strong>POSFAC</strong>
              </span>
            )}
          </div>
        </div>
      </aside>

      <div className="mgr-main-col">
        <header className="mgr-topbar">
          <div className="mgr-topbar-left">
            <button
              type="button"
              className="mgr-mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <MenuIcon size={20} />
            </button>
            <div className="mgr-topbar-heading">
              <p className="mgr-topbar-crumb">
                KDSFAC BACKOFFICE <span>/</span> {outletName}
              </p>
              <h1>{meta.title}</h1>
            </div>
          </div>

          <div className="mgr-topbar-actions">
            <div
              className={`mgr-authority-chip ${canWrite ? "mgr-authority-ok" : "mgr-authority-ro"}`}
            >
              <span
                className={`mgr-status-dot ${canWrite ? "mgr-dot-online" : "mgr-dot-readonly"}`}
              />
              <span>{canWrite ? "Authority Live" : "Read-Only"}</span>
            </div>

            <button
              type="button"
              className="mgr-icon-btn"
              disabled={busy}
              onClick={onRefresh}
              title="Refresh workspace"
              aria-label="Refresh workspace"
            >
              <RefreshIcon size={16} />
            </button>

            <button
              type="button"
              className="mgr-signout-btn"
              disabled={busy}
              onClick={onLogout}
            >
              <LogoutIcon size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <div className="mgr-content-scroll">
          <div className="mgr-content-inner">
            <p className="mgr-section-subtitle">{meta.subtitle}</p>
            {children}

            {message && (
              <p role="status" className="mgr-status-banner">
                {message}
              </p>
            )}

            <footer className="mgr-footer">
              <span>Tenant-scoped kitchen &amp; outlet management · API v1</span>
              <span className="mgr-footer-powered">
                <ZapIcon size={12} /> Powered by <strong>POSFAC</strong>
              </span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
