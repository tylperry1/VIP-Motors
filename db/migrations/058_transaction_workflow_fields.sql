-- Additive, backward-compatible transaction-level workflow fields.
-- Existing title_transactions keep NULL values and continue using the legacy
-- title-record fallback in the application. No historical row is rewritten.

ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS processing_status text,
  ADD COLUMN IF NOT EXISTS assigned_employee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS next_required_action text,
  ADD COLUMN IF NOT EXISTS follow_up_date date,
  ADD COLUMN IF NOT EXISTS status_entered_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS title_transactions_processing_status_idx
  ON public.title_transactions (processing_status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS title_transactions_assigned_employee_idx
  ON public.title_transactions (assigned_employee_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.title_transaction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.title_transactions(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  description text NOT NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_transaction_events_transaction_idx
  ON public.title_transaction_events (transaction_id, created_at DESC);

CREATE INDEX IF NOT EXISTS title_transaction_events_vehicle_idx
  ON public.title_transaction_events (vehicle_id, created_at DESC);

-- Rollback (only if the new fields are not yet in use):
-- DROP TABLE IF EXISTS public.title_transaction_events;
-- DROP INDEX IF EXISTS public.title_transactions_assigned_employee_idx;
-- DROP INDEX IF EXISTS public.title_transactions_processing_status_idx;
-- ALTER TABLE public.title_transactions
--   DROP COLUMN IF EXISTS completed_by,
--   DROP COLUMN IF EXISTS completed_at,
--   DROP COLUMN IF EXISTS status_entered_at,
--   DROP COLUMN IF EXISTS follow_up_date,
--   DROP COLUMN IF EXISTS next_required_action,
--   DROP COLUMN IF EXISTS assigned_employee_id,
--   DROP COLUMN IF EXISTS processing_status;
