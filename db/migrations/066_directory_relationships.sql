-- VIP Motors — Unified Directory relationships.
-- Additive only. Reuses contacts, customers, dealers, bmv_locations and locations.
-- Preserves all existing IDs, relationships, title history and custody records.

-- ---------------------------------------------------------------- shared contact fields
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS preferred_contact_method text,
  ADD COLUMN IF NOT EXISTS mailing_address_line1 text,
  ADD COLUMN IF NOT EXISTS mailing_city text,
  ADD COLUMN IF NOT EXISTS mailing_state text,
  ADD COLUMN IF NOT EXISTS mailing_zip text;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS mailing_address_line1 text,
  ADD COLUMN IF NOT EXISTS mailing_city text,
  ADD COLUMN IF NOT EXISTS mailing_state text,
  ADD COLUMN IF NOT EXISTS mailing_zip text;

ALTER TABLE public.dealers
  ADD COLUMN IF NOT EXISTS dba_name text,
  ADD COLUMN IF NOT EXISTS mailing_address_line1 text,
  ADD COLUMN IF NOT EXISTS mailing_city text,
  ADD COLUMN IF NOT EXISTS mailing_state text,
  ADD COLUMN IF NOT EXISTS mailing_zip text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.contacts'::regclass
       AND conname = 'contacts_preferred_contact_method_check'
  ) THEN
    ALTER TABLE public.contacts
      ADD CONSTRAINT contacts_preferred_contact_method_check CHECK (
        preferred_contact_method IS NULL
        OR preferred_contact_method IN ('phone', 'email', 'mail', 'text', 'any')
      );
  END IF;
END $$;

-- Shared contacts can carry additional relationship roles without creating a
-- second person record. Customer and dealer roles keep their existing meaning.
ALTER TABLE public.contact_roles DROP CONSTRAINT IF EXISTS contact_roles_role_check;
ALTER TABLE public.contact_roles
  ADD CONSTRAINT contact_roles_role_check CHECK (
    role IN ('customer', 'dealer', 'contact', 'dealer_rep', 'bmv_clerk', 'employee', 'other')
  );

-- ---------------------------------------------------------------- organization affiliations
-- A person may belong to many organizations and an organization may have many
-- people. Dealer and BMV office references stay in their authoritative tables.
CREATE TABLE IF NOT EXISTS public.contact_affiliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  organization_type text NOT NULL CHECK (organization_type IN ('dealer', 'bmv_office', 'other')),
  organization_id uuid,
  organization_name text,
  job_title text,
  role_label text,
  is_primary boolean NOT NULL DEFAULT false,
  notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (organization_type = 'dealer' AND organization_id IS NOT NULL)
    OR (organization_type = 'bmv_office' AND organization_id IS NOT NULL)
    OR (organization_type = 'other' AND NULLIF(btrim(COALESCE(organization_name, '')), '') IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS contact_affiliations_unique
  ON public.contact_affiliations (
    contact_id,
    organization_type,
    COALESCE(organization_id::text, ''),
    lower(COALESCE(organization_name, ''))
  );
CREATE INDEX IF NOT EXISTS contact_affiliations_contact_idx ON public.contact_affiliations (contact_id);
CREATE INDEX IF NOT EXISTS contact_affiliations_org_idx
  ON public.contact_affiliations (organization_type, organization_id);

DROP TRIGGER IF EXISTS contact_affiliations_set_updated_at ON public.contact_affiliations;
CREATE TRIGGER contact_affiliations_set_updated_at
  BEFORE UPDATE ON public.contact_affiliations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- dealer locations
-- Dealers keep their primary dealership_location_id. This join table adds more
-- locations for the same dealer organization.
CREATE TABLE IF NOT EXISTS public.dealer_locations (
  dealer_id uuid NOT NULL REFERENCES public.dealers (id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations (id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  label text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dealer_id, location_id)
);
CREATE INDEX IF NOT EXISTS dealer_locations_location_idx ON public.dealer_locations (location_id);

INSERT INTO public.dealer_locations (dealer_id, location_id, is_primary, label)
SELECT d.id, d.dealership_location_id, true, d.dealership_location
  FROM public.dealers d
 WHERE d.dealership_location_id IS NOT NULL
ON CONFLICT (dealer_id, location_id) DO NOTHING;

-- Link each existing dealer contact as the primary contact affiliation.
INSERT INTO public.contact_affiliations
  (contact_id, organization_type, organization_id, organization_name, role_label, is_primary, job_title)
SELECT d.contact_id, 'dealer', d.id, d.name, 'Primary contact', true, NULL
  FROM public.dealers d
 WHERE d.contact_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- BMV office profile fields
ALTER TABLE public.bmv_locations
  ADD COLUMN IF NOT EXISTS branch_identifier text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS mailing_address_line1 text,
  ADD COLUMN IF NOT EXISTS mailing_city text,
  ADD COLUMN IF NOT EXISTS mailing_state text,
  ADD COLUMN IF NOT EXISTS mailing_zip text,
  ADD COLUMN IF NOT EXISTS office_hours text,
  ADD COLUMN IF NOT EXISTS submission_methods text,
  ADD COLUMN IF NOT EXISTS mailing_instructions text,
  ADD COLUMN IF NOT EXISTS appointment_info text,
  ADD COLUMN IF NOT EXISTS internal_processing_notes text;

CREATE INDEX IF NOT EXISTS bmv_locations_email_idx ON public.bmv_locations (lower(COALESCE(email, '')));
CREATE INDEX IF NOT EXISTS bmv_locations_branch_idx ON public.bmv_locations (lower(COALESCE(branch_identifier, '')));

-- ---------------------------------------------------------------- directory documents
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type = ANY (ARRAY[
    'vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense',
    'customer', 'bmv_requirement', 'bmv_library_form', 'payment', 'dealer',
    'title_submission_batch', 'deal', 'contact', 'bmv_office'
  ]));

-- ---------------------------------------------------------------- merge audit
CREATE TABLE IF NOT EXISTS public.directory_merge_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type text NOT NULL CHECK (record_type IN ('contact', 'customer', 'dealer', 'bmv_office', 'location')),
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS directory_merge_log_record_idx
  ON public.directory_merge_log (record_type, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_directory_merge_log_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Directory merge log records are immutable.';
END;
$$;

DROP TRIGGER IF EXISTS directory_merge_log_immutable ON public.directory_merge_log;
CREATE TRIGGER directory_merge_log_immutable
  BEFORE UPDATE OR DELETE ON public.directory_merge_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_directory_merge_log_change();

-- Search support for directory contact lookups.
CREATE INDEX IF NOT EXISTS contacts_job_title_idx
  ON public.contacts (lower(COALESCE(job_title, '')));
