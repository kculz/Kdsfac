import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { DevicesPanel } from "./DevicesPanel.js";
import type { KitchenAction } from "@kdsfac/contracts";
type MenuItem = {
  id: string;
  name: string;
  priceMinor: number;
  currency: string;
};
type Ticket = {
  itemId: string;
  orderId: string;
  name: string;
  quantity: number;
  status: string;
  version: number;
};
function App() {
  const [token, setToken] = useState(""),
    [email, setEmail] = useState("owner@kdsfac.local"),
    [password, setPassword] = useState("");
  const [tenantId, setTenantId] = useState(
      "10000000-0000-4000-8000-000000000001",
    ),
    [outletId, setOutletId] = useState("10000000-0000-4000-8000-000000000002");
  const [menu, setMenu] = useState<MenuItem[]>([]),
    [tickets, setTickets] = useState<Ticket[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [permissions, setPermissions] = useState<string[]>([]);
  async function api(
    path: string,
    body?: unknown,
    key?: string,
    method?: string,
  ) {
    const response = await fetch(`/api/v1${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { "Idempotency-Key": key, "X-Authority-Epoch": "1" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error?.message ?? "Request failed");
    return result;
  }
  async function load() {
    const [m, t, me] = await Promise.all([
      api("/menu/items"),
      api("/kitchen/tickets"),
      api("/me"),
    ]);
    setPermissions(me.permissions);
    setMenu(m);
    setTickets(t);
  }
  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = () => {
      if (active) void load().catch((e) => setMessage(e.message));
    };
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token]);
  async function login(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api("/auth/login", {
        tenantId,
        outletId,
        email,
        password,
      });
      setToken(result.accessToken);
      setPassword("");
      setMessage("Connected to outlet authority");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function create(item: MenuItem) {
    setBusy(true);
    try {
      const id = crypto.randomUUID();
      await api(
        "/orders",
        {
          id,
          type: "takeaway",
          paymentPolicy: "pay_at_counter",
          items: [
            {
              id: crypto.randomUUID(),
              menuItemId: item.id,
              quantity: 1,
              notes: "",
            },
          ],
        },
        crypto.randomUUID(),
      );
      await api(
        `/orders/${id}/submit`,
        { expectedVersion: 1 },
        crypto.randomUUID(),
      );
      setMessage(`Submitted order ${id.slice(0, 8)}`);
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function kitchenAction(ticket: Ticket, action: KitchenAction) {
    setBusy(true);
    try {
      await api(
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
      setMessage((e as Error).message);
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
        <span className="badge">KITCHEN MVP · DEVELOPMENT</span>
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
      {!token ? (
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
          <button disabled={busy}>Connect to kitchen →</button>
          <p className="muted">
            Use the account and password configured by your local development
            seed.
          </p>
        </form>
      ) : (
        <div className="workspace">
          <section>
            <div className="section-heading">
              <h2>Order counter</h2>
              <span>{menu.length} menu items</span>
            </div>
            {menu.map((item) => (
              <article key={item.id}>
                <div>
                  <h3>{item.name}</h3>
                  <p>
                    {new Intl.NumberFormat("en", {
                      style: "currency",
                      currency: item.currency,
                    }).format(item.priceMinor / 100)}
                  </p>
                </div>
                <button onClick={() => void create(item)} disabled={busy}>
                  Create & submit
                </button>
              </article>
            ))}
            <p className="muted">
              Online development console. Orders use current server prices and
              remain unpaid.
            </p>
          </section>
          <section>
            <div className="section-heading">
              <h2>Kitchen board</h2>
              <span>
                {tickets.filter((t) => t.status !== "bumped").length} active
                items
              </span>
            </div>
            {!tickets.length && (
              <p className="muted empty">
                Submit an order to send the first ticket to its station.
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
                        disabled={busy}
                        onClick={() => void kitchenAction(ticket, "start")}
                      >
                        Start preparing
                      </button>
                    )}
                  {ticket.status !== "bumped" &&
                    permissions.includes("kitchen.bump") && (
                      <button
                        disabled={busy}
                        onClick={() => void kitchenAction(ticket, "bump")}
                      >
                        Bump item
                      </button>
                    )}
                  {ticket.status === "bumped" &&
                    (permissions.includes("kitchen.recall") ? (
                      <button
                        className="secondary"
                        disabled={busy}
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
        </div>
      )}
      {token && permissions.includes("devices.manage") && (
        <DevicesPanel key={token} request={api} />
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
