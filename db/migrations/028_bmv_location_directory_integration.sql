-- VIP Motors — centralized BMV Location Directory integration.
-- Additive only: reuses the existing public.bmv_locations directory and adds
-- historical office snapshots plus full BMV activity fields.

-- ---------------------------------------------------------------- title activity fields
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS submission_date date;

ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_name_snapshot text;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_state_snapshot text;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_street_address_snapshot text;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_city_snapshot text;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_zip_snapshot text;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_phone_snapshot text;

ALTER TABLE public.title_transactions
  DROP CONSTRAINT IF EXISTS title_transactions_transaction_type_check;
ALTER TABLE public.title_transactions
  ADD CONSTRAINT title_transactions_transaction_type_check CHECK (
    transaction_type IN (
      'title_received', 'title_sent', 'dealer_handoff', 'bmv_submission', 'bmv_return',
      'customer_title_transfer', 'title_registration', 'duplicate_title_application',
      'repossession_title_processing', 'title_correction', 'title_reassignment',
      'other_bmv', 'other'
    )
  );

-- ---------------------------------------------------------------- workflow snapshot fields
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_id uuid REFERENCES public.bmv_locations (id) ON DELETE SET NULL;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_name_snapshot text;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_state_snapshot text;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_street_address_snapshot text;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_city_snapshot text;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_zip_snapshot text;
ALTER TABLE public.bmv_workflows
  ADD COLUMN IF NOT EXISTS bmv_location_phone_snapshot text;

CREATE INDEX IF NOT EXISTS bmv_workflows_bmv_location_idx
  ON public.bmv_workflows (bmv_location_id);

-- ---------------------------------------------------------------- normalized duplicate checks
CREATE OR REPLACE FUNCTION public.bmv_directory_normalize(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(lower(coalesce(value, '')), '[^a-z0-9]+', '', 'g');
$$;

-- Preserve every existing office snapshot before any duplicate merge.
UPDATE public.title_transactions t
   SET bmv_location_name_snapshot = COALESCE(t.bmv_location_name_snapshot, b.name),
       bmv_location_state_snapshot = COALESCE(t.bmv_location_state_snapshot, b.state),
       bmv_location_street_address_snapshot = COALESCE(t.bmv_location_street_address_snapshot, b.street_address),
       bmv_location_city_snapshot = COALESCE(t.bmv_location_city_snapshot, b.city),
       bmv_location_zip_snapshot = COALESCE(t.bmv_location_zip_snapshot, b.zip),
       bmv_location_phone_snapshot = COALESCE(t.bmv_location_phone_snapshot, b.phone)
  FROM public.bmv_locations b
 WHERE t.bmv_location_id = b.id
   AND t.bmv_location_name_snapshot IS NULL;

UPDATE public.bmv_workflows w
   SET bmv_location_name_snapshot = COALESCE(w.bmv_location_name_snapshot, b.name),
       bmv_location_state_snapshot = COALESCE(w.bmv_location_state_snapshot, b.state),
       bmv_location_street_address_snapshot = COALESCE(w.bmv_location_street_address_snapshot, b.street_address),
       bmv_location_city_snapshot = COALESCE(w.bmv_location_city_snapshot, b.city),
       bmv_location_zip_snapshot = COALESCE(w.bmv_location_zip_snapshot, b.zip),
       bmv_location_phone_snapshot = COALESCE(w.bmv_location_phone_snapshot, b.phone)
  FROM public.bmv_locations b
 WHERE w.bmv_location_id = b.id
   AND w.bmv_location_name_snapshot IS NULL;

-- Replace the old case-insensitive global name index with per-state normalized
-- name and address indexes. Existing duplicate rows are merged into the oldest
-- active office; historical snapshots already preserve the old office details.
DROP INDEX IF EXISTS public.bmv_locations_name_unique;

DO $$
DECLARE
  dup record;
BEGIN
  FOR dup IN
    WITH ranked AS (
      SELECT id,
             first_value(id) OVER (
               PARTITION BY upper(coalesce(state, '')), public.bmv_directory_normalize(name)
               ORDER BY active DESC, created_at ASC, id ASC
             ) AS keeper_id,
             row_number() OVER (
               PARTITION BY upper(coalesce(state, '')), public.bmv_directory_normalize(name)
               ORDER BY active DESC, created_at ASC, id ASC
             ) AS rn
        FROM public.bmv_locations
    )
    SELECT id, keeper_id FROM ranked WHERE rn > 1
  LOOP
    UPDATE public.title_transactions SET bmv_location_id = dup.keeper_id WHERE bmv_location_id = dup.id;
    UPDATE public.bmv_workflows SET bmv_location_id = dup.keeper_id WHERE bmv_location_id = dup.id;
    DELETE FROM public.bmv_locations WHERE id = dup.id;
  END LOOP;
END $$;

DO $$
DECLARE
  dup record;
BEGIN
  FOR dup IN
    WITH ranked AS (
      SELECT id,
             first_value(id) OVER (
               PARTITION BY upper(coalesce(state, '')),
                            public.bmv_directory_normalize(street_address),
                            public.bmv_directory_normalize(city),
                            public.bmv_directory_normalize(zip)
               ORDER BY active DESC, created_at ASC, id ASC
             ) AS keeper_id,
             row_number() OVER (
               PARTITION BY upper(coalesce(state, '')),
                            public.bmv_directory_normalize(street_address),
                            public.bmv_directory_normalize(city),
                            public.bmv_directory_normalize(zip)
               ORDER BY active DESC, created_at ASC, id ASC
             ) AS rn
        FROM public.bmv_locations
       WHERE public.bmv_directory_normalize(street_address) <> ''
    )
    SELECT id, keeper_id FROM ranked WHERE rn > 1
  LOOP
    UPDATE public.title_transactions SET bmv_location_id = dup.keeper_id WHERE bmv_location_id = dup.id;
    UPDATE public.bmv_workflows SET bmv_location_id = dup.keeper_id WHERE bmv_location_id = dup.id;
    DELETE FROM public.bmv_locations WHERE id = dup.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS bmv_locations_state_name_norm_unique
  ON public.bmv_locations (upper(coalesce(state, '')), public.bmv_directory_normalize(name));

CREATE UNIQUE INDEX IF NOT EXISTS bmv_locations_state_address_norm_unique
  ON public.bmv_locations (
    upper(coalesce(state, '')),
    public.bmv_directory_normalize(street_address),
    public.bmv_directory_normalize(city),
    public.bmv_directory_normalize(zip)
  )
  WHERE public.bmv_directory_normalize(street_address) <> '';

CREATE INDEX IF NOT EXISTS bmv_locations_state_idx ON public.bmv_locations (upper(coalesce(state, '')));
CREATE INDEX IF NOT EXISTS bmv_locations_city_idx ON public.bmv_locations (public.bmv_directory_normalize(city));
CREATE INDEX IF NOT EXISTS bmv_locations_zip_idx ON public.bmv_locations (public.bmv_directory_normalize(zip));

-- ---------------------------------------------------------------- historical snapshot trigger
-- A transaction or workflow stores the office relationship plus a snapshot of
-- the office details at selection time. Later edits to the directory never
-- rewrite those stored values because the trigger only runs when the selected
-- office ID changes.
CREATE OR REPLACE FUNCTION public.set_bmv_location_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  office record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.bmv_location_id IS NOT DISTINCT FROM OLD.bmv_location_id THEN
    RETURN NEW;
  END IF;

  IF NEW.bmv_location_id IS NULL THEN
    NEW.bmv_location_name_snapshot := NULL;
    NEW.bmv_location_state_snapshot := NULL;
    NEW.bmv_location_street_address_snapshot := NULL;
    NEW.bmv_location_city_snapshot := NULL;
    NEW.bmv_location_zip_snapshot := NULL;
    NEW.bmv_location_phone_snapshot := NULL;
    RETURN NEW;
  END IF;

  SELECT id, name, state, street_address, city, zip, phone
    INTO office
    FROM public.bmv_locations
   WHERE id = NEW.bmv_location_id;

  IF FOUND THEN
    NEW.bmv_location_name_snapshot := office.name;
    NEW.bmv_location_state_snapshot := office.state;
    NEW.bmv_location_street_address_snapshot := office.street_address;
    NEW.bmv_location_city_snapshot := office.city;
    NEW.bmv_location_zip_snapshot := office.zip;
    NEW.bmv_location_phone_snapshot := office.phone;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS title_transactions_bmv_location_snapshot ON public.title_transactions;
CREATE TRIGGER title_transactions_bmv_location_snapshot
  BEFORE INSERT OR UPDATE OF bmv_location_id ON public.title_transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_bmv_location_snapshot();

DROP TRIGGER IF EXISTS bmv_workflows_bmv_location_snapshot ON public.bmv_workflows;
CREATE TRIGGER bmv_workflows_bmv_location_snapshot
  BEFORE INSERT OR UPDATE OF bmv_location_id ON public.bmv_workflows
  FOR EACH ROW EXECUTE FUNCTION public.set_bmv_location_snapshot();
