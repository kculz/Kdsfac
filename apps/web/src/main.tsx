import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { CashierPanel } from "./CashierPanel.js";
import { ManagerSetup } from "./ManagerSetup.js";
import { DevicesPanel } from "./DevicesPanel.js";
import type { KitchenAction, KitchenTicket } from "@kdsfac/contracts";
import { ApiClient, ApiError, type Workspace } from "@kdsfac/sync-client";
function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null),
    [signedIn, setSignedIn] = useState(false);
  const [client] = useState(
    () =>
      new ApiClient(fetch, () => {
        setWorkspace(null);
        setSignedIn(false);
      }),
  );
  const [email, setEmail] = useState("owner@kdsfac.local"),
    [password, setPassword] = useState(""),
    [deviceToken, setDeviceToken] = useState("");
  const [tenantId, setTenantId] = useState(
      "10000000-0000-4000-8000-000000000001",
    ),
    [outletId, setOutletId] = useState("10000000-0000-4000-8000-000000000002");
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const permissions = workspace?.context.principal.permissions ?? [],
    menu = workspace?.menu ?? [],
    tickets = workspace?.tickets ?? [];
  const canWrite = workspace?.context.server.canWrite ?? false;
  const request = client.request.bind(client);
  const [pairingCode, setPairingCode] = useState("");
  const [configurationVersion, setConfigurationVersion] = useState(0);
  async function switchOutlet(id: string) {
    setBusy(true);
    setWorkspace(null);
    try {
      const data = await client.switchOutlet(id);
      setWorkspace(data);
      setMessage(`Connected to ${data.context.outlet.name}`);
    } catch (e) {
      await client.logout().catch(() => {});
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function pairDisplay(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      setWorkspace(await client.pair(pairingCode.trim()));
      setPairingCode("");
      setMessage("Display paired");
    } catch (e) {
      await report(e);
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    setWorkspace(await client.workspace());
  }
  useEffect(() => {
    if (!signedIn) return;
    let active = true,
      fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const data = await client.workspace();
        if (active) setWorkspace(data);
      } catch (e) {
        if (active) setMessage((e as Error).message);
      } finally {
        fetching = false;
      }
    };
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [signedIn, client, workspace?.context.outlet.id]);
  async function login(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await client.login({ tenantId, outletId, email, password }, deviceToken);
      const data = await client.workspace();
      setWorkspace(data);
      setSignedIn(true);
      setPassword("");
      setDeviceToken("");
      setMessage(`Connected to ${data.context.outlet.name}`);
    } catch (e) {
      await client.logout().catch(() => {});
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    setBusy(true);
    try {
      await client.logout();
      setMessage("Signed out");
    } catch {
      setMessage("Signed out locally. Server logout could not be confirmed.");
    } finally {
      setBusy(false);
      setPassword("");
      setDeviceToken("");
    }
  }
  async function report(error: unknown) {
    setMessage((error as Error).message);
    if (error instanceof ApiError && [403, 409].includes(error.status))
      await load().catch(() => {});
  }
  async function kitchenAction(ticket: KitchenTicket, action: KitchenAction) {
    setBusy(true);
    try {
      await request(
        `/kitchen/items/${ticket.itemId}/${action}`,
        { expectedVersion: ticket.version },
        crypto.randomUUID(),
      );
      await load();
      setMessage(
        {
          start: "Preparation started",
          bump: "Kitchen item bumped",
          recall: "Item recalled for rework",
        }[action],
      );
    } catch (e) {
      await report(e);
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
        <div className="session-controls">
          <span className="badge">PHASE 1B · OUTLET OPERATIONS</span>
          {signedIn && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void logout()}
            >
              Sign out
            </button>
          )}
        </div>
      </header>
      <section className="intro">
        <p className="eyebrow">KITCHEN OPERATIONS / FOUNDATION</p>
        <h1>
          One kitchen.
          <br />
          <span>Every station in sync.</span>
        </h1>
        <p>Standalone ordering, station routing and durable kitchen events.</p>
      </section>
      {signedIn && workspace && (
        <div className="outlet-context">
          <strong>{workspace.context.outlet.name}</strong>
          <span>
            {canWrite
              ? "Connected to outlet authority"
              : "Read-only · this server is not the assigned authority"}
          </span>
        </div>
      )}
      {!signedIn ? (
        <form onSubmit={login}>
          <h2>Connect to your outlet</h2>
          <label>
            Tenant ID
            <input
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              required
            />
          </label>
          <label>
            Outlet ID
            <input
              value={outletId}
              onChange={(e) => setOutletId(e.target.value)}
              required
            />
          </label>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            Display credential (kitchen staff)
            <input
              type="password"
              value={deviceToken}
              onChange={(e) => setDeviceToken(e.target.value)}
              autoComplete="off"
            />
          </label>
          <p className="muted">
            Kitchen staff connect with an enrolled display credential. Manager
            and cashier sessions can leave it blank.
          </p>
          <button disabled={busy}>Connect to kitchen →</button>
          <p className="muted">
            Use the account and password configured by your local development
            seed.
          </p>
        </form>
      ) : (
        <div className="workspace">
          {permissions.includes("orders.read") && workspace && (
            <CashierPanel
              key={`cashier:${workspace.context.outlet.id}`}
              menu={menu}
              context={workspace.context}
              request={request}
              onChanged={load}
            />
          )}
          {permissions.includes("kitchen.read") && (
            <section>
              <div className="section-heading">
                <h2>Kitchen board</h2>
                <span>
                  {tickets.filter((t) => t.status !== "bumped").length} active
                  items
                </span>
              </div>
              {workspace?.deviceRequired && (
                <form className="notice" onSubmit={(e) => void pairDisplay(e)}>
                  <p>
                    This kitchen account needs an enrolled display credential.
                    Ask a manager for a one-time pairing code.
                  </p>
                  <label>
                    Pairing code
                    <input
                      value={pairingCode}
                      onChange={(e) => setPairingCode(e.target.value)}
                      autoComplete="off"
                      required
                    />
                  </label>
                  <button disabled={busy || !canWrite}>
                    Pair this display
                  </button>
                </form>
              )}
              {!tickets.length && !workspace?.deviceRequired && (
                <p className="muted empty">
                  No tickets are available for this view yet.
                </p>
              )}
              {tickets.map((ticket) => (
                <article key={ticket.itemId}>
                  <div>
                    <small>
                      #{ticket.orderId.slice(0, 8)} · {ticket.status}
                    </small>
                    <h3>
                      {ticket.quantity} × {ticket.name}
                    </h3>
                  </div>
                  <div className="ticket-actions">
                    {["queued", "recalled"].includes(ticket.status) &&
                      permissions.includes("kitchen.start") && (
                        <button
                          className="secondary"
                          disabled={busy || !canWrite}
                          onClick={() => void kitchenAction(ticket, "start")}
                        >
                          Start preparing
                        </button>
                      )}
                    {ticket.status !== "bumped" &&
                      permissions.includes("kitchen.bump") && (
                        <button
                          disabled={busy || !canWrite}
                          onClick={() => void kitchenAction(ticket, "bump")}
                        >
                          Bump item
                        </button>
                      )}
                    {ticket.status === "bumped" &&
                      (permissions.includes("kitchen.recall") ? (
                        <button
                          className="secondary"
                          disabled={busy || !canWrite}
                          onClick={() => void kitchenAction(ticket, "recall")}
                        >
                          Recall item
                        </button>
                      ) : (
                        <span className="muted">Done ✓</span>
                      ))}
                  </div>
                </article>
              ))}
            </section>
          )}
          {!permissions.includes("orders.read") &&
            !permissions.includes("kitchen.read") && (
              <p className="notice">
                Your account has no ordering or kitchen access in this outlet.
              </p>
            )}
        </div>
      )}
      {signedIn &&
        workspace &&
        permissions.some((p) =>
          [
            "outlets.create",
            "catalog.manage",
            "routing.manage",
            "staff.manage",
          ].includes(p),
        ) && (
          <ManagerSetup
            key={`setup:${workspace.context.outlet.id}`}
            request={request}
            context={workspace.context}
            onSwitch={switchOutlet}
            onChanged={async () => {
              await load();
              setConfigurationVersion((v) => v + 1);
            }}
          />
        )}
      {signedIn && permissions.includes("devices.manage") && (
        <DevicesPanel
          key={`devices:${workspace?.context.outlet.id}`}
          request={request}
          canWrite={canWrite}
          stationRevision={configurationVersion}
        />
      )}
      <p role="status" className="status">
        {message}
      </p>
      <footer>
        <span>Independent by design.</span>
        <span>Authority-backed · API v1</span>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
