ALTER TABLE tenants
  ADD COLUMN country text,
  ADD COLUMN region text,
  ADD COLUMN phone text;

CREATE TABLE auth_login_challenges (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_login_challenges_expiry
  ON auth_login_challenges(expires_at);
