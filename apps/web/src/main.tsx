import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { SyncPanel } from "./SyncPanel.js";
import { CashierPanel } from "./CashierPanel.js";
import { ManagerSetup } from "./ManagerSetup.js";
import { DevicesPanel } from "./DevicesPanel.js";
import type { KitchenAction, KitchenTicket } from "@kdsfac/contracts";
import {
  ApiClient,
  ApiError,
  DurableSession,
  type DurableView,
  type Workspace,
} from "@kdsfac/sync-client";
function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null),
    [signedIn, setSignedIn] = useState(false);
  const session = useRef<DurableSession | null>(null);
  const [durable, setDurable] = useState<DurableView | null>(null);
  const [client] = useState(
    () =>
      new ApiClient(fetch, () => {
        session.current?.close();
        session.current = null;
        setDurable(null);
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
  const request: typeof client.request = async (path, body, key, method) => {
    const current = session.current;
    if (current && body === undefined && !key && !method) {
      const view = await current.view();
      if (path === "/orders") return view.orders;
      if (/^\/orders\/[0-9a-f-]+$/i.test(path)) {
        const cached = view.orders.find(
          (order) => order.id === path.split("/")[2],
        );
        if (cached) return cached;
      }
    }
    return client.request(path, body, key, method);
  };
  function publish(current: DurableSession, view: DurableView) {
    if (session.current !== current) return;
    setDurable(view);
    setWorkspace(view);
  }
  async function connect(data: Workspace) {
    session.current?.close();
    session.current = null;
    setDurable(null);
    if (!data.context.principal.deviceId) {
      setWorkspace(data);
      return;
    }
    const current = await DurableSession.open(client, data.context);
    session.current = current;
    try {
      publish(current, await current.refresh());
    } catch (error) {
      current.close();
      if (session.current === current) session.current = null;
      throw error;
    }
  }
  async function durableCommand(path: string, body: unknown, key: string) {
    const current = session.current;
    if (!current)
      return { result: await request(path, body, key), provisional: false };
    try {
      return await current.command(path, body, key);
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status))
        await report(error);
      throw error;
    } finally {
      if (session.current === current) publish(current, await current.view());
    }
  }
  async function syncAction(
    work: (current: DurableSession) => Promise<DurableView>,
  ) {
    const current = session.current;
    if (!current) return;
    try {
      publish(current, await work(current));
    } catch (error) {
      await report(error);
      throw error;
    }
  }
  const [pairingCode, setPairingCode] = useState("");
  const [configurationVersion, setConfigurationVersion] = useState(0);
  async function switchOutlet(id: string) {
    session.current?.close();
    session.current = null;
    setDurable(null);
    setBusy(true);
    setWorkspace(null);
    try {
      const data = await client.switchOutlet(id);
      await connect(data);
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
      await connect(await client.pair(pairingCode.trim()));
      setPairingCode("");
      setMessage("Display paired");
    } catch (e) {
      await report(e);
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    const current = session.current;
    if (current) publish(current, await current.refresh());
    else setWorkspace(await client.workspace());
  }
  useEffect(() => {
    if (!signedIn) return;
    let active = true,
      fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const current = session.current;
        if (current) {
          const data = await current.refresh();
          if (active) publish(current, data);
        } else {
          const data = await client.workspace();
          if (active) setWorkspace(data);
        }
      } catch (e) {
        if (active) await report(e);
      } finally {
        fetching = false;
      }
    };
    const timer = setInterval(() => void refresh(), 3000);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("online", refresh);
    };
  }, [signedIn, client, workspace?.context.outlet.id]);
  async function login(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await client.login({ tenantId, outletId, email, password }, deviceToken);
      const data = await client.workspace();
      await connect(data);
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
    session.current?.close();
    session.current = null;
    setDurable(null);
    setWorkspace(null);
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
    if (error instanceof ApiError && error.status === 403 && session.current) {
      await client.logout().catch(() => {});
      return;
    }
    if (error instanceof ApiError && [403, 409].includes(error.status))
      await load().catch(() => {});
  }
  async function kitchenAction(ticket: KitchenTicket, action: KitchenAction) {
    setBusy(true);
    try {
      const outcome = await durableCommand(
        `/kitchen/items/${ticket.itemId}/${action}`,
        { expectedVersion: ticket.version },
        crypto.randomUUID(),
      );
      if (!session.current) await load();
      setMessage(
        outcome.provisional
          ? "Kitchen change queued on this display"
          : {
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
          <span className="badge">PHASE 1C · DURABLE SYNCHRONIZATION</span>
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
              command={durableCommand}
              durableView={durable}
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
                      {durable?.queue.some(
                        (entry) =>
                          entry.operation.aggregateId === ticket.itemId &&
                          !["rejected", "needs_resolution"].includes(
                            entry.receipt?.status ?? "",
                          ),
                      )
                        ? " · provisional"
                        : ""}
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
      {signedIn && workspace && !workspace.context.principal.deviceId && (
        <form className="notice" onSubmit={(e) => void pairDisplay(e)}>
          <p>
            {workspace.deviceRequired
              ? "This kitchen account needs an enrolled display credential. "
              : "Pair this console to enable durable commands. "}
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
          <button disabled={busy || !canWrite}>Pair this display</button>
        </form>
      )}
      {signedIn && durable && (
        <SyncPanel
          view={durable}
          refresh={() => syncAction((current) => current.refresh())}
          retry={(id) => syncAction((current) => current.retry(id))}
          remove={(id) => syncAction((current) => current.remove(id))}
          recover={() => syncAction((current) => current.recover())}
          copyCredential={() =>
            navigator.clipboard.writeText(client.reconnectCredential())
          }
        />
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
