-- Master Admin, two-factor authentication, audit trail and platform refresh.

-- ---------------------------------------------------------------- roles
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('master_admin', 'admin', 'manager', 'user'));

-- Existing administrators become Master Admins (the dealership owner).
UPDATE users SET role = 'master_admin' WHERE role = 'admin';

-- ---------------------------------------------------------------- two-factor
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_pending_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_last_step bigint;

CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_recovery_codes_user_idx ON user_recovery_codes (user_id, used_at);

-- A short-lived, single-use challenge issued after a correct password so the
-- second factor cannot be replayed.
CREATE TABLE IF NOT EXISTS auth_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose text NOT NULL DEFAULT 'login_mfa' CHECK (purpose IN ('login_mfa', 'reauth')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_challenges_user_idx ON auth_challenges (user_id, created_at DESC);

-- Failed and successful authentication attempts, used for lockouts and stats.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  ip text,
  outcome text NOT NULL CHECK (outcome IN ('success', 'failure', 'locked')),
  stage text NOT NULL CHECK (stage IN ('password', 'mfa', 'recovery')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_attempts_created_idx ON auth_attempts (created_at DESC);
CREATE INDEX IF NOT EXISTS auth_attempts_user_idx ON auth_attempts (user_id, created_at DESC);

-- ---------------------------------------------------------------- policy
CREATE TABLE IF NOT EXISTS security_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enforce_platform boolean NOT NULL DEFAULT false,
  require_master_admin boolean NOT NULL DEFAULT true,
  require_admin boolean NOT NULL DEFAULT false,
  require_manager boolean NOT NULL DEFAULT false,
  require_user boolean NOT NULL DEFAULT false,
  grace_period_days integer NOT NULL DEFAULT 14 CHECK (grace_period_days BETWEEN 0 AND 365),
  enforcement_started_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO security_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- audit
CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_email text,
  target_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  target_email text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_type_idx ON audit_log (event_type, created_at DESC);

-- Audit records are append-only: ordinary users (and application code) cannot
-- rewrite or delete them.
CREATE OR REPLACE FUNCTION reject_audit_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();

-- ---------------------------------------------------------------- platform state
CREATE TABLE IF NOT EXISTS platform_refreshes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('dashboard', 'cache', 'services', 'status', 'full')),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text,
  duration_ms integer,
  initiated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  initiated_by_email text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS platform_refreshes_started_idx ON platform_refreshes (started_at DESC);

CREATE TABLE IF NOT EXISTS platform_state (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_state (key, value)
VALUES
  ('cache_version', '{"version": 1}'::jsonb),
  ('last_refresh', '{}'::jsonb),
  ('health', '{}'::jsonb)
ON CONFLICT (key) DO NOTHING;
