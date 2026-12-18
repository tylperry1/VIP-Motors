-- VIP Motors — Dashboard-managed email provider configuration (additive).
-- The API credential is stored only as AES-256-GCM ciphertext. The encryption
-- key lives in a server-side secret and is never stored in this database.

CREATE TABLE IF NOT EXISTS public.email_provider_config (
  provider text PRIMARY KEY CHECK (provider IN ('brevo')),
  encrypted_api_key text,
  sender_name text NOT NULL DEFAULT 'VIP Motors',
  sender_email text NOT NULL DEFAULT 'tysales26@gmail.com',
  reply_to_email text,
  is_active boolean NOT NULL DEFAULT false,
  configuration_version integer NOT NULL DEFAULT 1 CHECK (configuration_version >= 1),
  last_connection_status text CHECK (
    last_connection_status IS NULL OR last_connection_status IN (
      'connected', 'invalid_api_key', 'sender_configuration_issue',
      'connection_failed', 'configuration_missing', 'disconnected'
    )
  ),
  last_connection_checked_at timestamptz,
  last_successful_connection_at timestamptz,
  last_successful_test_email_at timestamptz,
  disconnected_at timestamptz,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS email_provider_config_set_updated_at ON public.email_provider_config;
CREATE TRIGGER email_provider_config_set_updated_at
  BEFORE UPDATE ON public.email_provider_config
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Ordinary reads use this view so encrypted_api_key is not part of normal
-- application queries. Only the dedicated credential loader reads the base table.
CREATE OR REPLACE VIEW public.email_provider_config_safe AS
SELECT
  provider,
  sender_name,
  sender_email,
  reply_to_email,
  is_active,
  configuration_version,
  last_connection_status,
  last_connection_checked_at,
  last_successful_connection_at,
  last_successful_test_email_at,
  disconnected_at,
  updated_by,
  updated_by_name,
  created_at,
  updated_at
FROM public.email_provider_config;

COMMENT ON COLUMN public.email_provider_config.encrypted_api_key IS
  'AES-256-GCM ciphertext only. Never store or log the plaintext API key.';
