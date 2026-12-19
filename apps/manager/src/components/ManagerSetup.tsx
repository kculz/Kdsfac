import { useEffect, useState } from "react";
import { PasswordInput } from "./PasswordInput.js";
import {
  inventoryItemSchema,
  menuItemSchema,
  outletSummarySchema,
  stationSchema,
  type InventoryItem,
  type MenuItem,
  type OutletSummary,
  type Station,
  type SessionContext,
} from "@kdsfac/contracts";

type Request = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;

export type ConfigSection = "outlets" | "stations" | "menu" | "staff";

interface StaffMember {
  id: string;
  email: string;
  bundle: string;
  monthlySalaryMinor?: number;
  salaryCurrency?: string;
  disabled?: boolean;
  outletIds?: string[];
  outlets?: Array<{ id: string; name: string }>;
}

interface ExtraDraft {
  id?: string;
  name: string;
  priceText: string;
  active: boolean;
}

interface RecipeDraft {
  inventoryItemId: string;
  quantityText: string;
}

function minorUnits(text: string, currency: string) {
  const scale =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const match = text.trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!match || (match[2]?.length ?? 0) > scale)
    throw new Error("Enter a valid amount for this currency");
  const result =
    BigInt(match[1]!) * 10n ** BigInt(scale) +
    BigInt((match[2] ?? "").padEnd(scale, "0") || "0");
  if (result > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Amount is too large");
  return Number(result);
}

function priceText(amount: number, currency: string) {
  const scale =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const value = BigInt(Math.max(0, Math.round(amount))),
    factor = 10n ** BigInt(scale);
  return scale
    ? `${value / factor}.${String(value % factor).padStart(scale, "0")}`
    : String(value);
}

export function ManagerSetup({
  section,
  request,
  context,
  onSwitch,
  onChanged,
}: {
  section: ConfigSection;
  request: Request;
  context: SessionContext;
  onSwitch: (id: string) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const permissions = context.principal.permissions,
    canWrite = context.server.canWrite,
    isFreePlan = context.entitlements?.planTier === "free",
    canTrackInventory = context.entitlements?.features.inventory ?? true,
    canConfigureStations = context.entitlements?.features.stations ?? true;

  const [stations, setStations] = useState<Station[]>([]),
    [items, setItems] = useState<MenuItem[]>([]),
    [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]),
    [staff, setStaff] = useState<StaffMember[]>([]),
    [outlets, setOutlets] = useState<OutletSummary[]>([]);

  // Outlets & Stations state
  const [editingOutlet, setEditingOutlet] = useState<OutletSummary | null>(null),
    [outletName, setOutletName] = useState(""),
    [outletAddress, setOutletAddress] = useState(""),
    [outletContactPerson, setOutletContactPerson] = useState(""),
    [outletContactPhone, setOutletContactPhone] = useState(""),
    [outletContactEmail, setOutletContactEmail] = useState(""),
    [stationName, setStationName] = useState(""),
    [editingStation, setEditingStation] = useState<Station | null>(null);

  // Menu Item state
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null),
    [itemName, setItemName] = useState(""),
    [stationId, setStationId] = useState(""),
    [price, setPrice] = useState(""),
    [cost, setCost] = useState("0.00"),
    [currency, setCurrency] = useState("USD"),
    [minPrep, setMinPrep] = useState(""),
    [maxPrep, setMaxPrep] = useState(""),
    [trackInventory, setTrackInventory] = useState(false),
    [extras, setExtras] = useState<ExtraDraft[]>([]),
    [newExtraName, setNewExtraName] = useState(""),
    [newExtraPrice, setNewExtraPrice] = useState(""),
    [recipe, setRecipe] = useState<RecipeDraft[]>([]),
    [newRecipeInvId, setNewRecipeInvId] = useState(""),
    [newRecipeQty, setNewRecipeQty] = useState("1"),
    [active, setActive] = useState(true);

  // Staff Management state
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [bundle, setBundle] = useState<"cook" | "cashier" | "manager">("cook"),
    [monthlySalary, setMonthlySalary] = useState("0.00"),
    [salaryCurrency, setSalaryCurrency] = useState("USD"),
    [assignedOutletIds, setAssignedOutletIds] = useState<string[]>([
      context.outlet.id,
    ]),
    [staffDisabled, setStaffDisabled] = useState(false);

  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  async function load() {
    await Promise.all([
      (section === "stations" || section === "menu") &&
      permissions.some((p) =>
        ["routing.manage", "catalog.manage", "devices.manage"].includes(p),
      )
        ? request("/stations").then((v) =>
            setStations(stationSchema.array().parse(v)),
          )
        : Promise.resolve(),
      section === "menu" && permissions.includes("catalog.manage")
        ? request("/catalog/items").then((v) =>
            setItems(menuItemSchema.array().parse(v)),
          )
        : Promise.resolve(),
      section === "menu" &&
      permissions.includes("catalog.manage") &&
      canTrackInventory
        ? request("/inventory")
            .then((v) => setInventoryItems(inventoryItemSchema.array().parse(v)))
            .catch(() => setInventoryItems([]))
        : Promise.resolve(),
      section === "staff" && permissions.includes("staff.manage")
        ? request("/staff").then((v) => setStaff(v as StaffMember[]))
        : Promise.resolve(),
      (section === "outlets" || section === "staff") &&
      permissions.includes("outlets.create")
        ? request("/outlets")
            .then((v) => setOutlets(outletSummarySchema.array().parse(v)))
            .catch(() => {})
        : Promise.resolve(),
    ]);
  }

  useEffect(() => {
    setMessage("");
    setAssignedOutletIds([context.outlet.id]);
    void load().catch((e) => setMessage((e as Error).message));
  }, [section, context.outlet.id]);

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
    const cur = item?.currency ?? "USD";
    setCurrency(cur);
    setPrice(item ? priceText(item.priceMinor, cur) : "");
    setCost(item ? priceText(item.costMinor ?? 0, cur) : "0.00");
    setMinPrep(
      item?.minPrepMinutes !== undefined && item?.minPrepMinutes !== null
        ? String(item.minPrepMinutes)
        : "",
    );
    setMaxPrep(
      item?.maxPrepMinutes !== undefined && item?.maxPrepMinutes !== null
        ? String(item.maxPrepMinutes)
        : "",
    );
    setTrackInventory(Boolean(item?.trackInventory));
    setExtras(
      (item?.extras ?? []).map((ex) => ({
        id: ex.id,
        name: ex.name,
        priceText: priceText(ex.priceMinor, cur),
        active: ex.active,
      })),
    );
    setRecipe(
      (item?.recipe ?? []).map((r) => ({
        inventoryItemId: r.inventoryItemId,
        quantityText: String(r.quantityPerUnit),
      })),
    );
    setActive(item?.active ?? true);
  }

  function chooseOutlet(outlet: OutletSummary | null) {
    setEditingOutlet(outlet);
    setOutletName(outlet?.name ?? "");
    setOutletAddress(outlet?.address ?? "");
    setOutletContactPerson(outlet?.contactPerson ?? "");
    setOutletContactPhone(outlet?.contactPhone ?? "");
    setOutletContactEmail(outlet?.contactEmail ?? "");
  }

  function chooseStation(id: string) {
    const station = stations.find((s) => s.id === id) ?? null;
    setEditingStation(station);
    setStationName(station?.name ?? "");
  }

  function chooseStaff(member: StaffMember | null) {
    setEditingStaff(member);
    if (!member) {
      setEmail("");
      setPassword("");
      setBundle("cook");
      setMonthlySalary("0.00");
      setSalaryCurrency("USD");
      setAssignedOutletIds([context.outlet.id]);
      setStaffDisabled(false);
      return;
    }
    setEmail(member.email);
    setPassword("");
    const normalized = member.bundle.toLowerCase();
    setBundle(
      normalized === "cashier" || normalized === "manager" ? normalized : "cook",
    );
    const cur = member.salaryCurrency || "USD";
    setSalaryCurrency(cur);
    setMonthlySalary(priceText(member.monthlySalaryMinor ?? 0, cur));
    setAssignedOutletIds(
      member.outletIds?.length ? member.outletIds : [context.outlet.id],
    );
    setStaffDisabled(Boolean(member.disabled));
  }

  function toggleOutletAssignment(outletId: string) {
    setAssignedOutletIds((prev) =>
      prev.includes(outletId)
        ? prev.length > 1
          ? prev.filter((id) => id !== outletId)
          : prev
        : [...prev, outletId],
    );
  }

  function addExtra() {
    if (!newExtraName.trim()) return;
    setExtras((prev) => [
      ...prev,
      {
        name: newExtraName.trim(),
        priceText: newExtraPrice.trim() || "0.00",
        active: true,
      },
    ]);
    setNewExtraName("");
    setNewExtraPrice("");
  }

  function addRecipeIngredient() {
    if (!newRecipeInvId || !(Number(newRecipeQty) > 0)) return;
    setRecipe((prev) => {
      const exists = prev.some((r) => r.inventoryItemId === newRecipeInvId);
      if (exists) {
        return prev.map((r) =>
          r.inventoryItemId === newRecipeInvId
            ? { ...r, quantityText: newRecipeQty }
            : r,
        );
      }
      return [
        ...prev,
        { inventoryItemId: newRecipeInvId, quantityText: newRecipeQty },
      ];
    });
    setNewRecipeInvId("");
    setNewRecipeQty("1");
  }

  const stationNameById = (id: string) =>
    stations.find((s) => s.id === id)?.name ?? "Unassigned";

  const inventoryById = (id: string) =>
    inventoryItems.find((i) => i.id === id);

  const availableOutlets: OutletSummary[] = outlets.length
    ? outlets
    : [
        {
          id: context.outlet.id,
          name: context.outlet.name,
          address: "",
          contactPhone: "",
          contactEmail: "",
          contactPerson: "",
          staffCount: 0,
          deviceCount: 0,
          menuCount: 0,
          inventoryCount: 0,
        },
      ];

  return (
    <section className="manager-setup cfg-page">
      {section === "outlets" && permissions.includes("outlets.create") && (
        <div className="cfg-split">
          <form
            className="cfg-card"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const payload = {
                  name: outletName.trim(),
                  address: outletAddress.trim(),
                  contactPerson: outletContactPerson.trim(),
                  contactPhone: outletContactPhone.trim(),
                  contactEmail: outletContactEmail.trim(),
                };
                if (editingOutlet) {
                  await request(
                    `/outlets/${editingOutlet.id}`,
                    payload,
                    crypto.randomUUID(),
                    "PATCH",
                  );
                  chooseOutlet(null);
                  setMessage("Outlet details updated");
                } else {
                  const created = (await request(
                    "/outlets",
                    payload,
                    crypto.randomUUID(),
                  )) as { id: string };
                  chooseOutlet(null);
                  await onSwitch(created.id);
                }
              });
            }}
          >
            <div className="cfg-list-head">
              <h3>{editingOutlet ? "Edit Outlet Details" : "Create Outlet"}</h3>
              {editingOutlet && (
                <button
                  type="button"
                  className="secondary cfg-row-btn"
                  onClick={() => chooseOutlet(null)}
                >
                  + New
                </button>
              )}
            </div>
            <p className="muted">
              Each outlet manages its own staff, terminal devices, menus and
              inventory independently.
            </p>
            <label>
              Outlet name
              <input
                value={outletName}
                onChange={(e) => setOutletName(e.target.value)}
                placeholder="e.g. Main Outlet, Downtown Kitchen"
                maxLength={100}
                required
              />
            </label>
            <label>
              Street / physical address
              <input
                value={outletAddress}
                onChange={(e) => setOutletAddress(e.target.value)}
                placeholder="e.g. 14 Samora Machel Ave, Harare"
                maxLength={250}
              />
            </label>
            <label>
              Contact person / branch manager
              <input
                value={outletContactPerson}
                onChange={(e) => setOutletContactPerson(e.target.value)}
                placeholder="e.g. Tendai Moyo"
                maxLength={120}
              />
            </label>
            <div className="field-row">
              <label>
                Contact phone
                <input
                  type="tel"
                  value={outletContactPhone}
                  onChange={(e) => setOutletContactPhone(e.target.value)}
                  placeholder="+263771234567"
                  maxLength={40}
                />
              </label>
              <label>
                Contact email
                <input
                  type="email"
                  value={outletContactEmail}
                  onChange={(e) => setOutletContactEmail(e.target.value)}
                  placeholder="branch@business.com"
                  maxLength={254}
                />
              </label>
            </div>
            <button disabled={busy || !canWrite}>
              {editingOutlet ? "Save outlet details" : "Create and open outlet"}
            </button>
          </form>

          <div className="cfg-card">
            <div className="cfg-list-head">
              <h3>Independent Outlets</h3>
              <span className="cfg-count">{availableOutlets.length} total</span>
            </div>
            <div className="cfg-list">
              {availableOutlets.map((o) => {
                const activeOutlet = o.id === context.outlet.id;
                return (
                  <div
                    key={o.id}
                    className={`cfg-list-row cfg-outlet-card ${activeOutlet ? "cfg-row-active" : ""}`}
                  >
                    <div className="cfg-outlet-info">
                      <div className="cfg-outlet-title-row">
                        <strong>{o.name}</strong>
                        {activeOutlet && (
                          <span className="cfg-pill cfg-pill-lime">Active</span>
                        )}
                      </div>
                      {(o.address || o.contactPerson) && (
                        <small>
                          {[o.address, o.contactPerson]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      )}
                      {(o.contactPhone || o.contactEmail) && (
                        <small>
                          {[o.contactPhone, o.contactEmail]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      )}
                      <div className="cfg-outlet-metrics">
                        <span>{o.staffCount} staff</span>
                        <span>{o.deviceCount} devices</span>
                        <span>{o.menuCount} menu</span>
                        <span>{o.inventoryCount} stock</span>
                      </div>
                    </div>
                    <div className="cfg-row-right">
                      <button
                        type="button"
                        className="secondary cfg-row-btn"
                        onClick={() => chooseOutlet(o)}
                      >
                        Edit
                      </button>
                      {!activeOutlet && (
                        <button
                          type="button"
                          className="secondary cfg-row-btn"
                          disabled={busy}
                          onClick={() =>
                            void onSwitch(o.id).catch((err) =>
                              setMessage(err.message),
                            )
                          }
                        >
                          Manage
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {section === "stations" && permissions.includes("routing.manage") && (
        <div className="cfg-split">
          <form
            className="cfg-card"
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
            <h3>{editingStation ? "Edit Station" : "Add Kitchen Station"}</h3>
            <p className="muted">
              Define preparation stations (e.g. Grill, Fryer, Bar, Pastry) used
              to route menu items and KDS screens.
            </p>
            <label>
              Station mode
              <select
                aria-label="Edit station"
                value={editingStation?.id ?? ""}
                onChange={(e) => chooseStation(e.target.value)}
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
                placeholder="e.g. Hot Grill"
                required
                maxLength={100}
              />
            </label>
            <button disabled={busy || !canWrite}>
              {editingStation ? "Update station" : "Save station"}
            </button>
          </form>

          <div className="cfg-card">
            <div className="cfg-list-head">
              <h3>Configured Stations</h3>
              <span className="cfg-count">{stations.length} stations</span>
            </div>
            {stations.length === 0 ? (
              <p className="muted">
                No preparation stations yet. Create your first station on the
                left.
              </p>
            ) : (
              <div className="cfg-list">
                {stations.map((s) => (
                  <div
                    key={s.id}
                    className={`cfg-list-row ${editingStation?.id === s.id ? "cfg-row-active" : ""}`}
                  >
                    <div>
                      <strong>{s.name}</strong>
                      <small>v{s.version}</small>
                    </div>
                    <button
                      type="button"
                      className="secondary cfg-row-btn"
                      onClick={() => chooseStation(s.id)}
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === "menu" && permissions.includes("catalog.manage") && (
        <div className="cfg-split">
          <form
            className="cfg-card"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const minVal = minPrep.trim() ? Number(minPrep) : null;
                const maxVal = maxPrep.trim() ? Number(maxPrep) : null;
                if (
                  minVal !== null &&
                  maxVal !== null &&
                  maxVal < minVal
                ) {
                  throw new Error(
                    "Max prep time must be greater than or equal to min prep time",
                  );
                }
                const fields = {
                  name: itemName,
                  ...(canConfigureStations && stationId ? { stationId } : {}),
                  priceMinor: minorUnits(price, currency),
                  costMinor: cost.trim() ? minorUnits(cost, currency) : 0,
                  currency,
                  minPrepMinutes: minVal,
                  maxPrepMinutes: maxVal,
                  trackInventory: canTrackInventory ? trackInventory : false,
                  extras: extras.map((ex) => ({
                    ...(ex.id ? { id: ex.id } : {}),
                    name: ex.name,
                    priceMinor: minorUnits(ex.priceText || "0", currency),
                    active: ex.active,
                  })),
                  recipe:
                    canTrackInventory && trackInventory
                      ? recipe.map((r) => ({
                          inventoryItemId: r.inventoryItemId,
                          quantityPerUnit: Number(r.quantityText),
                        }))
                      : [],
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
            <div className="cfg-list-head">
              <h3>{editingItem ? "Edit Menu Item" : "Add Menu Item"}</h3>
              {editingItem && (
                <button
                  type="button"
                  className="secondary cfg-row-btn"
                  onClick={() => chooseItem("")}
                >
                  + New
                </button>
              )}
            </div>
            <label>
              Menu item name
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="e.g. Grilled Chicken Burger"
                maxLength={100}
                required
              />
            </label>
            {canConfigureStations && (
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
            )}

            <div className="field-row">
              <label>
                Selling price
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="9.50"
                  inputMode="decimal"
                  required
                />
              </label>
              <label>
                Unit cost (COGS)
                <input
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  placeholder="3.50"
                  inputMode="decimal"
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

            <div className="field-row">
              <label>
                Min prep time (min)
                <input
                  type="number"
                  min="0"
                  max="600"
                  value={minPrep}
                  onChange={(e) => setMinPrep(e.target.value)}
                  placeholder="e.g. 10"
                />
              </label>
              <label>
                Max prep time (min)
                <input
                  type="number"
                  min="0"
                  max="600"
                  value={maxPrep}
                  onChange={(e) => setMaxPrep(e.target.value)}
                  placeholder="e.g. 20"
                />
              </label>
            </div>

            {/* Extras / Toppings */}
            <div className="cfg-subbox">
              <div className="cfg-subbox-head">
                <strong>Extras &amp; Toppings</strong>
                <small>Optional add-ons with extra price</small>
              </div>
              <div className="cfg-inline-add">
                <input
                  value={newExtraName}
                  onChange={(e) => setNewExtraName(e.target.value)}
                  placeholder="Extra name (e.g. Extra Cheese)"
                />
                <input
                  value={newExtraPrice}
                  onChange={(e) => setNewExtraPrice(e.target.value)}
                  placeholder="Price (1.50)"
                  inputMode="decimal"
                  style={{ maxWidth: 110 }}
                />
                <button
                  type="button"
                  className="secondary cfg-row-btn"
                  onClick={addExtra}
                >
                  + Add
                </button>
              </div>
              {extras.length > 0 && (
                <div className="cfg-chip-list">
                  {extras.map((ex, idx) => (
                    <span className="cfg-item-chip" key={`${ex.name}-${idx}`}>
                      + {ex.name} ({currency} {ex.priceText})
                      <button
                        type="button"
                        onClick={() =>
                          setExtras((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Remove ${ex.name}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Optional Inventory / Recipe Link (Base Plan+) */}
            {canTrackInventory && (
              <div className="cfg-subbox">
                <label className="station-choice" style={{ marginBottom: 4 }}>
                  <input
                    type="checkbox"
                    checked={trackInventory}
                    onChange={(e) => setTrackInventory(e.target.checked)}
                  />
                  Link to Inventory (Recipe stock deduction)
                </label>
                <small className="muted">
                  Leave unchecked for simple menus without stock tracking. When
                  enabled, linked ingredients deduct automatically on order
                  submit.
                </small>

                {trackInventory && (
                  <div style={{ marginTop: 10 }}>
                    {inventoryItems.length === 0 ? (
                      <p className="muted" style={{ margin: 0 }}>
                        No inventory items in this outlet yet. Add ingredients in
                        the Inventory &amp; Stock section first.
                      </p>
                    ) : (
                      <>
                        <div className="cfg-inline-add">
                          <select
                            value={newRecipeInvId}
                            onChange={(e) => setNewRecipeInvId(e.target.value)}
                          >
                            <option value="">Select ingredient…</option>
                            {inventoryItems.map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {inv.name} ({inv.stockQuantity} {inv.unit})
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            step="any"
                            min="0.001"
                            value={newRecipeQty}
                            onChange={(e) => setNewRecipeQty(e.target.value)}
                            placeholder="Qty"
                            style={{ maxWidth: 92 }}
                          />
                          <button
                            type="button"
                            className="secondary cfg-row-btn"
                            onClick={addRecipeIngredient}
                          >
                            + Link
                          </button>
                        </div>
                        {recipe.length > 0 && (
                          <div className="cfg-chip-list">
                            {recipe.map((r) => {
                              const inv = inventoryById(r.inventoryItemId);
                              return (
                                <span
                                  className="cfg-item-chip"
                                  key={r.inventoryItemId}
                                >
                                  {inv?.name ?? r.inventoryItemId.slice(0, 6)} ×{" "}
                                  {r.quantityText} {inv?.unit ?? ""}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRecipe((prev) =>
                                        prev.filter(
                                          (x) =>
                                            x.inventoryItemId !==
                                            r.inventoryItemId,
                                        ),
                                      )
                                    }
                                    aria-label="Remove ingredient"
                                  >
                                    ×
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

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
            <button
              disabled={
                busy ||
                !canWrite ||
                (canConfigureStations && !isFreePlan && !stations.length)
              }
            >
              {editingItem ? "Update menu item" : "Save menu item"}
            </button>
          </form>

          <div className="cfg-card">
            <div className="cfg-list-head">
              <h3>Menu Catalog</h3>
              <span className="cfg-count">{items.length} items</span>
            </div>
            {items.length === 0 ? (
              <p className="muted">
                {stations.length === 0
                  ? "Create a kitchen station first, then add menu items."
                  : "No menu items yet. Add your first item on the left."}
              </p>
            ) : (
              <div className="cfg-list">
                {items.map((item) => {
                  const prepLabel =
                    item.minPrepMinutes != null || item.maxPrepMinutes != null
                      ? `${item.minPrepMinutes ?? 0}–${item.maxPrepMinutes ?? item.minPrepMinutes ?? 0}m`
                      : null;
                  return (
                    <div
                      key={item.id}
                      className={`cfg-list-row ${editingItem?.id === item.id ? "cfg-row-active" : ""}`}
                    >
                      <div>
                        <strong>{item.name}</strong>
                        <small>
                          {stationNameById(item.stationId)} · {item.currency}{" "}
                          {priceText(item.priceMinor, item.currency)}
                          {prepLabel ? ` · ⏱ ${prepLabel}` : ""}
                          {item.extras?.length
                            ? ` · +${item.extras.length} extra${item.extras.length === 1 ? "" : "s"}`
                            : ""}
                          {item.trackInventory ? " · Recipe linked" : ""}
                        </small>
                      </div>
                      <div className="cfg-row-right">
                        <span
                          className={`cfg-pill ${item.active ? "cfg-pill-lime" : "cfg-pill-muted"}`}
                        >
                          {item.active ? "Active" : "Archived"}
                        </span>
                        <button
                          type="button"
                          className="secondary cfg-row-btn"
                          onClick={() => chooseItem(item.id)}
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {section === "staff" && permissions.includes("staff.manage") && (
        <div className="cfg-split">
          <form
            className="cfg-card"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const salaryMinor = monthlySalary.trim()
                  ? minorUnits(monthlySalary, salaryCurrency)
                  : 0;
                if (editingStaff) {
                  await request(
                    `/staff/${editingStaff.id}`,
                    {
                      bundle,
                      monthlySalaryMinor: salaryMinor,
                      salaryCurrency: salaryCurrency.toUpperCase(),
                      outletIds: assignedOutletIds,
                      disabled: staffDisabled,
                    },
                    crypto.randomUUID(),
                    "PATCH",
                  );
                  chooseStaff(null);
                  setMessage("Staff member updated");
                } else {
                  await request(
                    "/staff",
                    {
                      email,
                      password,
                      bundle,
                      monthlySalaryMinor: salaryMinor,
                      salaryCurrency: salaryCurrency.toUpperCase(),
                      outletIds: assignedOutletIds,
                    },
                    crypto.randomUUID(),
                  );
                  chooseStaff(null);
                  setMessage("Staff account created");
                }
              });
            }}
          >
            <div className="cfg-list-head">
              <h3>
                {editingStaff ? "Edit Staff Member" : "Add Staff Member"}
              </h3>
              {editingStaff && (
                <button
                  type="button"
                  className="secondary cfg-row-btn"
                  onClick={() => chooseStaff(null)}
                >
                  + New
                </button>
              )}
            </div>
            <p className="muted">
              Assign roles, multi-outlet access and monthly salary (used in
              Profit &amp; Sales net profit calculations).
            </p>
            <label>
              Staff email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
                placeholder="name@business.com"
                disabled={Boolean(editingStaff)}
                required
              />
            </label>
            {!editingStaff && (
              <div className="password-field-group">
                <label htmlFor="initial-staff-password">
                  Initial staff password
                </label>
                <PasswordInput
                  id="initial-staff-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={12}
                  maxLength={256}
                  autoComplete="new-password"
                  placeholder="At least 12 characters"
                  required
                />
              </div>
            )}
            <label>
              Role / access bundle
              <select
                aria-label="Access bundle"
                value={bundle}
                onChange={(e) =>
                  setBundle(e.target.value as "cook" | "cashier" | "manager")
                }
              >
                <option value="cook">Cook (Kitchen display)</option>
                <option value="cashier">Cashier (Orders &amp; sales)</option>
                <option value="manager">Kitchen manager (Full outlet)</option>
              </select>
            </label>

            <div className="field-row">
              <label>
                Monthly salary (optional)
                <input
                  value={monthlySalary}
                  onChange={(e) => setMonthlySalary(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </label>
              <label>
                Currency
                <input
                  value={salaryCurrency}
                  onChange={(e) =>
                    setSalaryCurrency(e.target.value.toUpperCase())
                  }
                  minLength={3}
                  maxLength={3}
                  pattern="[A-Z]{3}"
                  required
                />
              </label>
            </div>

            <div className="cfg-subbox">
              <div className="cfg-subbox-head">
                <strong>Assigned Outlets</strong>
                <small>Select one or more outlets</small>
              </div>
              <div className="cfg-outlet-checks">
                {availableOutlets.map((o) => (
                  <label className="station-choice" key={o.id}>
                    <input
                      type="checkbox"
                      checked={assignedOutletIds.includes(o.id)}
                      onChange={() => toggleOutletAssignment(o.id)}
                    />
                    {o.name}
                  </label>
                ))}
              </div>
            </div>

            {editingStaff && (
              <label className="station-choice">
                <input
                  type="checkbox"
                  checked={staffDisabled}
                  onChange={(e) => setStaffDisabled(e.target.checked)}
                />
                Disable account (blocks sign-in)
              </label>
            )}

            <button disabled={busy || !canWrite}>
              {editingStaff ? "Update staff member" : "Create staff account"}
            </button>
          </form>

          <div className="cfg-card">
            <div className="cfg-list-head">
              <h3>Team Directory</h3>
              <span className="cfg-count">{staff.length} members</span>
            </div>
            {staff.length === 0 ? (
              <p className="muted">
                No staff accounts created for this tenant yet.
              </p>
            ) : (
              <div className="cfg-list">
                {staff.map((s) => (
                  <div
                    key={s.id}
                    className={`cfg-list-row ${editingStaff?.id === s.id ? "cfg-row-active" : ""}`}
                  >
                    <div>
                      <strong>{s.email}</strong>
                      <small>
                        {(s.outlets ?? []).map((o) => o.name).join(", ") ||
                          context.outlet.name}
                        {s.monthlySalaryMinor
                          ? ` · ${s.salaryCurrency || "USD"} ${priceText(s.monthlySalaryMinor, s.salaryCurrency || "USD")}/mo`
                          : ""}
                      </small>
                    </div>
                    <div className="cfg-row-right">
                      <span
                        className={`cfg-pill ${s.disabled ? "cfg-pill-muted" : "cfg-pill-lime"}`}
                      >
                        {s.disabled ? "Disabled" : s.bundle}
                      </span>
                      <button
                        type="button"
                        className="secondary cfg-row-btn"
                        onClick={() => chooseStaff(s)}
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {message && (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </section>
  );
}
