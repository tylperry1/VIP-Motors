-- VIP Motors — reusable bulk actions with recoverable soft deletion.
-- Existing expense soft-delete columns (018) and customer archive columns (019)
-- are reused. Other supported records get matching deleted_at / deleted_by columns.

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.customer_transfers
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.dealers
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS vehicles_deleted_at_idx ON public.vehicles (deleted_at);
CREATE INDEX IF NOT EXISTS title_records_deleted_at_idx ON public.title_records (deleted_at);
CREATE INDEX IF NOT EXISTS title_transactions_deleted_at_idx ON public.title_transactions (deleted_at);
CREATE INDEX IF NOT EXISTS customer_transfers_deleted_at_idx ON public.customer_transfers (deleted_at);
CREATE INDEX IF NOT EXISTS dealers_deleted_at_idx ON public.dealers (deleted_at);
CREATE INDEX IF NOT EXISTS time_entries_deleted_at_idx ON public.time_entries (deleted_at);
CREATE INDEX IF NOT EXISTS attachments_deleted_at_idx ON public.attachments (deleted_at);

-- Time entry audit history now also records administrator restorations.
ALTER TABLE public.time_entry_audits DROP CONSTRAINT IF EXISTS time_entry_audits_action_check;
ALTER TABLE public.time_entry_audits
  ADD CONSTRAINT time_entry_audits_action_check
  CHECK (action IN ('correction', 'deletion', 'creation', 'restoration'));
