-- VIP Motors — System Health Center persistence (additive).

CREATE TABLE IF NOT EXISTS public.system_health_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service text NOT NULL,
  status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'unavailable', 'not_configured', 'unknown')),
  summary text NOT NULL,
  error_category text,
  duration_ms integer,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_health_checks_service_idx
  ON public.system_health_checks (service, checked_at DESC);
CREATE INDEX IF NOT EXISTS system_health_checks_checked_idx
  ON public.system_health_checks (checked_at DESC);

CREATE TABLE IF NOT EXISTS public.system_health_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service text NOT NULL,
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
  title text NOT NULL,
  detail text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  last_notified_at timestamptz,
  notify_count integer NOT NULL DEFAULT 0,
  resolved_at timestamptz,
  recovery_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS system_health_incidents_one_active_service
  ON public.system_health_incidents (service) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS system_health_incidents_opened_idx
  ON public.system_health_incidents (opened_at DESC);

DROP TRIGGER IF EXISTS system_health_incidents_set_updated_at ON public.system_health_incidents;
CREATE TRIGGER system_health_incidents_set_updated_at
  BEFORE UPDATE ON public.system_health_incidents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.system_alert_settings (
  service text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  notify_email text,
  frequency_minutes integer NOT NULL DEFAULT 60 CHECK (frequency_minutes >= 5),
  escalate_after_minutes integer NOT NULL DEFAULT 240 CHECK (escalate_after_minutes >= 0),
  escalation_email text,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.system_alert_settings (service, enabled, severity, frequency_minutes, escalate_after_minutes) VALUES
  ('database', true, 'critical', 30, 120),
  ('email', true, 'warning', 60, 240),
  ('email_queue', true, 'warning', 60, 240),
  ('password_resets', true, 'warning', 120, 480),
  ('document_storage', true, 'warning', 60, 240),
  ('backups', true, 'critical', 360, 1440)
ON CONFLICT (service) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.system_backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'created', 'failed')),
  destination text,
  file_path text,
  file_name text,
  file_size_bytes bigint,
  sha256 text,
  uploaded_at timestamptz,
  integrity_verified_at timestamptz,
  restore_tested_at timestamptz,
  verification_notes text,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_backup_runs_started_idx
  ON public.system_backup_runs (started_at DESC, status);

-- Safe API error records for application monitoring. No request payloads.
CREATE TABLE IF NOT EXISTS public.system_api_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  method text,
  path text NOT NULL,
  status_code integer NOT NULL,
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_api_errors_created_idx
  ON public.system_api_errors (created_at DESC, module);
