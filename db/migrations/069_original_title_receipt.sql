-- VIP Motors — Original title physical receipt tracking.
-- Additive QA migration. No historical title record is marked received.
-- A scanned copy and physical receipt of the original paper title are separate events.

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS original_title_attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS original_title_received boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS original_title_receipt_date date,
  ADD COLUMN IF NOT EXISTS original_title_received_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS original_title_received_by_name text,
  ADD COLUMN IF NOT EXISTS original_title_received_at timestamptz;

CREATE INDEX IF NOT EXISTS title_records_original_title_attachment_idx
  ON public.title_records (original_title_attachment_id);
