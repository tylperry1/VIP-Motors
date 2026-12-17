-- VIP Motors — central locations directory, BMV locations directory, and
-- title activity fields for the unified Title Management section.
-- Additive only: existing vehicles, title records and title history are kept.

CREATE SCHEMA IF NOT EXISTS legacy;

-- Never destroy an older public.locations table if one still exists.
DO $$
BEGIN
  IF to_regclass('public.locations') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'locations' AND column_name = 'location_name'
     )
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'locations' AND column_name = 'name'
     ) THEN
    IF to_regclass('legacy.locations') IS NULL THEN
      EXECUTE 'ALTER TABLE public.locations SET SCHEMA legacy';
    ELSE
      EXECUTE 'ALTER TABLE public.locations RENAME TO locations_pre_017';
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------- locations
CREATE TABLE IF NOT EXISTS public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS locations_name_unique ON public.locations (lower(name));
CREATE INDEX IF NOT EXISTS locations_active_idx ON public.locations (active);

DROP TRIGGER IF EXISTS locations_set_updated_at ON public.locations;
CREATE TRIGGER locations_set_updated_at
  BEFORE UPDATE ON public.locations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Initial central location directory. Existing values are added below too.
INSERT INTO public.locations (name)
VALUES
  ('VIP Motors IN'),
  ('VIP Motors OH'),
  ('VIP Cincy'),
  ('BMV'),
  ('Customer'),
  ('Another Dealer'),
  ('Other')
ON CONFLICT DO NOTHING;

-- Any location name already used on a vehicle, title record or title history
-- stays selectable. Existing rows are not deleted or rewritten.
INSERT INTO public.locations (name)
SELECT DISTINCT s.name
FROM (
  SELECT btrim(dealership_location) AS name FROM public.vehicles
  UNION SELECT btrim(vehicle_location) FROM public.vehicles
  UNION SELECT btrim(title_location) FROM public.title_records
  UNION SELECT btrim(new_location) FROM public.title_transactions
  UNION SELECT btrim(previous_location) FROM public.title_transactions
) s
WHERE s.name <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.locations l WHERE lower(l.name) = lower(s.name)
  );

-- ---------------------------------------------------------------- BMV locations
CREATE TABLE IF NOT EXISTS public.bmv_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  state text,
  street_address text,
  city text,
  zip text,
  phone text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS bmv_locations_name_unique ON public.bmv_locations (lower(name));
CREATE INDEX IF NOT EXISTS bmv_locations_active_idx ON public.bmv_locations (active);

DROP TRIGGER IF EXISTS bmv_locations_set_updated_at ON public.bmv_locations;
CREATE TRIGGER bmv_locations_set_updated_at
  BEFORE UPDATE ON public.bmv_locations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- relationships
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS vehicle_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS title_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS vehicles_dealership_location_id_idx ON public.vehicles (dealership_location_id);
CREATE INDEX IF NOT EXISTS vehicles_vehicle_location_id_idx ON public.vehicles (vehicle_location_id);
CREATE INDEX IF NOT EXISTS title_records_title_location_id_idx ON public.title_records (title_location_id);

-- Title activity fields. title_transactions stays append-only history.
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS previous_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS new_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS bmv_location_id uuid REFERENCES public.bmv_locations (id) ON DELETE SET NULL;
ALTER TABLE public.title_transactions ADD COLUMN IF NOT EXISTS receipt_number text;
ALTER TABLE public.title_transactions ADD COLUMN IF NOT EXISTS submission_reference text;
ALTER TABLE public.title_transactions ADD COLUMN IF NOT EXISTS destination_state text;
ALTER TABLE public.title_transactions ADD COLUMN IF NOT EXISTS received_from text;

CREATE INDEX IF NOT EXISTS title_transactions_bmv_location_idx ON public.title_transactions (bmv_location_id);

-- ---------------------------------------------------------------- backfill
UPDATE public.vehicles v
   SET dealership_location_id = l.id
  FROM public.locations l
 WHERE v.dealership_location_id IS NULL
   AND v.dealership_location <> ''
   AND lower(l.name) = lower(btrim(v.dealership_location));

UPDATE public.vehicles v
   SET vehicle_location_id = l.id
  FROM public.locations l
 WHERE v.vehicle_location_id IS NULL
   AND v.vehicle_location <> ''
   AND lower(l.name) = lower(btrim(v.vehicle_location));

UPDATE public.title_records t
   SET title_location_id = l.id
  FROM public.locations l
 WHERE t.title_location_id IS NULL
   AND t.title_location IS NOT NULL
   AND btrim(t.title_location) <> ''
   AND lower(l.name) = lower(btrim(t.title_location));

UPDATE public.title_transactions tx
   SET previous_location_id = l.id
  FROM public.locations l
 WHERE tx.previous_location_id IS NULL
   AND tx.previous_location IS NOT NULL
   AND btrim(tx.previous_location) <> ''
   AND lower(l.name) = lower(btrim(tx.previous_location));

UPDATE public.title_transactions tx
   SET new_location_id = l.id
  FROM public.locations l
 WHERE tx.new_location_id IS NULL
   AND tx.new_location IS NOT NULL
   AND btrim(tx.new_location) <> ''
   AND lower(l.name) = lower(btrim(tx.new_location));
