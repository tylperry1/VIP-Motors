-- Additive structured physical title location and custodian fields.
-- Existing location/custodian strings and movement history stay unchanged.
-- No existing location, contact, dealer or title record is duplicated or rewritten.

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS physical_location_type text,
  ADD COLUMN IF NOT EXISTS physical_location_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS physical_custodian_type text,
  ADD COLUMN IF NOT EXISTS physical_custodian_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS physical_custodian_details jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS physical_location_type text,
  ADD COLUMN IF NOT EXISTS physical_location text,
  ADD COLUMN IF NOT EXISTS physical_location_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS physical_custodian_type text,
  ADD COLUMN IF NOT EXISTS physical_custodian text,
  ADD COLUMN IF NOT EXISTS physical_custodian_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS physical_custodian_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS physical_location_updated_at timestamptz;

ALTER TABLE public.title_movements
  ADD COLUMN IF NOT EXISTS location_type text,
  ADD COLUMN IF NOT EXISTS new_location_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS custodian_type text,
  ADD COLUMN IF NOT EXISTS new_custodian_details jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS title_transactions_custody_contact_idx
  ON public.title_transactions (physical_custodian_contact_id)
  WHERE physical_custodian_contact_id IS NOT NULL;
