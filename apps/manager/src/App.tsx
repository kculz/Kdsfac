import { useEffect, useMemo, useState } from "react";
import { DashboardPanel } from "./components/DashboardPanel.js";
import { OrdersPanel } from "./components/OrdersPanel.js";
import { ManagerSetup } from "./components/ManagerSetup.js";
import { DevicesPanel } from "./components/DevicesPanel.js";
import { StationPrintingPanel } from "./components/StationPrintingPanel.js";
import { InventoryPanel } from "./components/InventoryPanel.js";
import { ProfitSalesPanel } from "./components/ProfitSalesPanel.js";
import { PlanBillingPanel } from "./components/PlanBillingPanel.js";
import { computeTenantEntitlements } from "@kdsfac/contracts";
import {
  ManagerShell,
  type ManagerSection,
  type NavItemConfig,
} from "./components/ManagerShell.js";
import { SignInPage } from "./pages/SignInPage.js";
import { WorkspaceSelectionPage } from "./pages/WorkspaceSelectionPage.js";
import { ApiClient, ApiError, type Workspace } from "@kdsfac/sync-client";
import type { ManagerWorkspace } from "@kdsfac/contracts";

const managerAccess = [
  "orders.read",
  "outlets.create",
  "catalog.manage",
  "routing.manage",
  "staff.manage",
  "devices.manage",
  "printing.manage",
];

function hasManagerAccess(permissions: string[]) {
  return managerAccess.some((permission) => permissions.includes(permission));
}

export function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null),
    [signedIn, setSignedIn] = useState(false),
    [activeSection, setActiveSection] = useState<ManagerSection>("dashboard"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [loginWorkspaces, setLoginWorkspaces] = useState<ManagerWorkspace[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [configurationVersion, setConfigurationVersion] = useState(0);
  const [client] = useState(
    () =>
      new ApiClient(fetch, () => {
        setWorkspace(null);
        setSignedIn(false);
        setLoginWorkspaces([]);
        setMessage("Your manager session ended. Sign in again.");
      }),
  );
  const permissions = workspace?.context.principal.permissions ?? [],
    menu = workspace?.menu ?? [],
    canWrite = workspace?.context.server.canWrite ?? false,
    entitlements =
      workspace?.context.entitlements ??
      computeTenantEntitlements({ planTier: "base" });

  const navItems: NavItemConfig[] = useMemo(
    () => [
      {
        id: "dashboard",
        label: "Dashboard",
        group: "Overview",
        visible: true,
      },
      {
        id: "plan",
        label:
          entitlements.planTier === "free"
            ? "Plan (Free)"
            : "Plan & Capacity",
        group: "Overview",
        visible: true,
      },
      {
        id: "orders",
        label: entitlements.features.orderTillOnly ? "Order Till" : "Orders",
        group: "Operations",
        visible: permissions.includes("orders.read"),
      },
      {
        id: "profit",
        label: "Profit & Sales",
        group: "Operations",
        visible:
          permissions.includes("orders.read") && entitlements.features.profit,
      },
      {
        id: "menu",
        label: "Menu Items",
        group: "Configuration",
        visible: permissions.includes("catalog.manage"),
      },
      {
        id: "inventory",
        label: "Inventory & Stock",
        group: "Configuration",
        visible:
          permissions.includes("catalog.manage") &&
          entitlements.features.inventory,
      },
      {
        id: "stations",
        label: "Kitchen Stations",
        group: "Configuration",
        visible:
          permissions.includes("routing.manage") &&
          entitlements.features.stations,
      },
      {
        id: "outlets",
        label: "Outlets",
        group: "Configuration",
        visible:
          permissions.includes("outlets.create") &&
          !entitlements.features.orderTillOnly,
      },
      {
        id: "staff",
        label: "Staff & Roles",
        group: "Configuration",
        visible:
          permissions.includes("staff.manage") && entitlements.features.staff,
      },
      {
        id: "devices",
        label: entitlements.features.orderTillOnly
          ? "Till Device (1)"
          : "Devices & KDS",
        group: "Devices & Hardware",
        visible: permissions.includes("devices.manage"),
      },
      {
        id: "printing",
        label: "Station Printing",
        group: "Devices & Hardware",
        visible:
          permissions.includes("printing.manage") &&
          entitlements.features.printing,
      },
    ],
    [permissions, entitlements],
  );

  const request: typeof client.request = (path, body, key, method) =>
    client.request(path, body, key, method);

  async function load(): Promise<void> {
    const data = await client.workspace({ includeKitchen: false });
    setWorkspace(data);
  }

  useEffect(() => {
    if (!signedIn) return;
    let active = true,
      fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const data = await client.workspace({ includeKitchen: false });
        if (active) setWorkspace(data);
      } catch (error) {
        if (active) await report(error);
      } finally {
        fetching = false;
      }
    };
    const timer = setInterval(() => void refresh(), 5000);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("online", refresh);
    };
  }, [signedIn, client, workspace?.context.outlet.id]);

  async function enterWorkspace() {
    const context = await client.loadContext();
    if (!hasManagerAccess(context.principal.permissions)) {
      await client.logout().catch(() => {});
      setPassword("");
      setLoginWorkspaces([]);
      setMessage(
        "This account does not have Manager portal access. Contact your tenant owner.",
      );
      return;
    }
    const data = await client.workspace({ includeKitchen: false });
    setWorkspace(data);
    setSignedIn(true);
    setActiveSection("dashboard");
    setLoginWorkspaces([]);
    setPassword("");
    setMessage(`Connected to ${data.context.outlet.name}`);
  }

  async function login(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await client.loginByEmail({ email, password });
      setPassword("");
      if (result.selectionRequired) {
        setLoginWorkspaces(result.workspaces);
        setMessage("Choose the outlet you want to manage.");
        return;
      }
      await enterWorkspace();
    } catch (error) {
      await client.logout().catch(() => {});
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function selectWorkspace(tenantId: string, outletId: string) {
    setBusy(true);
    setMessage("");
    try {
      await client.selectWorkspace(tenantId, outletId);
      await enterWorkspace();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function returnToSignIn() {
    client.cancelWorkspaceSelection();
    setLoginWorkspaces([]);
    setMessage("");
  }

  async function logout() {
    setBusy(true);
    try {
      await client.logout();
      setMessage("Signed out");
    } catch {
      setMessage("Signed out locally. Server logout could not be confirmed.");
    } finally {
      setWorkspace(null);
      setSignedIn(false);
      setActiveSection("dashboard");
      setPassword("");
      setBusy(false);
    }
  }

  async function report(error: unknown) {
    setMessage((error as Error).message);
    if (error instanceof ApiError && error.status === 401) {
      setWorkspace(null);
      setSignedIn(false);
    } else if (
      error instanceof ApiError &&
      [403, 409].includes(error.status)
    ) {
      await load().catch(() => {});
    }
  }

  async function switchOutlet(id: string) {
    setBusy(true);
    setWorkspace(null);
    try {
      const data = await client.switchOutlet(id, { includeKitchen: false });
      setWorkspace(data);
      setConfigurationVersion((v) => v + 1);
      setMessage(`Connected to ${data.context.outlet.name}`);
    } catch (error) {
      await client.logout().catch(() => {});
      setSignedIn(false);
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function command(path: string, body: unknown, key: string) {
    try {
      return await client.request(path, body, key);
    } catch (error) {
      await report(error);
      throw error;
    }
  }

  async function handleManualRefresh() {
    setBusy(true);
    try {
      await load();
      setConfigurationVersion((v) => v + 1);
      setMessage("Workspace synced");
    } catch (error) {
      await report(error);
    } finally {
      setBusy(false);
    }
  }

  if (signedIn && workspace) {
    return (
      <ManagerShell
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        navItems={navItems}
        outletName={workspace.context.outlet.name}
        canWrite={canWrite}
        busy={busy}
        message={message}
        onRefresh={() => void handleManualRefresh()}
        onLogout={() => void logout()}
      >
        {activeSection === "dashboard" && (
          <DashboardPanel
            key={`dash:${workspace.context.outlet.id}`}
            context={workspace.context}
            menu={menu}
            request={request}
            onNavigate={setActiveSection}
            onSwitchOutlet={switchOutlet}
            revision={configurationVersion}
          />
        )}

        {activeSection === "plan" && (
          <PlanBillingPanel
            entitlements={entitlements}
            tenantId={workspace.context.principal.tenantId}
          />
        )}

        {activeSection === "orders" && permissions.includes("orders.read") && (
          <div className="workspace mgr-panel-wrap">
            <OrdersPanel
              key={`orders:${workspace.context.outlet.id}`}
              menu={menu}
              context={workspace.context}
              request={request}
              onChanged={async () => {
                await load();
                setConfigurationVersion((v) => v + 1);
              }}
              command={command}
            />
          </div>
        )}

        {activeSection === "profit" &&
          permissions.includes("orders.read") &&
          entitlements.features.profit && (
            <ProfitSalesPanel
              key={`profit:${workspace.context.outlet.id}:${configurationVersion}`}
              request={request}
            />
          )}

        {activeSection === "inventory" &&
          permissions.includes("catalog.manage") &&
          entitlements.features.inventory && (
            <InventoryPanel
              key={`inventory:${workspace.context.outlet.id}`}
              request={request}
              canWrite={canWrite}
              onChanged={async () => {
                await load();
                setConfigurationVersion((v) => v + 1);
              }}
            />
          )}

        {(activeSection === "menu" ||
          activeSection === "stations" ||
          activeSection === "outlets" ||
          activeSection === "staff") && (
          <div className="mgr-panel-wrap">
            <ManagerSetup
              key={`setup:${activeSection}:${workspace.context.outlet.id}`}
              section={activeSection}
              request={request}
              context={workspace.context}
              onSwitch={switchOutlet}
              onChanged={async () => {
                await load();
                setConfigurationVersion((version) => version + 1);
              }}
            />
          </div>
        )}

        {activeSection === "devices" &&
          permissions.includes("devices.manage") && (
            <div className="mgr-panel-wrap">
              <DevicesPanel
                key={`devices:${workspace.context.outlet.id}`}
                request={request}
                canWrite={canWrite}
                stationRevision={configurationVersion}
              />
            </div>
          )}

        {activeSection === "printing" &&
          permissions.includes("printing.manage") &&
          entitlements.features.printing && (
            <div className="mgr-panel-wrap">
              <StationPrintingPanel
                key={`printing:${workspace.context.outlet.id}`}
                request={request}
                canWrite={canWrite}
              />
            </div>
          )}
      </ManagerShell>
    );
  }

  return (
    <main>
      <header>
        <div className="brand">
          K<span>→</span>F <small>KDSFAC</small>
        </div>
        <div className="session-controls">
          <span className="badge">TENANT MANAGER</span>
        </div>
      </header>
      <section className="intro">
        <p className="eyebrow">TENANT BACKOFFICE · POWERED BY POSFAC</p>
        <h1>
          Manage your outlets.
          <br />
          <span>Keep every operation in order.</span>
        </h1>
        <p>
          Configure staff, menus, devices and station printers, and monitor live
          outlet orders.
        </p>
      </section>
      {loginWorkspaces.length ? (
        <WorkspaceSelectionPage
          workspaces={loginWorkspaces}
          busy={busy}
          message={message}
          onSelect={(tenantId, outletId) =>
            void selectWorkspace(tenantId, outletId)
          }
          onBack={returnToSignIn}
        />
      ) : (
        <SignInPage
          email={email}
          password={password}
          busy={busy}
          errorMessage={message}
          onChangeEmail={setEmail}
          onChangePassword={setPassword}
          onSubmit={login}
        />
      )}
      <p role="status" className="status">
        {message}
      </p>
      <footer>
        <span>Tenant-scoped management · API v1</span>
        <span>Powered by POSFAC</span>
      </footer>
    </main>
  );
}
