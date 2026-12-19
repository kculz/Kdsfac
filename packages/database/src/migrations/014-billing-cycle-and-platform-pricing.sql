-- 014: Monthly/Yearly billing cycles and Super Admin configurable platform pricing

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly'));

CREATE TABLE IF NOT EXISTS platform_pricing_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  base_monthly_minor INT NOT NULL DEFAULT 1000 CHECK (base_monthly_minor >= 0),
  addon_user_minor INT NOT NULL DEFAULT 500 CHECK (addon_user_minor >= 0),
  addon_screen_minor INT NOT NULL DEFAULT 800 CHECK (addon_screen_minor >= 0),
  addon_outlet_minor INT NOT NULL DEFAULT 1000 CHECK (addon_outlet_minor >= 0),
  yearly_months_billed INT NOT NULL DEFAULT 10 CHECK (yearly_months_billed BETWEEN 1 AND 12),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_pricing_settings(id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;
