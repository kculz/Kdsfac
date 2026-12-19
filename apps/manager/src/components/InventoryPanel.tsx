import { useEffect, useState } from "react";
import { inventoryItemSchema, type InventoryItem } from "@kdsfac/contracts";

type RequestFn = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;

function formatMinor(amount: number, currency: string) {
  try {
    const fmt = new Intl.NumberFormat("en", { style: "currency", currency });
    const scale = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(amount / 10 ** scale);
  } catch {
    return `${currency} ${(amount / 100).toFixed(2)}`;
  }
}

function toMinor(text: string, currency: string) {
  if (!text.trim()) return 0;
  const scale =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0)
    throw new Error("Enter a valid non-negative cost");
  return Math.round(n * 10 ** scale);
}

export function InventoryPanel({
  request,
  canWrite,
  onChanged,
}: {
  request: RequestFn;
  canWrite: boolean;
  onChanged: () => Promise<void>;
}) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [unit, setUnit] = useState("pcs");
  const [stockQuantity, setStockQuantity] = useState("0");
  const [unitCost, setUnitCost] = useState("0.00");
  const [currency, setCurrency] = useState("USD");
  const [lowStockThreshold, setLowStockThreshold] = useState("5");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const res = await request("/inventory");
    setItems(inventoryItemSchema.array().parse(res));
  }

  useEffect(() => {
    void load().catch((e) => setMessage((e as Error).message));
  }, []);

  function selectItem(item: InventoryItem | null) {
    setEditing(item);
    setName(item?.name ?? "");
    setSku(item?.sku ?? "");
    setUnit(item?.unit ?? "pcs");
    setStockQuantity(item ? String(item.stockQuantity) : "0");
    setUnitCost(item ? (item.unitCostMinor / 100).toFixed(2) : "0.00");
    setCurrency(item?.currency ?? "USD");
    setLowStockThreshold(item ? String(item.lowStockThreshold) : "5");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const payload = {
        name: name.trim(),
        sku: sku.trim(),
        unit: unit.trim() || "pcs",
        stockQuantity: Number(stockQuantity) || 0,
        unitCostMinor: toMinor(unitCost, currency),
        currency: currency.toUpperCase(),
        lowStockThreshold: Number(lowStockThreshold) || 0,
      };
      if (editing) {
        await request(`/inventory/${editing.id}`, payload, undefined, "PATCH");
        setMessage("Inventory item updated");
      } else {
        await request("/inventory", payload, undefined, "POST");
        setMessage("Inventory item created");
      }
      selectItem(null);
      await load();
      await onChanged();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function adjust(id: string, delta: number) {
    setBusy(true);
    setMessage("");
    try {
      await request(`/inventory/${id}/adjust`, { delta }, undefined, "POST");
      await load();
      await onChanged();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const lowStockCount = items.filter(
    (i) => i.active && i.stockQuantity <= i.lowStockThreshold,
  ).length;

  return (
    <section className="cfg-page">
      <div className="cfg-split">
        <form className="cfg-card" onSubmit={(e) => void save(e)}>
          <div className="cfg-list-head">
            <h3>{editing ? "Edit Inventory Item" : "Add Inventory Ingredient"}</h3>
            {editing && (
              <button
                type="button"
                className="secondary cfg-row-btn"
                onClick={() => selectItem(null)}
              >
                + New
              </button>
            )}
          </div>
          <p className="muted">
            Optional stock tracking for recipes. Link these ingredients to menu
            items to auto-deduct stock and calculate COGS on submitted orders.
          </p>
          <label>
            Ingredient / item name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chicken Breast, Burger Bun, Cooking Oil"
              maxLength={100}
              required
            />
          </label>
          <div className="field-row">
            <label>
              SKU / code (optional)
              <input
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="ING-001"
                maxLength={64}
              />
            </label>
            <label>
              Unit
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="pcs, kg, g, L"
                maxLength={32}
                required
              />
            </label>
          </div>
          <div className="field-row">
            <label>
              Current stock quantity
              <input
                type="number"
                step="any"
                min="0"
                value={stockQuantity}
                onChange={(e) => setStockQuantity(e.target.value)}
                required
              />
            </label>
            <label>
              Low stock alert at
              <input
                type="number"
                step="any"
                min="0"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="field-row">
            <label>
              Unit cost
              <input
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                inputMode="decimal"
                placeholder="1.25"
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
          <button disabled={busy || !canWrite}>
            {editing ? "Update inventory item" : "Save inventory item"}
          </button>
        </form>

        <div className="cfg-card">
          <div className="cfg-list-head">
            <h3>Outlet Stock Directory</h3>
            <span className="cfg-count">
              {items.length} items
              {lowStockCount > 0 ? ` · ${lowStockCount} low` : ""}
            </span>
          </div>
          {items.length === 0 ? (
            <p className="muted">
              No inventory items yet. Small-scale outlets can skip inventory
              completely, or add ingredients here to link recipes.
            </p>
          ) : (
            <div className="cfg-list">
              {items.map((item) => {
                const isLow = item.stockQuantity <= item.lowStockThreshold;
                return (
                  <div
                    key={item.id}
                    className={`cfg-list-row ${editing?.id === item.id ? "cfg-row-active" : ""}`}
                  >
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.stockQuantity} {item.unit} ·{" "}
                        {formatMinor(item.unitCostMinor, item.currency)}/
                        {item.unit}
                        {item.sku ? ` · ${item.sku}` : ""}
                      </small>
                    </div>
                    <div className="cfg-row-right">
                      {isLow && (
                        <span className="cfg-pill cfg-pill-warn">Low</span>
                      )}
                      <button
                        type="button"
                        className="secondary cfg-row-btn"
                        disabled={busy || !canWrite}
                        onClick={() => void adjust(item.id, 10)}
                        title="Restock +10"
                      >
                        +10
                      </button>
                      <button
                        type="button"
                        className="secondary cfg-row-btn"
                        onClick={() => selectItem(item)}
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
      {message && (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </section>
  );
}
