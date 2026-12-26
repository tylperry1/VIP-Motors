-- VIP Motors — Centralized Locations extension.
-- Additive only. Reuses existing locations, bmv_locations, contact_affiliations,
-- dealer_locations, attachments and title custody history tables.

-- ---------------------------------------------------------------- locations profile fields
ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS location_type text,
  ADD COLUMN IF NOT EXISTS organization_type text,
  ADD COLUMN IF NOT EXISTS organization_id uuid,
  ADD COLUMN IF NOT EXISTS organization_name text,
  ADD COLUMN IF NOT EXISTS street_address text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS zip text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS office_hours text,
  ADD COLUMN IF NOT EXISTS mailing_instructions text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

UPDATE public.locations
   SET location_type = CASE WHEN is_dealership THEN 'dealership' ELSE 'other' END
 WHERE location_type IS NULL;

ALTER TABLE public.locations
  ALTER COLUMN location_type SET DEFAULT 'dealership';

ALTER TABLE public.locations
  ALTER COLUMN location_type SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.locations'::regclass
       AND conname = 'locations_location_type_check'
  ) THEN
    ALTER TABLE public.locations
      ADD CONSTRAINT locations_location_type_check CHECK (
        location_type IN ('dealership', 'mailing', 'internal_storage', 'employee_custodian', 'other')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS locations_type_state_idx
  ON public.locations (location_type, upper(COALESCE(state, '')));
CREATE INDEX IF NOT EXISTS locations_organization_idx
  ON public.locations (organization_type, organization_id);

-- ---------------------------------------------------------------- location contacts
-- A shared contact can belong to a dealership, BMV office, central location or
-- another organization. Existing dealer and BMV links keep their IDs.
DO $$
DECLARE
  constraint_row record;
BEGIN
  FOR constraint_row IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.contact_affiliations'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%organization_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.contact_affiliations DROP CONSTRAINT %I', constraint_row.conname);
  END LOOP;
END $$;

ALTER TABLE public.contact_affiliations
  ADD CONSTRAINT contact_affiliations_organization_check CHECK (
    (organization_type = 'dealer' AND organization_id IS NOT NULL)
    OR (organization_type = 'bmv_office' AND organization_id IS NOT NULL)
    OR (organization_type = 'location' AND organization_id IS NOT NULL)
    OR (organization_type = 'other' AND NULLIF(btrim(COALESCE(organization_name, '')), '') IS NOT NULL)
  );

-- ---------------------------------------------------------------- location documents
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type = ANY (ARRAY[
    'vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense',
    'customer', 'bmv_requirement', 'bmv_library_form', 'payment', 'dealer',
    'title_submission_batch', 'deal', 'contact', 'bmv_office', 'location'
  ]));
