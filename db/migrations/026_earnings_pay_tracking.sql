-- VIP Motors — employee earnings and pay tracking.
-- Additive only. Connects to users, time_entries, title_completions,
-- weekly_reports/revisions, attachments and audit_log.

-- ---------------------------------------------------------------- title completion corrections
ALTER TABLE public.title_completions
  ADD COLUMN IF NOT EXISTS excluded_at timestamptz,
  ADD COLUMN IF NOT EXISTS excluded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS exclusion_reason text;

CREATE INDEX IF NOT EXISTS title_completions_earnings_idx
  ON public.title_completions (completed_by, completed_at)
  WHERE excluded_at IS NULL;
CREATE INDEX IF NOT EXISTS title_completions_vehicle_active_idx
  ON public.title_completions (vehicle_id)
  WHERE excluded_at IS NULL;

CREATE TABLE IF NOT EXISTS public.title_completion_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_completion_id uuid NOT NULL REFERENCES public.title_completions (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('excluded', 'restored')),
  reason text NOT NULL,
  corrected_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  corrected_by_name text,
  previous_values jsonb,
  new_values jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_completion_corrections_completion_idx
  ON public.title_completion_corrections (title_completion_id, created_at DESC);

-- Capture the user who marked a title complete, and exclude the active
-- completion event if the title is later reopened.
CREATE OR REPLACE FUNCTION public.record_title_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  vehicle_location uuid;
  actor uuid;
BEGIN
  actor := NULLIF(current_setting('app.actor_id', true), '')::uuid;

  IF NEW.title_status = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.title_status IS DISTINCT FROM 'completed') THEN
    SELECT dealership_location_id INTO vehicle_location
      FROM public.vehicles
     WHERE id = NEW.vehicle_id;
    INSERT INTO public.title_completions
      (vehicle_id, completed_at, completed_by, source, dealership_location_id)
    VALUES
      (NEW.vehicle_id, now(), actor, 'status_change', vehicle_location);
  ELSIF TG_OP = 'UPDATE'
        AND OLD.title_status = 'completed'
        AND NEW.title_status IS DISTINCT FROM 'completed' THEN
    UPDATE public.title_completions
       SET excluded_at = now(),
           excluded_by = actor,
           exclusion_reason = 'Title status changed from Completed'
     WHERE vehicle_id = NEW.vehicle_id
       AND excluded_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------- compensation rates
CREATE TABLE IF NOT EXISTS public.employee_compensation_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  hourly_wage numeric(12, 2) NOT NULL CHECK (hourly_wage >= 0),
  pay_per_title numeric(12, 2) NOT NULL CHECK (pay_per_title >= 0),
  effective_start_date date NOT NULL,
  effective_end_date date,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  correction_of_id uuid REFERENCES public.employee_compensation_rates (id) ON DELETE RESTRICT,
  corrected_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  corrected_by_name text,
  corrected_at timestamptz,
  correction_reason text,
  superseded_by_id uuid REFERENCES public.employee_compensation_rates (id) ON DELETE SET NULL,
  CONSTRAINT employee_compensation_rates_range_check
    CHECK (effective_end_date IS NULL OR effective_end_date >= effective_start_date)
);

CREATE INDEX IF NOT EXISTS employee_compensation_rates_user_idx
  ON public.employee_compensation_rates (user_id, effective_start_date DESC);
CREATE INDEX IF NOT EXISTS employee_compensation_rates_active_idx
  ON public.employee_compensation_rates (user_id, active, effective_start_date DESC)
  WHERE superseded_by_id IS NULL;

DROP TRIGGER IF EXISTS employee_compensation_rates_set_updated_at ON public.employee_compensation_rates;
CREATE TRIGGER employee_compensation_rates_set_updated_at
  BEFORE UPDATE ON public.employee_compensation_rates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- employee payments
CREATE SEQUENCE IF NOT EXISTS public.employee_payment_number_seq;

CREATE TABLE IF NOT EXISTS public.employee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number text NOT NULL UNIQUE DEFAULT (
    'PAY-' || lpad(nextval('public.employee_payment_number_seq')::text, 6, '0')
  ),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  date_received date NOT NULL DEFAULT CURRENT_DATE,
  payment_method text NOT NULL CHECK (
    payment_method IN ('cash', 'check', 'direct_deposit', 'other')
  ),
  week_start date NOT NULL,
  week_end date NOT NULL,
  reference_number text,
  notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  void_reason text,
  CONSTRAINT employee_payments_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS employee_payments_user_week_idx
  ON public.employee_payments (user_id, week_start DESC, date_received DESC);
CREATE INDEX IF NOT EXISTS employee_payments_received_idx
  ON public.employee_payments (date_received DESC);
CREATE INDEX IF NOT EXISTS employee_payments_created_idx
  ON public.employee_payments (created_at DESC);

DROP TRIGGER IF EXISTS employee_payments_set_updated_at ON public.employee_payments;
CREATE TRIGGER employee_payments_set_updated_at
  BEFORE UPDATE ON public.employee_payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.employee_payments (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  week_start date NOT NULL,
  week_end date NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  void_reason text,
  CONSTRAINT payment_allocations_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS payment_allocations_user_week_idx
  ON public.payment_allocations (user_id, week_start DESC);
CREATE INDEX IF NOT EXISTS payment_allocations_week_idx
  ON public.payment_allocations (week_start DESC);

DROP TRIGGER IF EXISTS payment_allocations_set_updated_at ON public.payment_allocations;
CREATE TRIGGER payment_allocations_set_updated_at
  BEFORE UPDATE ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.payment_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.employee_payments (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created', 'corrected', 'voided')),
  reason text,
  changed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_by_name text,
  previous_values jsonb,
  new_values jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_audits_payment_idx
  ON public.payment_audits (payment_id, changed_at DESC);

-- ---------------------------------------------------------------- weekly earnings snapshots
CREATE TABLE IF NOT EXISTS public.weekly_earnings_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  week_start date NOT NULL,
  week_end date NOT NULL,
  revision_id uuid NOT NULL UNIQUE REFERENCES public.weekly_report_revisions (id) ON DELETE CASCADE,
  hourly_wage numeric(12, 2) NOT NULL DEFAULT 0 CHECK (hourly_wage >= 0),
  pay_per_title numeric(12, 2) NOT NULL DEFAULT 0 CHECK (pay_per_title >= 0),
  total_hours numeric(10, 2) NOT NULL DEFAULT 0 CHECK (total_hours >= 0),
  hourly_earnings numeric(12, 2) NOT NULL DEFAULT 0 CHECK (hourly_earnings >= 0),
  completed_titles integer NOT NULL DEFAULT 0 CHECK (completed_titles >= 0),
  title_earnings numeric(12, 2) NOT NULL DEFAULT 0 CHECK (title_earnings >= 0),
  total_expected numeric(12, 2) NOT NULL DEFAULT 0 CHECK (total_expected >= 0),
  payments_received numeric(12, 2) NOT NULL DEFAULT 0 CHECK (payments_received >= 0),
  remaining_unpaid numeric(12, 2) NOT NULL DEFAULT 0,
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (
    payment_status IN ('unpaid', 'partially_paid', 'paid', 'overpaid')
  ),
  rates_used jsonb NOT NULL DEFAULT '[]'::jsonb,
  calculation_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_earnings_snapshots_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS weekly_earnings_snapshots_user_week_idx
  ON public.weekly_earnings_snapshots (user_id, week_start DESC);

-- ---------------------------------------------------------------- weekly report review flags
CREATE TABLE IF NOT EXISTS public.weekly_report_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  week_start date NOT NULL,
  week_end date NOT NULL,
  report_id uuid REFERENCES public.weekly_reports (id) ON DELETE SET NULL,
  revision_id uuid REFERENCES public.weekly_report_revisions (id) ON DELETE SET NULL,
  rate_id uuid REFERENCES public.employee_compensation_rates (id) ON DELETE SET NULL,
  title_completion_id uuid REFERENCES public.title_completions (id) ON DELETE SET NULL,
  reason text NOT NULL,
  flagged_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  flagged_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  resolution_note text,
  CONSTRAINT weekly_report_review_flags_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS weekly_report_review_flags_open_idx
  ON public.weekly_report_review_flags (user_id, week_start, created_at DESC)
  WHERE resolved_at IS NULL;

-- ---------------------------------------------------------------- attachments entity type
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'vehicle', 'title_record', 'title_transaction', 'customer_transfer',
      'expense', 'customer', 'bmv_requirement', 'bmv_library_form', 'payment'
    )
  );
