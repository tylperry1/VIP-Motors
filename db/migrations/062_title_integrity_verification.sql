-- VIP Motors — title location verification evidence, deal integrity and deal documents.
-- Additive only. Existing records, IDs, relationships and history are preserved.
-- Every statement is safe to re-run. Rollback notes are at the end.

-- ---------------------------------------------------------------- Title location verification
-- A populated physical location is not proof that the paper title is there.
-- Verification now records who confirmed it, when, and what evidence supports it.
ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS physical_location_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS physical_location_verified_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS physical_location_verified_by_name text,
  ADD COLUMN IF NOT EXISTS physical_location_verification_notes text,
  ADD COLUMN IF NOT EXISTS physical_location_verification_attachment_id uuid REFERENCES public.attachments(id) ON DELETE SET NULL;

-- Preserve existing verified flags. The old schema did not capture evidence, so
-- record only what is known (the time the location row was last updated) and
-- label the source instead of inventing a verifier or evidence document.
UPDATE public.title_records
   SET physical_location_verified_at = COALESCE(physical_location_updated_at, updated_at),
       physical_location_verification_notes = COALESCE(
         physical_location_verification_notes,
         'Verified before evidence fields existed; verifier and evidence were not recorded.'
       )
 WHERE physical_location_verified = true
   AND physical_location_verified_at IS NULL;

CREATE INDEX IF NOT EXISTS title_records_location_verified_by_idx
  ON public.title_records (physical_location_verified_by)
  WHERE physical_location_verified_by IS NOT NULL;

-- A row cannot stay verified without a real location and a verification time.
-- NOT VALID protects existing rows; the block below validates when data permits.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.title_records'::regclass
       AND conname = 'title_records_verified_requires_location'
  ) THEN
    ALTER TABLE public.title_records
      ADD CONSTRAINT title_records_verified_requires_location CHECK (
        physical_location_verified = false
        OR (
          NULLIF(btrim(COALESCE(physical_location, '')), '') IS NOT NULL
          AND physical_location !~* '(unknown|needs verification)'
          AND physical_location_verified_at IS NOT NULL
        )
      ) NOT VALID;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.title_records
     WHERE physical_location_verified = true
       AND (
         NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
         OR physical_location ~* '(unknown|needs verification)'
         OR physical_location_verified_at IS NULL
       )
  ) THEN
    ALTER TABLE public.title_records
      VALIDATE CONSTRAINT title_records_verified_requires_location;
  END IF;
END $$;

-- ---------------------------------------------------------------- Deal number integrity
-- One deal number should identify one deal. The application checks this before
-- every write; the unique index adds a database backstop when existing data is
-- already consistent. If duplicates exist, the migration leaves them untouched
-- for human review and reports it instead of failing or deleting records.
DO $$
DECLARE
  duplicate_groups integer;
BEGIN
  SELECT COUNT(*) INTO duplicate_groups
    FROM (
      SELECT lower(btrim(deal_number))
        FROM public.deals
       WHERE NULLIF(btrim(deal_number), '') IS NOT NULL
       GROUP BY 1
      HAVING COUNT(*) > 1
    ) d;
  IF duplicate_groups = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS deals_number_unique
      ON public.deals (lower(btrim(deal_number)))
      WHERE NULLIF(btrim(deal_number), '') IS NOT NULL;
  ELSE
    RAISE NOTICE 'Deal number duplicates exist in % group(s); deals_number_unique was not created. Review before retrying.', duplicate_groups;
  END IF;
END $$;

-- ---------------------------------------------------------------- Deal documents
-- Documents can be attached directly to a deal without duplicating files that
-- already live on the vehicle, title transaction or customer.
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type = ANY (ARRAY[
    'vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense',
    'customer', 'bmv_requirement', 'bmv_library_form', 'payment', 'dealer',
    'title_submission_batch', 'deal'
  ]));

-- Rollback (only after confirming no rows depend on the new columns/constraint):
-- ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
-- ALTER TABLE public.attachments ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type = ANY (ARRAY[
--   'vehicle','title_record','title_transaction','customer_transfer','expense','customer',
--   'bmv_requirement','bmv_library_form','payment','dealer','title_submission_batch']));
-- DROP INDEX IF EXISTS public.deals_number_unique;
-- ALTER TABLE public.title_records DROP CONSTRAINT IF EXISTS title_records_verified_requires_location;
-- DROP INDEX IF EXISTS public.title_records_location_verified_by_idx;
-- ALTER TABLE public.title_records
--   DROP COLUMN IF EXISTS physical_location_verification_attachment_id,
--   DROP COLUMN IF EXISTS physical_location_verification_notes,
--   DROP COLUMN IF EXISTS physical_location_verified_by_name,
--   DROP COLUMN IF EXISTS physical_location_verified_by,
--   DROP COLUMN IF EXISTS physical_location_verified_at;
