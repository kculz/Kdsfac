ALTER TABLE stations ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version > 0);
ALTER TABLE stations ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE kitchen_tickets ADD COLUMN cancelled_at timestamptz;
INSERT INTO permissions(code) VALUES ('catalog.manage'),('routing.manage'),('staff.manage'),('orders.amend'),('orders.cancel') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT p.tenant_id,p.role_id,n.code FROM role_permissions p CROSS JOIN (VALUES ('catalog.manage'),('routing.manage'),('staff.manage'),('orders.amend'),('orders.cancel')) AS n(code)
WHERE p.permission='devices.manage' AND EXISTS(SELECT 1 FROM role_permissions o WHERE o.tenant_id=p.tenant_id AND o.role_id=p.role_id AND o.permission='orders.write') ON CONFLICT DO NOTHING;
CREATE TABLE device_pairings (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, outlet_id uuid NOT NULL, name text NOT NULL,
 code_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, consumed_at timestamptz,
 device_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,outlet_id) REFERENCES outlets(tenant_id,id),
 FOREIGN KEY(tenant_id,outlet_id,device_id) REFERENCES devices(tenant_id,outlet_id,id),
 UNIQUE(tenant_id,outlet_id,id)
);
CREATE TABLE device_pairing_stations (
 tenant_id uuid NOT NULL,outlet_id uuid NOT NULL,pairing_id uuid NOT NULL,station_id uuid NOT NULL,
 FOREIGN KEY(tenant_id,outlet_id,pairing_id) REFERENCES device_pairings(tenant_id,outlet_id,id),
 FOREIGN KEY(tenant_id,outlet_id,station_id) REFERENCES stations(tenant_id,outlet_id,id),
 PRIMARY KEY(pairing_id,station_id)
);
