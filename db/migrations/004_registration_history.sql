-- Vehicle registration history: provider registry, retrieved events and search audit.

CREATE TABLE IF NOT EXISTS registration_providers (
  code text PRIMARY KEY,
  display_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('state', 'commercial', 'nmvtis')),
  state_code text CHECK (state_code IS NULL OR char_length(state_code) = 2),
  description text,
  required_env text[] NOT NULL DEFAULT '{}',
  docs_url text,
  supports_plate_search boolean NOT NULL DEFAULT false,
  supports_history boolean NOT NULL DEFAULT false,
  is_enabled boolean NOT NULL DEFAULT true,
  last_checked_at timestamptz,
  last_status text NOT NULL DEFAULT 'unknown' CHECK (last_status IN ('unknown', 'configured', 'not_configured', 'error')),
  last_status_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS registration_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  state_code text NOT NULL CHECK (char_length(state_code) = 2),
  registration_date date,
  expiration_date date,
  plate_number text,
  plate_type text,
  plate_year integer,
  registration_type text,
  record_status text NOT NULL DEFAULT 'unknown' CHECK (record_status IN ('current', 'expired', 'unknown')),
  source_type text NOT NULL CHECK (
    source_type IN ('government', 'licensed_third_party', 'nmvtis', 'manual')
  ),
  provider_code text NOT NULL,
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN ('verified', 'unverified', 'conflict')
  ),
  verification_date date,
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  source_reference text,
  raw_summary jsonb,
  conflict_note text,
  document_id uuid REFERENCES documents (id) ON DELETE SET NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS registration_events_vehicle_idx ON registration_events (vehicle_id, registration_date DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS registration_events_state_idx ON registration_events (state_code);

-- Deduplication: a provider's record for a vehicle/state/date/plate is stored once.
CREATE UNIQUE INDEX IF NOT EXISTS registration_events_dedupe_unique
  ON registration_events (
    vehicle_id,
    provider_code,
    state_code,
    COALESCE(registration_date, DATE '0001-01-01'),
    COALESCE(plate_number, '')
  );

CREATE TABLE IF NOT EXISTS registration_lookups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid REFERENCES vehicles (id) ON DELETE SET NULL,
  vin text,
  plate_number text,
  provider_code text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'no_records', 'not_configured', 'error')),
  http_status integer,
  duration_ms integer,
  message text,
  records_found integer NOT NULL DEFAULT 0,
  requested_by uuid REFERENCES users (id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS registration_lookups_vehicle_idx ON registration_lookups (vehicle_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS registration_lookups_provider_idx ON registration_lookups (provider_code, requested_at DESC);

DROP TRIGGER IF EXISTS registration_providers_set_updated_at ON registration_providers;
CREATE TRIGGER registration_providers_set_updated_at
  BEFORE UPDATE ON registration_providers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS registration_events_set_updated_at ON registration_events;
CREATE TRIGGER registration_events_set_updated_at
  BEFORE UPDATE ON registration_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Seed the provider registry. None of these ship with credentials; each adapter
-- reports its own configuration state until the dealership supplies access.
INSERT INTO registration_providers (code, display_name, kind, state_code, description, required_env, supports_plate_search, supports_history)
VALUES
  ('in_bmv_dealer', 'Indiana BMV dealer services', 'state', 'IN',
   'Indiana dealer registration records, requested through the dealership''s authorized BMV dealer access.',
   ARRAY['IN_BMV_API_URL', 'IN_BMV_DEALER_ID', 'IN_BMV_API_KEY'], true, true),
  ('oh_bmv', 'Ohio BMV', 'state', 'OH',
   'Ohio registration record lookups. Ohio returns the most recent registration, not a full history.',
   ARRAY['OH_BMV_API_URL', 'OH_BMV_API_KEY'], false, false),
  ('ky_tc', 'Kentucky Transportation Cabinet', 'state', 'KY',
   'Kentucky vehicle record access through authorized dealer services, where the dealership holds access.',
   ARRAY['KY_TC_API_URL', 'KY_TC_API_KEY'], false, false),
  ('nmvtis', 'NMVTIS provider', 'nmvtis', NULL,
   'Title history, brands, odometer and salvage data. Title information is reported separately from registration data.',
   ARRAY['NMVTIS_API_URL', 'NMVTIS_API_KEY', 'NMVTIS_PROVIDER_NAME'], false, true),
  ('commercial_history', 'Commercial vehicle history provider', 'commercial', NULL,
   'Licensed provider for historical registration events, where the provider''s contract permits dealership access.',
   ARRAY['VEHICLE_HISTORY_API_URL', 'VEHICLE_HISTORY_API_KEY', 'VEHICLE_HISTORY_PROVIDER_NAME'], true, true)
ON CONFLICT (code) DO NOTHING;
