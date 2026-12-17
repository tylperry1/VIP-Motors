-- VIP Motors — timesheet approval workflow and access location columns.
-- Additive only. Hourly earnings still come only from time entries.

-- ---------------------------------------------------------------- Billing / access location
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS attachments_location_idx ON public.attachments (dealership_location_id);

-- ---------------------------------------------------------------- timesheet approvals
ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by_name text,
  ADD COLUMN IF NOT EXISTS approval_note text;

ALTER TABLE public.time_entry_audits DROP CONSTRAINT IF EXISTS time_entry_audits_action_check;
ALTER TABLE public.time_entry_audits
  ADD CONSTRAINT time_entry_audits_action_check
  CHECK (action IN ('correction', 'deletion', 'creation', 'restoration', 'approval', 'approval_removed'));

CREATE INDEX IF NOT EXISTS time_entries_approved_idx ON public.time_entries (user_id, approved_at) WHERE approved_at IS NOT NULL;
