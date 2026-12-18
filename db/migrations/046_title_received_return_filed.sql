-- VIP Motors — title receipt, return and filing details for the unified workflow.
-- Additive only. Existing title records and historical dates are preserved.

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS filed_at date,
  ADD COLUMN IF NOT EXISTS final_disposition text;

CREATE INDEX IF NOT EXISTS title_records_filed_at_idx
  ON public.title_records (filed_at DESC)
  WHERE filed_at IS NOT NULL AND deleted_at IS NULL;
