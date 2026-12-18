-- VIP Motors — title operations follow-up, waiting-on tracking and BMV submission batches.
-- Additive and backward compatible. Existing title, movement, submission and payroll records are preserved.

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS action_due_date date,
  ADD COLUMN IF NOT EXISTS waiting_on text,
  ADD COLUMN IF NOT EXISTS waiting_reason text,
  ADD COLUMN IF NOT EXISTS follow_up_date date,
  ADD COLUMN IF NOT EXISTS last_follow_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS follow_up_notes text;

CREATE INDEX IF NOT EXISTS title_records_follow_up_idx
  ON public.title_records (follow_up_date)
  WHERE follow_up_date IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS title_records_action_due_idx
  ON public.title_records (action_due_date)
  WHERE action_due_date IS NOT NULL AND deleted_at IS NULL;

-- A submission batch groups ready titles for one BMV trip. Each title still
-- receives its own title_transactions row, title_bmv_submissions row and earning.
CREATE TABLE IF NOT EXISTS public.title_submission_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_number text NOT NULL UNIQUE,
  bmv_location_id uuid REFERENCES public.bmv_locations(id) ON DELETE SET NULL,
  bmv_location_name text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'partially_completed', 'completed')),
  submission_date date,
  notes text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text,
  submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_by_name text,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.title_submission_batch_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.title_submission_batches(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  title_transaction_id uuid REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  vin text NOT NULL,
  processing_status text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'failed', 'rejected')),
  submission_id uuid REFERENCES public.title_bmv_submissions(id) ON DELETE SET NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, vehicle_id)
);

CREATE INDEX IF NOT EXISTS title_submission_batch_items_batch_idx
  ON public.title_submission_batch_items (batch_id);

CREATE INDEX IF NOT EXISTS title_submission_batch_items_vehicle_idx
  ON public.title_submission_batch_items (vehicle_id);

-- Allow batch-level documents on the existing attachments table.
ALTER TABLE attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type IN (
  'vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense', 'customer',
  'bmv_requirement', 'bmv_library_form', 'payment', 'dealer', 'title_submission_batch'
));
