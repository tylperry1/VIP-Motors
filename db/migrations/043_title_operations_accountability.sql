-- VIP Motors — Title Operations & Accountability System (additive)
-- Adds processing lifecycle, physical title custody, movements, exceptions,
-- document checklists, aging settings and BMV proof metadata. Historical rows
-- are preserved; existing title_status values remain valid.

ALTER TABLE public.title_records
  ADD COLUMN IF NOT EXISTS processing_status text NOT NULL DEFAULT 'awaiting_original_title',
  ADD COLUMN IF NOT EXISTS title_transaction_type text,
  ADD COLUMN IF NOT EXISTS assigned_employee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status_entered_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS next_required_action text,
  ADD COLUMN IF NOT EXISTS physical_location text,
  ADD COLUMN IF NOT EXISTS physical_custodian text,
  ADD COLUMN IF NOT EXISTS physical_custodian_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS physical_location_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS physical_location_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS previous_physical_location text,
  ADD COLUMN IF NOT EXISTS previous_physical_custodian text;

-- Map legacy statuses once when the new column is first installed.
UPDATE public.title_records tr
   SET processing_status = CASE
         WHEN tr.title_status = 'waiting_to_receive' THEN 'awaiting_original_title'
         WHEN tr.title_status = 'at_bmv' THEN 'submitted_to_bmv'
         WHEN tr.title_status = 'with_customer' THEN 'completed'
         WHEN tr.title_status = 'with_dealer' THEN 'awaiting_return'
         WHEN tr.title_status = 'issue' THEN 'exception_needs_attention'
         WHEN tr.title_status = 'sent_out' THEN 'awaiting_return'
         WHEN tr.title_status = 'completed' THEN 'completed'
         ELSE 'title_received'
       END,
       physical_location = COALESCE(NULLIF(btrim(tr.physical_location), ''), NULLIF(btrim(tr.title_location), ''), 'Unknown / Needs Verification'),
       previous_physical_location = COALESCE(tr.previous_physical_location, tr.title_location),
       physical_location_updated_at = COALESCE(tr.physical_location_updated_at, tr.updated_at)
 WHERE tr.processing_status = 'awaiting_original_title'
   AND (tr.title_status IS NOT NULL AND tr.title_status <> 'waiting_to_receive' OR NULLIF(btrim(tr.title_location), '') IS NOT NULL);

UPDATE public.title_records
   SET processing_status = 'awaiting_original_title'
 WHERE processing_status IS NULL;

ALTER TABLE public.title_bmv_submissions
  ADD COLUMN IF NOT EXISTS confirmation_number text,
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS fees_amount numeric(10,2),
  ADD COLUMN IF NOT EXISTS proof_notes text,
  ADD COLUMN IF NOT EXISTS proof_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS proof_updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- Configurable physical custody locations.
CREATE TABLE IF NOT EXISTS public.title_custody_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  is_system boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS title_custody_locations_name_unique
  ON public.title_custody_locations (lower(name));

INSERT INTO public.title_custody_locations (name, sort_order, is_system) VALUES
  ('Auction', 10, true),
  ('In Transit', 20, true),
  ('Dealership Office', 30, true),
  ('Title Processing Desk', 40, true),
  ('Employee Possession', 50, true),
  ('Indiana BMV', 60, true),
  ('Ohio BMV', 70, true),
  ('Kentucky County Clerk', 80, true),
  ('Customer', 90, true),
  ('Dealer', 100, true),
  ('Filing Cabinet / Storage', 110, true),
  ('Unknown / Needs Verification', 999, true)
ON CONFLICT DO NOTHING;

-- Permanent chain-of-custody history.
CREATE TABLE IF NOT EXISTS public.title_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  title_transaction_id uuid REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  vin text,
  previous_location text,
  new_location text NOT NULL,
  previous_custodian text,
  new_custodian text,
  released_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  released_by_name text,
  received_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  received_by_name text,
  moved_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  notes text,
  attachment_id uuid REFERENCES public.attachments(id) ON DELETE SET NULL,
  handoff_required boolean NOT NULL DEFAULT false,
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  acknowledged_by_name text,
  acknowledgment_note text,
  dealership_location_id uuid REFERENCES public.locations(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS title_movements_vehicle_idx ON public.title_movements (vehicle_id, moved_at DESC);
CREATE INDEX IF NOT EXISTS title_movements_record_idx ON public.title_movements (title_record_id, moved_at DESC);

-- Processing stage history for aging and full timeline.
CREATE TABLE IF NOT EXISTS public.title_processing_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  from_status text,
  to_status text NOT NULL,
  changed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  changed_by_name text,
  note text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS title_processing_history_vehicle_idx ON public.title_processing_history (vehicle_id, changed_at DESC);

-- Title exceptions.
CREATE TABLE IF NOT EXISTS public.title_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  exception_type text NOT NULL,
  description text NOT NULL,
  priority text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'open',
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_employee_name text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  opened_by_name text,
  resolution_notes text,
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_by_name text,
  dealership_location_id uuid REFERENCES public.locations(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS title_exceptions_vehicle_idx ON public.title_exceptions (vehicle_id, status);

CREATE TABLE IF NOT EXISTS public.title_exception_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exception_id uuid NOT NULL REFERENCES public.title_exceptions(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  note text,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Configurable document requirements by state / transaction type / vehicle type.
CREATE TABLE IF NOT EXISTS public.title_document_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_code text NOT NULL,
  transaction_type text,
  vehicle_type text,
  name text NOT NULL,
  description text,
  required boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 100,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS title_document_requirements_lookup_idx
  ON public.title_document_requirements (state_code, transaction_type, active);

CREATE TABLE IF NOT EXISTS public.title_document_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.title_document_requirements(id) ON DELETE CASCADE,
  reason text NOT NULL,
  overridden_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  overridden_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vehicle_id, requirement_id)
);

-- Internal aging alert thresholds.
CREATE TABLE IF NOT EXISTS public.title_aging_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  warning_days integer NOT NULL DEFAULT 3,
  alert_days integer NOT NULL DEFAULT 7,
  overdue_days integer NOT NULL DEFAULT 14,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.title_aging_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- A stable history entry is written on every manual application stage change.
CREATE OR REPLACE FUNCTION public.log_title_processing_status_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.processing_status IS DISTINCT FROM OLD.processing_status THEN
    INSERT INTO public.title_processing_history
      (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
    VALUES
      (NEW.vehicle_id, NEW.id, OLD.processing_status, NEW.processing_status, NULL, NULL, 'Stage changed');
  END IF;
  IF NEW.processing_status IS DISTINCT FROM OLD.processing_status THEN
    NEW.status_entered_at = now();
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS title_records_processing_status_history ON public.title_records;
CREATE TRIGGER title_records_processing_status_history
  BEFORE UPDATE OF processing_status ON public.title_records
  FOR EACH ROW EXECUTE FUNCTION public.log_title_processing_status_change();
