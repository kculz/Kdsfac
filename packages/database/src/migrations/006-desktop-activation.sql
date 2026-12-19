ALTER TABLE devices
  ADD COLUMN activation_expires_at timestamptz;

CREATE TABLE device_activations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  name text NOT NULL,
  activation_key_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  device_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,outlet_id) REFERENCES outlets(tenant_id,id),
  FOREIGN KEY(tenant_id,created_by) REFERENCES users(tenant_id,id),
  FOREIGN KEY(tenant_id,outlet_id,device_id) REFERENCES devices(tenant_id,outlet_id,id),
  UNIQUE(tenant_id,outlet_id,id)
);

CREATE TABLE device_activation_stations (
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  activation_id uuid NOT NULL,
  station_id uuid NOT NULL,
  FOREIGN KEY(tenant_id,outlet_id,activation_id)
    REFERENCES device_activations(tenant_id,outlet_id,id),
  FOREIGN KEY(tenant_id,outlet_id,station_id)
    REFERENCES stations(tenant_id,outlet_id,id),
  PRIMARY KEY(activation_id,station_id)
);

CREATE INDEX device_activations_available
  ON device_activations(expires_at)
  WHERE device_id IS NULL;
