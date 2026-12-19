CREATE TABLE platform_admin_auth_challenges (
  id uuid PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES platform_admins(id),
  challenge_hash text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  email_otp_hash text,
  email_otp_expires_at timestamptz,
  email_otp_sent_at timestamptz,
  email_otp_sends integer NOT NULL DEFAULT 0 CHECK (email_otp_sends BETWEEN 0 AND 3),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_admin_auth_challenges_expiry
  ON platform_admin_auth_challenges(expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE platform_email_outbox (
  id uuid PRIMARY KEY,
  recipient text NOT NULL,
  subject text NOT NULL,
  text_body text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_email_outbox_pending
  ON platform_email_outbox(next_attempt_at, created_at)
  WHERE sent_at IS NULL;
