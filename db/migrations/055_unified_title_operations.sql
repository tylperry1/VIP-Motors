-- VIP Motors — Unified title operations.
-- Additive only. No existing records, title history, documents, earnings or snapshots are changed.

-- Recorded overrides for the next-action engine. The recommendation stays
-- visible, and an override never changes processing status, custody or ownership.
ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS next_action_override text,
  ADD COLUMN IF NOT EXISTS next_action_override_reason text,
  ADD COLUMN IF NOT EXISTS next_action_overridden_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_action_overridden_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS next_action_overridden_by_name text;

-- Insurance adjuster details used by the unified total-loss transaction workspace.
ALTER TABLE public.insurance_total_loss_details
  ADD COLUMN IF NOT EXISTS adjuster_name text,
  ADD COLUMN IF NOT EXISTS adjuster_phone text,
  ADD COLUMN IF NOT EXISTS adjuster_email text;
