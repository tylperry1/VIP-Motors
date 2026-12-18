-- VIP Motors — Persist safe Brevo connection diagnostics (additive).
-- Stores only sanitized status details. Never store an API key or ciphertext here.

ALTER TABLE public.email_provider_config
  ADD COLUMN IF NOT EXISTS last_connection_http_status integer,
  ADD COLUMN IF NOT EXISTS last_connection_diagnostic text;

DROP VIEW IF EXISTS public.email_provider_config_safe;
CREATE VIEW public.email_provider_config_safe AS
SELECT
  provider,
  sender_name,
  sender_email,
  reply_to_email,
  is_active,
  configuration_version,
  last_connection_status,
  last_connection_checked_at,
  last_connection_http_status,
  last_connection_diagnostic,
  last_successful_connection_at,
  last_successful_test_email_at,
  disconnected_at,
  updated_by,
  updated_by_name,
  created_at,
  updated_at
FROM public.email_provider_config;
