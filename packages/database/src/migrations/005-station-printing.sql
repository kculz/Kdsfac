INSERT INTO permissions(code) VALUES ('printing.manage') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT p.tenant_id,p.role_id,'printing.manage'
FROM role_permissions p
WHERE p.permission='devices.manage'
  AND EXISTS (
    SELECT 1 FROM role_permissions o
    WHERE o.tenant_id=p.tenant_id
      AND o.role_id=p.role_id
      AND o.permission='orders.write'
  )
ON CONFLICT DO NOTHING;

ALTER TABLE devices
  ADD COLUMN print_agent_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE station_printers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  station_id uuid NOT NULL,
  agent_device_id uuid NOT NULL,
  printer_name text NOT NULL,
  transport text NOT NULL CHECK(transport IN ('network','usb','bluetooth')),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,outlet_id,station_id) REFERENCES stations(tenant_id,outlet_id,id),
  FOREIGN KEY(tenant_id,outlet_id,agent_device_id) REFERENCES devices(tenant_id,outlet_id,id),
  UNIQUE(tenant_id,outlet_id,station_id),
  UNIQUE(tenant_id,outlet_id,id)
);

CREATE UNIQUE INDEX IF NOT EXISTS kitchen_tickets_scope_id
  ON kitchen_tickets(tenant_id,outlet_id,id);

CREATE TABLE kitchen_print_jobs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  printer_id uuid NOT NULL,
  station_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  source text NOT NULL CHECK(source IN ('automatic','manual_reprint')),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','claimed','printed','failed','uncertain')),
  payload jsonb NOT NULL,
  claimed_by_device_id uuid,
  claim_until timestamptz,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  printed_at timestamptz,
  FOREIGN KEY(tenant_id,outlet_id,printer_id) REFERENCES station_printers(tenant_id,outlet_id,id),
  FOREIGN KEY(tenant_id,outlet_id,ticket_id) REFERENCES kitchen_tickets(tenant_id,outlet_id,id),
  FOREIGN KEY(tenant_id,outlet_id,claimed_by_device_id) REFERENCES devices(tenant_id,outlet_id,id)
);

CREATE UNIQUE INDEX one_automatic_print_per_ticket
  ON kitchen_print_jobs(tenant_id,outlet_id,ticket_id)
  WHERE source='automatic';

CREATE INDEX kitchen_print_jobs_claim
  ON kitchen_print_jobs(printer_id,created_at,id)
  WHERE status='queued';

CREATE INDEX kitchen_print_jobs_expiry
  ON kitchen_print_jobs(tenant_id,outlet_id,claim_until)
  WHERE status='claimed';

CREATE INDEX kitchen_print_jobs_history
  ON kitchen_print_jobs(printer_id,created_at DESC,id DESC);
