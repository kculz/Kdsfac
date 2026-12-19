-- 011: Menu extras/toppings, prep time range, optional inventory/recipes, order COGS snapshot, and staff salaries/management

ALTER TABLE menu_items
  ADD COLUMN IF NOT EXISTS min_prep_minutes INT CHECK (min_prep_minutes IS NULL OR min_prep_minutes >= 0),
  ADD COLUMN IF NOT EXISTS max_prep_minutes INT CHECK (max_prep_minutes IS NULL OR max_prep_minutes >= 0),
  ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cost_minor BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS menu_item_extras (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_item_extras_menu
  ON menu_item_extras(tenant_id, outlet_id, menu_item_id);

CREATE TABLE IF NOT EXISTS inventory_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'pcs',
  stock_quantity NUMERIC(14,3) NOT NULL DEFAULT 0,
  unit_cost_minor BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  low_stock_threshold NUMERIC(14,3) NOT NULL DEFAULT 5,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_items_outlet
  ON inventory_items(tenant_id, outlet_id, active);

CREATE TABLE IF NOT EXISTS menu_item_recipes (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  inventory_item_id UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  quantity_per_unit NUMERIC(14,3) NOT NULL CHECK (quantity_per_unit > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (menu_item_id, inventory_item_id)
);

CREATE INDEX IF NOT EXISTS idx_menu_item_recipes_menu
  ON menu_item_recipes(tenant_id, outlet_id, menu_item_id);

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS unit_cost_minor BIGINT NOT NULL DEFAULT 0;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS monthly_salary_minor BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS salary_currency TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;
