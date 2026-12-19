ALTER TABLE tenants
  ADD COLUMN status text NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'pending_payment', 'payment_failed'));

CREATE INDEX tenants_pending_registration
  ON tenants(created_at)
  WHERE status IN ('pending_payment', 'payment_failed');
