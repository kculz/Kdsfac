-- 013: Capacity-based pricing plans (Free vs Base + scalable add-ons for users, screens, and outlets)

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS plan_tier TEXT NOT NULL DEFAULT 'base' CHECK (plan_tier IN ('free', 'base')),
  ADD COLUMN IF NOT EXISTS extra_users INT NOT NULL DEFAULT 0 CHECK (extra_users >= 0),
  ADD COLUMN IF NOT EXISTS extra_screens INT NOT NULL DEFAULT 0 CHECK (extra_screens >= 0),
  ADD COLUMN IF NOT EXISTS extra_outlets INT NOT NULL DEFAULT 0 CHECK (extra_outlets >= 0);
