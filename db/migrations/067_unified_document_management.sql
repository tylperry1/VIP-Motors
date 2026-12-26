-- VIP Motors — Unified Document Management.
-- Additive only. Reuses the existing attachments table and private storage.
-- Preserves all existing attachment IDs, storage paths and entity links.

-- ---------------------------------------------------------------- attachment ownership and version metadata
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS parent_attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz,
  ADD COLUMN IF NOT EXISTS superseded_by_attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_at timestamptz,
  ADD COLUMN IF NOT EXISTS replaced_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS content_sha256 text;

-- Backfill vehicle ownership from the existing authoritative entity links.
UPDATE public.attachments a
   SET vehicle_id = a.entity_id
 WHERE a.vehicle_id IS NULL
   AND a.entity_type = 'vehicle';

UPDATE public.attachments a
   SET vehicle_id = t.vehicle_id
  FROM public.title_records t
 WHERE a.vehicle_id IS NULL
   AND a.entity_type = 'title_record'
   AND t.id = a.entity_id;

UPDATE public.attachments a
   SET vehicle_id = t.vehicle_id
  FROM public.title_transactions t
 WHERE a.vehicle_id IS NULL
   AND a.entity_type = 'title_transaction'
   AND t.id = a.entity_id;

UPDATE public.attachments a
   SET vehicle_id = ct.vehicle_id
  FROM public.customer_transfers ct
 WHERE a.vehicle_id IS NULL
   AND a.entity_type = 'customer_transfer'
   AND ct.id = a.entity_id;

UPDATE public.attachments a
   SET vehicle_id = d.vehicle_id
  FROM public.deals d
 WHERE a.vehicle_id IS NULL
   AND a.entity_type = 'deal'
   AND d.id = a.entity_id;

CREATE INDEX IF NOT EXISTS attachments_vehicle_idx
  ON public.attachments (vehicle_id, created_at DESC)
  WHERE vehicle_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS attachments_original_title_idx
  ON public.attachments (vehicle_id, created_at DESC)
  WHERE category = 'original_title' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS attachments_content_sha256_idx
  ON public.attachments (content_sha256)
  WHERE content_sha256 IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS attachments_superseded_idx
  ON public.attachments (superseded_at)
  WHERE superseded_at IS NOT NULL;

-- ---------------------------------------------------------------- explicit transaction links
-- A single stored document can be linked to one or more title transactions
-- without copying the file or creating another attachment row.
CREATE TABLE IF NOT EXISTS public.attachment_transaction_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES public.attachments (id) ON DELETE CASCADE,
  title_transaction_id uuid NOT NULL REFERENCES public.title_transactions (id) ON DELETE CASCADE,
  linked_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  unlinked_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  unlinked_at timestamptz,
  UNIQUE (attachment_id, title_transaction_id)
);

CREATE INDEX IF NOT EXISTS attachment_transaction_links_tx_idx
  ON public.attachment_transaction_links (title_transaction_id)
  WHERE unlinked_at IS NULL;
CREATE INDEX IF NOT EXISTS attachment_transaction_links_attachment_idx
  ON public.attachment_transaction_links (attachment_id);

-- ---------------------------------------------------------------- per-document audit history
CREATE TABLE IF NOT EXISTS public.attachment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES public.attachments (id) ON DELETE CASCADE,
  action text NOT NULL,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attachment_history_attachment_idx
  ON public.attachment_history (attachment_id, created_at DESC);

-- Existing documents remain valid and visible. Record a baseline history row
-- only when a document has no history yet, so the migration is repeatable.
INSERT INTO public.attachment_history (attachment_id, action, actor_id, details, created_at)
SELECT a.id, 'uploaded', a.uploaded_by, jsonb_build_object('backfilled', true), a.created_at
  FROM public.attachments a
 WHERE NOT EXISTS (SELECT 1 FROM public.attachment_history h WHERE h.attachment_id = a.id)
ON CONFLICT DO NOTHING;
