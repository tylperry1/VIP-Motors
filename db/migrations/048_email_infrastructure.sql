-- VIP Motors — Centralized transactional email infrastructure (additive).

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS invitation_revoked_at timestamptz;

CREATE TABLE IF NOT EXISTS public.email_templates (
  email_type text PRIMARY KEY,
  subject text,
  heading text,
  body text,
  logo_url text,
  footer_text text,
  reply_to text,
  support_contact text,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS email_templates_set_updated_at ON public.email_templates;
CREATE TRIGGER email_templates_set_updated_at
  BEFORE UPDATE ON public.email_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  to_email text NOT NULL,
  to_name text,
  email_type text NOT NULL,
  subject text NOT NULL,
  template_version integer NOT NULL DEFAULT 1,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sending', 'sent', 'delivered', 'bounced', 'failed', 'suppressed')
  ),
  provider text,
  provider_message_id text,
  failure_reason text,
  retry_count integer NOT NULL DEFAULT 0,
  max_retries integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  last_event_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_deliveries_status_idx
  ON public.email_deliveries (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS email_deliveries_recipient_idx
  ON public.email_deliveries (lower(to_email), created_at DESC);
CREATE INDEX IF NOT EXISTS email_deliveries_type_idx
  ON public.email_deliveries (email_type, created_at DESC);
CREATE INDEX IF NOT EXISTS email_deliveries_provider_id_idx
  ON public.email_deliveries (provider_message_id);

DROP TRIGGER IF EXISTS email_deliveries_set_updated_at ON public.email_deliveries;
CREATE TRIGGER email_deliveries_set_updated_at
  BEFORE UPDATE ON public.email_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Webhook receipt log. The provider event id is unique so a replayed webhook
-- cannot change delivery state twice.
CREATE TABLE IF NOT EXISTS public.email_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  status text,
  provider_message_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processing_error text,
  UNIQUE (provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS email_webhook_events_received_idx
  ON public.email_webhook_events (received_at DESC);

ALTER TABLE public.email_deliveries ADD COLUMN IF NOT EXISTS notification_category text;

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  title_assignments boolean NOT NULL DEFAULT true,
  follow_up_reminders boolean NOT NULL DEFAULT true,
  deadline_reminders boolean NOT NULL DEFAULT true,
  weekly_earnings_summary boolean NOT NULL DEFAULT true,
  announcements boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS notification_preferences_set_updated_at ON public.notification_preferences;
CREATE TRIGGER notification_preferences_set_updated_at
  BEFORE UPDATE ON public.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Password-reset monitoring. No raw tokens or arbitrary queried email addresses.
CREATE TABLE IF NOT EXISTS public.password_reset_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (
    event_type IN ('requested', 'unknown_email', 'rate_limited', 'completed', 'failed', 'expired', 'email_failed', 'email_queued')
  ),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  email_delivery_id uuid REFERENCES public.email_deliveries(id) ON DELETE SET NULL,
  reason_category text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_reset_events_created_idx
  ON public.password_reset_events (created_at DESC, event_type);
