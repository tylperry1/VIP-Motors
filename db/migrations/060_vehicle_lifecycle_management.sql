-- Vehicle record lifecycle management: archive, restore, merge, permanent delete, duplicate exceptions.
-- Additive only. Existing vehicle and title transaction identifiers are unchanged.

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS merged_into_vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS merged_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archive_reason text,
  ADD COLUMN IF NOT EXISTS duplicate_exception_reason text,
  ADD COLUMN IF NOT EXISTS duplicate_exception_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS duplicate_exception_at timestamptz;

CREATE INDEX IF NOT EXISTS vehicles_merged_into_idx ON public.vehicles (merged_into_vehicle_id);
CREATE INDEX IF NOT EXISTS vehicles_deleted_archive_idx ON public.vehicles (deleted_at) WHERE deleted_at IS NOT NULL;

-- VIN is still the primary duplicate signal. Normal creates cannot bypass this
-- unique index. An authorized duplicate exception carries its reason and actor.
DROP INDEX IF EXISTS public.vehicles_vin_unique;
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_vin_active_unique
  ON public.vehicles (upper(vin))
  WHERE deleted_at IS NULL AND duplicate_exception_reason IS NULL;

CREATE TABLE IF NOT EXISTS public.vehicle_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  primary_vehicle_id uuid NOT NULL,
  secondary_vehicle_ids uuid[] NOT NULL,
  primary_snapshot jsonb NOT NULL,
  secondary_snapshots jsonb NOT NULL,
  fields_reconciled jsonb NOT NULL DEFAULT '[]'::jsonb,
  conflicts_resolved jsonb NOT NULL DEFAULT '[]'::jsonb,
  moved_record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  performed_by uuid,
  performed_by_name text,
  performed_by_email text,
  performed_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'reversed')),
  reversed_at timestamptz,
  reversed_by uuid,
  reversed_by_name text,
  reversal_reason text
);

CREATE INDEX IF NOT EXISTS vehicle_merges_primary_idx ON public.vehicle_merges (primary_vehicle_id);
CREATE INDEX IF NOT EXISTS vehicle_merges_performed_idx ON public.vehicle_merges (performed_at DESC);

CREATE TABLE IF NOT EXISTS public.vehicle_merge_moved_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merge_id uuid NOT NULL REFERENCES public.vehicle_merges(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  column_name text NOT NULL DEFAULT 'vehicle_id',
  record_id uuid,
  record_key jsonb,
  original_value uuid,
  new_value uuid,
  original_vehicle_id uuid NOT NULL,
  moved_to_vehicle_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicle_merge_moved_merge_idx ON public.vehicle_merge_moved_records (merge_id);

-- Immutable lifecycle audit. It intentionally has no foreign key to vehicles so
-- permanent deletion cannot erase the record of the deletion.
CREATE TABLE IF NOT EXISTS public.vehicle_lifecycle_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid,
  event_type text NOT NULL,
  actor_id uuid,
  actor_name text,
  actor_email text,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicle_lifecycle_audit_vehicle_idx ON public.vehicle_lifecycle_audit (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vehicle_lifecycle_audit_event_idx ON public.vehicle_lifecycle_audit (event_type, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_vehicle_lifecycle_audit_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Vehicle lifecycle audit records are immutable.';
END;
$$;

DROP TRIGGER IF EXISTS vehicle_lifecycle_audit_immutable ON public.vehicle_lifecycle_audit;
CREATE TRIGGER vehicle_lifecycle_audit_immutable
  BEFORE UPDATE OR DELETE ON public.vehicle_lifecycle_audit
  FOR EACH ROW EXECUTE FUNCTION public.prevent_vehicle_lifecycle_audit_change();

DROP TRIGGER IF EXISTS vehicle_merge_moved_records_immutable ON public.vehicle_merge_moved_records;
CREATE TRIGGER vehicle_merge_moved_records_immutable
  BEFORE UPDATE OR DELETE ON public.vehicle_merge_moved_records
  FOR EACH ROW EXECUTE FUNCTION public.prevent_vehicle_lifecycle_audit_change();
