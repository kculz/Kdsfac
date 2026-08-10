import { useEffect, useState } from "react";
import {
  orderSummarySchema,
  orderViewSchema,
  type OrderView,
  type MenuItem,
  type SessionContext,
} from "@kdsfac/contracts";
import { ApiError, type DurableView } from "@kdsfac/sync-client";
type Request = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;
type Line = { id: string; menuItemId: string; quantity: number; notes: string };
type Order = OrderView;
type Pending = {
  path: string;
  body: unknown;
  key: string;
  kind: "save" | "submit" | "cancel";
};
function money(amount: number, currency: string) {
  const format = new Intl.NumberFormat("en", { style: "currency", currency });
  return format.format(
    amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2),
  );
}
export function CashierPanel({
  menu,
  context,
  request,
  onChanged,
  command,
  durableView,
}: {
  menu: MenuItem[];
  context: SessionContext;
  request: Request;
  onChanged: () => Promise<void>;
  command: (
    path: string,
    body: unknown,
    key: string,
  ) => Promise<{ result: unknown; provisional: boolean }>;
  durableView: DurableView | null;
}) {
  const permissions = context.principal.permissions,
    canWrite = context.server.canWrite && permissions.includes("orders.write");
  const [lines, setLines] = useState<Line[]>([]),
    [saved, setSaved] = useState<Order | null>(null),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState<Pending | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [orders, setOrders] = useState<
      Pick<Order, "id" | "version" | "status" | "totalMinor" | "currency">[]
    >([]),
    [selected, setSelected] = useState(""),
    [reason, setReason] = useState("");
  useEffect(() => {
    if (!durableView) return;
    setOrders(durableView.orders);
    if (saved && !dirty && !busy) {
      const canonical = durableView.orders.find(
        (order) => order.id === saved.id,
      );
      if (canonical && canonical.version >= saved.version) setSaved(canonical);
    }
  }, [durableView]);
  const locked =
    busy || !!pending || !canWrite || (!!saved && saved.status !== "draft");
  const currency = menu.find(
    (item) => item.id === lines[0]?.menuItemId,
  )?.currency;
  const unavailable = lines.some(
    (line) => !menu.some((item) => item.id === line.menuItemId),
  );
  async function loadOrders() {
    setOrders(orderSummarySchema.array().parse(await request("/orders")));
  }
  useEffect(() => {
    void loadOrders().catch((e) => setMessage(e.message));
  }, []);
  function edit(next: Line[]) {
    setLines(next);
    setDirty(true);
  }
  async function execute(pendingCommand: Pending) {
    setBusy(true);
    setPending(pendingCommand);
    setMessage("");
    try {
      const outcome = await command(
        pendingCommand.path,
        pendingCommand.body,
        pendingCommand.key,
      );
      const result = orderViewSchema.parse(outcome.result);
      if (pendingCommand.kind !== "cancel") {
        setSaved(result);
        setDirty(false);
      } else {
        setSelected("");
        setReason("");
        if (saved?.id === result.id) setSaved(result);
      }
      setPending(null);
      setMessage(
        outcome.provisional
          ? "Change queued on this display; awaiting server confirmation"
          : pendingCommand.kind === "save"
            ? "Draft saved with current menu prices"
            : pendingCommand.kind === "submit"
              ? "Order submitted to kitchen"
              : "Order cancelled",
      );
      // Confirmation describes the committed command. View-refresh failure must
      // not erase it or make a successful command look uncertain.
      try {
        await loadOrders();
        if (!durableView) await onChanged();
      } catch {
        setMessage((previous) => previous + " · view refresh pending");
      }
    } catch (e) {
      setMessage((e as Error).message);
      if (e instanceof ApiError) setPending(null);
    } finally {
      setBusy(false);
    }
  }
  function save() {
    const input = lines.map(({ id, menuItemId, quantity, notes }) => ({
      id,
      menuItemId,
      quantity,
      notes,
    }));
    void execute(
      saved
        ? {
            path: `/orders/${saved.id}/amend`,
            body: { expectedVersion: saved.version, items: input },
            key: crypto.randomUUID(),
            kind: "save",
          }
        : {
            path: "/orders",
            body: {
              id: crypto.randomUUID(),
              type: "takeaway",
              paymentPolicy: "pay_at_counter",
              items: input,
            },
            key: crypto.randomUUID(),
            kind: "save",
          },
    );
  }
  async function openDraft() {
    setBusy(true);
    try {
      const order = orderViewSchema.parse(await request(`/orders/${selected}`));
      if (order.status !== "draft")
        throw new Error("This order is no longer a draft");
      setSaved(order);
      setLines(order.items ?? []);
      setDirty(false);
      setMessage("Saved draft loaded");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const selectedOrder = orders.find((order) => order.id === selected);
  return (
    <section className="cashier-panel">
      <div className="section-heading">
        <h2>Order counter</h2>
        <span>{menu.length} menu items</span>
      </div>
      {!menu.length && (
        <p className="muted">Configure the menu to start taking orders.</p>
      )}
      {menu.map((item) => (
        <article key={item.id}>
          <div>
            <h3>{item.name}</h3>
            <p>{money(item.priceMinor, item.currency)}</p>
          </div>
          <button
            disabled={locked || (!!currency && currency !== item.currency)}
            onClick={() => {
              const found = lines.find((line) => line.menuItemId === item.id);
              edit(
                found
                  ? lines.map((line) =>
                      line.id === found.id
                        ? {
                            ...line,
                            quantity: Math.min(100, line.quantity + 1),
                          }
                        : line,
                    )
                  : [
                      ...lines,
                      {
                        id: crypto.randomUUID(),
                        menuItemId: item.id,
                        quantity: 1,
                        notes: "",
                      },
                    ],
              );
            }}
          >
            Add to order
          </button>
        </article>
      ))}
      <div className="basket">
        <h3>Current order</h3>
        {!lines.length && (
          <p className="muted">Add menu items to build an order.</p>
        )}
        {lines.map((line, index) => (
          <div className="basket-line" key={line.id}>
            <strong>
              {(!dirty
                ? saved?.items?.find((snapshot) => snapshot.id === line.id)
                    ?.name
                : undefined) ??
                menu.find((item) => item.id === line.menuItemId)?.name ??
                saved?.items?.find((snapshot) => snapshot.id === line.id)
                  ?.name ??
                "Unavailable menu item"}
            </strong>
            <div className="field-row">
              <label>
                Quantity {index + 1}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={line.quantity}
                  disabled={locked}
                  onChange={(e) =>
                    edit(
                      lines.map((l) =>
                        l.id === line.id
                          ? { ...l, quantity: Number(e.target.value) }
                          : l,
                      ),
                    )
                  }
                />
              </label>
              <label>
                Notes {index + 1}
                <input
                  value={line.notes}
                  maxLength={500}
                  disabled={locked}
                  onChange={(e) =>
                    edit(
                      lines.map((l) =>
                        l.id === line.id ? { ...l, notes: e.target.value } : l,
                      ),
                    )
                  }
                />
              </label>
            </div>
            <button
              className="secondary"
              disabled={locked}
              onClick={() => edit(lines.filter((l) => l.id !== line.id))}
            >
              Remove {index + 1}
            </button>
          </div>
        ))}
        {saved && (
          <p className="muted">
            #{saved.id.slice(0, 8)} · {saved.status} ·{" "}
            {money(saved.totalMinor, saved.currency)}
            {dirty ? " · unsaved edits" : ""}
          </p>
        )}
        {unavailable && (!saved || saved.status === "draft") && (
          <p className="notice">
            Remove unavailable items before saving this draft.
          </p>
        )}
        <div className="ticket-actions">
          {pending ? (
            <button
              disabled={busy || !context.server.canWrite}
              onClick={() => void execute(pending)}
            >
              Retry same command
            </button>
          ) : (
            <>
              <button
                disabled={
                  locked ||
                  !lines.length ||
                  unavailable ||
                  (saved !== null && !permissions.includes("orders.amend")) ||
                  lines.some(
                    (l) =>
                      !Number.isInteger(l.quantity) ||
                      l.quantity < 1 ||
                      l.quantity > 100,
                  )
                }
                onClick={save}
              >
                Save draft
              </button>
              <button
                disabled={
                  busy ||
                  !canWrite ||
                  !saved ||
                  dirty ||
                  saved.status !== "draft"
                }
                onClick={() =>
                  saved &&
                  void execute({
                    path: `/orders/${saved.id}/submit`,
                    body: { expectedVersion: saved.version },
                    key: crypto.randomUUID(),
                    kind: "submit",
                  })
                }
              >
                Submit order
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setSaved(null);
                  setLines([]);
                  setDirty(false);
                  setMessage("");
                }}
              >
                New order
              </button>
            </>
          )}
        </div>
      </div>
      <div className="order-history">
        <h3>Recent orders</h3>
        <button
          className="secondary"
          disabled={busy || !!pending}
          onClick={() => {
            setSelected("");
            void loadOrders().catch((e) => setMessage(e.message));
          }}
        >
          Refresh orders
        </button>
        <label>
          Saved order
          <select
            aria-label="Saved order"
            value={selected}
            disabled={busy || !!pending}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Choose an order</option>
            {orders.map((order) => (
              <option key={order.id} value={order.id}>
                #{order.id.slice(0, 8)} · {order.status} ·{" "}
                {money(order.totalMinor, order.currency)}
              </option>
            ))}
          </select>
        </label>
        {selectedOrder && (
          <>
            <button
              className="secondary"
              disabled={
                busy ||
                !!pending ||
                selectedOrder.status !== "draft" ||
                !canWrite
              }
              onClick={() => void openDraft()}
            >
              Open draft
            </button>
            {permissions.includes("orders.cancel") &&
              ["draft", "submitted"].includes(selectedOrder.status) && (
                <form
                  className="cancel-order"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void execute({
                      path: `/orders/${selectedOrder.id}/cancel`,
                      body: { expectedVersion: selectedOrder.version, reason },
                      key: crypto.randomUUID(),
                      kind: "cancel",
                    });
                  }}
                >
                  <label>
                    Cancellation reason
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={500}
                      required
                      disabled={busy || !!pending}
                    />
                  </label>
                  <button
                    className="danger"
                    disabled={
                      busy ||
                      !!pending ||
                      !context.server.canWrite ||
                      !reason.trim()
                    }
                  >
                    Cancel selected order
                  </button>
                  <p className="muted">
                    Cancellation is allowed before preparation starts. Payments
                    are handled separately.
                  </p>
                </form>
              )}
          </>
        )}
      </div>
      <p role="status" className="muted">
        {message}
      </p>
    </section>
  );
}
