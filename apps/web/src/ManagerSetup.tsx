import { useEffect, useState } from "react";
import {
  menuItemSchema,
  stationSchema,
  type MenuItem,
  type Station,
  type SessionContext,
} from "@kdsfac/contracts";
type Request = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;
function minorUnits(text: string, currency: string) {
  const scale =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const match = text.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match || (match[2]?.length ?? 0) > scale)
    throw new Error("Enter a valid price for this currency");
  const result =
    BigInt(match[1]!) * 10n ** BigInt(scale) +
    BigInt((match[2] ?? "").padEnd(scale, "0") || "0");
  if (result > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Price is too large");
  return Number(result);
}
function priceText(amount: number, currency: string) {
  const scale =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const value = BigInt(amount),
    factor = 10n ** BigInt(scale);
  return scale
    ? `${value / factor}.${String(value % factor).padStart(scale, "0")}`
    : String(value);
}
export function ManagerSetup({
  request,
  context,
  onSwitch,
  onChanged,
}: {
  request: Request;
  context: SessionContext;
  onSwitch: (id: string) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const permissions = context.principal.permissions,
    canWrite = context.server.canWrite;
  const [stations, setStations] = useState<Station[]>([]),
    [items, setItems] = useState<MenuItem[]>([]),
    [staff, setStaff] = useState<
      { id: string; email: string; bundle: string }[]
    >([]),
    [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [outletName, setOutletName] = useState(""),
    [stationName, setStationName] = useState(""),
    [editingStation, setEditingStation] = useState<Station | null>(null),
    [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState(""),
    [stationId, setStationId] = useState(""),
    [price, setPrice] = useState(""),
    [currency, setCurrency] = useState("USD"),
    [active, setActive] = useState(true);
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [bundle, setBundle] = useState("cook"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    await Promise.all([
      permissions.some((p) =>
        ["routing.manage", "catalog.manage", "devices.manage"].includes(p),
      )
        ? request("/stations").then((v) =>
            setStations(stationSchema.array().parse(v)),
          )
        : Promise.resolve(),
      permissions.includes("catalog.manage")
        ? request("/catalog/items").then((v) =>
            setItems(menuItemSchema.array().parse(v)),
          )
        : Promise.resolve(),
      permissions.includes("staff.manage")
        ? request("/staff").then((v) => setStaff(v as typeof staff))
        : Promise.resolve(),
      permissions.includes("outlets.create")
        ? request("/outlets").then((v) => setOutlets(v as typeof outlets))
        : Promise.resolve(),
    ]);
  }
  useEffect(() => {
    void load().catch((e) => setMessage(e.message));
  }, []);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
      await load();
      await onChanged();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function chooseItem(id: string) {
    const item = items.find((i) => i.id === id) ?? null;
    setEditingItem(item);
    setItemName(item?.name ?? "");
    setStationId(item?.stationId ?? "");
    setCurrency(item?.currency ?? "USD");
    setPrice(item ? priceText(item.priceMinor, item.currency) : "");
    setActive(item?.active ?? true);
  }
  return (
    <section className="manager-setup">
      <h2>Outlet configuration</h2>
      <p className="muted">
        Configure this outlet before taking orders. Submitted orders keep their
        purchased names, prices and preparation routes.
      </p>
      <div className="setup-grid">
        {permissions.includes("outlets.create") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const created = (await request(
                  "/outlets",
                  { name: outletName },
                  crypto.randomUUID(),
                )) as { id: string };
                await onSwitch(created.id);
              });
            }}
          >
            <h3>Outlets</h3>
            <label>
              Current outlet
              <select
                aria-label="Current outlet"
                value={context.outlet.id}
                disabled={busy}
                onChange={(e) =>
                  void onSwitch(e.target.value).catch((err) =>
                    setMessage(err.message),
                  )
                }
              >
                {!outlets.some((outlet) => outlet.id === context.outlet.id) && (
                  <option value={context.outlet.id}>
                    {context.outlet.name}
                  </option>
                )}
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              New outlet name
              <input
                value={outletName}
                onChange={(e) => setOutletName(e.target.value)}
                maxLength={100}
                required
              />
            </label>
            <button disabled={busy || !canWrite}>Create and open outlet</button>
          </form>
        )}
        {permissions.includes("routing.manage") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await request(
                  editingStation
                    ? `/stations/${editingStation.id}`
                    : "/stations",
                  editingStation
                    ? {
                        expectedVersion: editingStation.version,
                        name: stationName,
                      }
                    : { id: crypto.randomUUID(), name: stationName },
                  crypto.randomUUID(),
                  editingStation ? "PATCH" : "POST",
                );
                setStationName("");
                setEditingStation(null);
                setMessage("Station saved");
              });
            }}
          >
            <h3>Preparation stations</h3>
            <label>
              Edit station
              <select
                aria-label="Edit station"
                value={editingStation?.id ?? ""}
                onChange={(e) => {
                  const station =
                    stations.find((s) => s.id === e.target.value) ?? null;
                  setEditingStation(station);
                  setStationName(station?.name ?? "");
                }}
              >
                <option value="">New station</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Station name
              <input
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                required
                maxLength={100}
              />
            </label>
            <button disabled={busy || !canWrite}>Save station</button>
          </form>
        )}
        {permissions.includes("catalog.manage") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const fields = {
                  name: itemName,
                  stationId,
                  priceMinor: minorUnits(price, currency),
                  currency,
                };
                await request(
                  editingItem ? `/menu/items/${editingItem.id}` : "/menu/items",
                  editingItem
                    ? {
                        ...fields,
                        expectedVersion: editingItem.version,
                        active,
                      }
                    : { ...fields, id: crypto.randomUUID() },
                  crypto.randomUUID(),
                  editingItem ? "PATCH" : "POST",
                );
                chooseItem("");
                setMessage("Menu item saved");
              });
            }}
          >
            <h3>Menu and routing</h3>
            <label>
              Edit menu item
              <select
                aria-label="Edit menu item"
                value={editingItem?.id ?? ""}
                onChange={(e) => chooseItem(e.target.value)}
              >
                <option value="">New menu item</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                    {i.active ? "" : " · Archived"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Menu item name
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                maxLength={100}
                required
              />
            </label>
            <label>
              Preparation station
              <select
                aria-label="Preparation station"
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                required
              >
                <option value="">Choose station</option>
                {stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="field-row">
              <label>
                Price
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  inputMode="decimal"
                  required
                />
              </label>
              <label>
                Currency
                <input
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  minLength={3}
                  maxLength={3}
                  pattern="[A-Z]{3}"
                  required
                />
              </label>
            </div>
            {editingItem && (
              <label className="station-choice">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                Available for new orders
              </label>
            )}
            <button disabled={busy || !canWrite || !stations.length}>
              Save menu item
            </button>
          </form>
        )}
        {permissions.includes("staff.manage") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await request(
                  "/staff",
                  { email, password, bundle },
                  crypto.randomUUID(),
                );
                setEmail("");
                setPassword("");
                setMessage("Staff account created");
              });
            }}
          >
            <h3>Staff access</h3>
            <label>
              Staff email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
                required
              />
            </label>
            <label>
              Initial staff password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={12}
                maxLength={256}
                autoComplete="new-password"
                required
              />
            </label>
            <label>
              Access bundle
              <select
                aria-label="Access bundle"
                value={bundle}
                onChange={(e) => setBundle(e.target.value)}
              >
                <option value="cook">Cook</option>
                <option value="cashier">Cashier</option>
                <option value="manager">Kitchen manager</option>
              </select>
            </label>
            <button disabled={busy || !canWrite}>Create staff account</button>
            <ul className="staff-list">
              {staff.map((s) => (
                <li key={s.id}>
                  {s.email} <span>{s.bundle}</span>
                </li>
              ))}
            </ul>
          </form>
        )}
      </div>
      <p role="status" className="muted">
        {message}
      </p>
    </section>
  );
}
