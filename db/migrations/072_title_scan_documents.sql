-- VIP Motors — Title Scan document metadata.
-- Extracted title data is stored separately from the original uploaded PDF/image.
-- One row per saved scan attachment; the attachment row keeps the original file.
CREATE TABLE IF NOT EXISTS public.title_scan_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL UNIQUE REFERENCES public.attachments (id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE CASCADE,
  title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  content_sha256 text NOT NULL,
  page_count integer NOT NULL DEFAULT 1,
  title_count integer NOT NULL DEFAULT 1,
  selected_title_index integer NOT NULL DEFAULT 1,
  source_kind text NOT NULL DEFAULT 'image',
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  extracted_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  field_status jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_scan_documents_vehicle_idx
  ON public.title_scan_documents (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS title_scan_documents_attachment_idx
  ON public.title_scan_documents (attachment_id);
CREATE INDEX IF NOT EXISTS title_scan_documents_transaction_idx
  ON public.title_scan_documents (title_transaction_id)
  WHERE title_transaction_id IS NOT NULL;

DROP TRIGGER IF EXISTS title_scan_documents_set_updated_at ON public.title_scan_documents;
CREATE TRIGGER title_scan_documents_set_updated_at
  BEFORE UPDATE ON public.title_scan_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
