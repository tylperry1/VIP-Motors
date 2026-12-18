-- VIP Motors centralized email template system (additive, non-destructive).
-- Stores editable template wording, version history and delivery logs.
-- The sender identity and master layout live in application code.

CREATE TABLE IF NOT EXISTS public.email_template_library (
  key text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  subject text NOT NULL,
  heading text NOT NULL,
  intro text NOT NULL,
  action_label text NOT NULL DEFAULT '',
  security_note text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.email_template_library_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL REFERENCES public.email_template_library(key) ON DELETE CASCADE,
  version integer NOT NULL,
  subject text NOT NULL,
  heading text NOT NULL,
  intro text NOT NULL,
  action_label text NOT NULL DEFAULT '',
  security_note text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  changed_by uuid,
  changed_by_name text,
  change_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_key, version)
);

CREATE INDEX IF NOT EXISTS email_template_library_versions_key_idx
  ON public.email_template_library_versions (template_key, version DESC);

CREATE TABLE IF NOT EXISTS public.email_template_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL,
  recipient_email text NOT NULL,
  recipient_name text,
  subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped', 'test_sent', 'test_failed')),
  provider_message_id text,
  error_message text,
  is_test boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_template_deliveries_created_idx
  ON public.email_template_deliveries (created_at DESC);

CREATE INDEX IF NOT EXISTS email_template_deliveries_template_idx
  ON public.email_template_deliveries (template_key, created_at DESC);
