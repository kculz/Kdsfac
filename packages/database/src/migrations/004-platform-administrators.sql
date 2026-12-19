CREATE TABLE platform_admins (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  totp_secret_ciphertext text NOT NULL,
  last_totp_step bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz
);

CREATE TABLE platform_admin_sessions (
  id uuid PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES platform_admins(id),
  access_hash text NOT NULL UNIQUE,
  refresh_hash text NOT NULL UNIQUE,
  access_expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_admin_sessions_active
  ON platform_admin_sessions(admin_id, refresh_expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE platform_admin_audit_logs (
  id uuid PRIMARY KEY,
  admin_id uuid REFERENCES platform_admins(id),
  action text NOT NULL,
  request_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
