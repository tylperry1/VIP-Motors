-- VIP Motors — per-title earnings trigger moves from "Completed" to
-- "Submitted to BMV" (a recorded bmv_submission title activity).
-- Additive only. Existing earnings rows, snapshots and submitted reports are kept.

-- ---------------------------------------------------------------- title transactions
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS excluded_at timestamptz,
  ADD COLUMN IF NOT EXISTS excluded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS exclusion_reason text;

CREATE INDEX IF NOT EXISTS title_transactions_bmv_active_idx
  ON public.title_transactions (vehicle_id, submission_date)
  WHERE transaction_type = 'bmv_submission' AND excluded_at IS NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------- qualifying BMV submissions
-- One row per recorded bmv_submission activity. The unique index on
-- title_transaction_id and the unique earnings record on submission_id make
-- sure one submission never pays twice.
CREATE TABLE IF NOT EXISTS public.title_bmv_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_transaction_id uuid NOT NULL UNIQUE REFERENCES public.title_transactions (id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE RESTRICT,
  vin text,
  vehicle_label text,
  customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL,
  customer_name text,
  deal_number text,
  dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  dealership_location_name text,
  bmv_location_id uuid REFERENCES public.bmv_locations (id) ON DELETE SET NULL,
  bmv_location_name text,
  submission_date date NOT NULL,
  submitted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  submitted_by_name text,
  rate_id uuid REFERENCES public.employee_compensation_rates (id) ON DELETE SET NULL,
  pay_per_title numeric(12, 2),
  status text NOT NULL DEFAULT 'qualifying' CHECK (status IN ('qualifying', 'reversed')),
  reversed_at timestamptz,
  reversed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reversal_reason text,
  source text NOT NULL DEFAULT 'recorded' CHECK (source IN ('recorded', 'reconciled')),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by_name text
);

CREATE INDEX IF NOT EXISTS title_bmv_submissions_user_date_idx
  ON public.title_bmv_submissions (submitted_by, submission_date);
CREATE INDEX IF NOT EXISTS title_bmv_submissions_vehicle_idx
  ON public.title_bmv_submissions (vehicle_id, submission_date DESC);

DROP TRIGGER IF EXISTS title_bmv_submissions_set_updated_at ON public.title_bmv_submissions;
CREATE TRIGGER title_bmv_submissions_set_updated_at
  BEFORE UPDATE ON public.title_bmv_submissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- per-title earnings records
-- Exactly one earnings record per qualifying title-processing (BMV submission) record.
CREATE TABLE IF NOT EXISTS public.employee_title_earnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.title_bmv_submissions (id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  original_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  rate_id uuid REFERENCES public.employee_compensation_rates (id) ON DELETE SET NULL,
  pay_per_title numeric(12, 2) NOT NULL CHECK (pay_per_title >= 0),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  submission_date date NOT NULL,
  week_start date NOT NULL,
  week_end date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
  reversed_at timestamptz,
  reversed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  attributed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  attributed_at timestamptz,
  attribution_reason text,
  CONSTRAINT employee_title_earnings_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS employee_title_earnings_user_week_idx
  ON public.employee_title_earnings (user_id, week_start DESC)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS employee_title_earnings_vehicle_idx
  ON public.employee_title_earnings (vehicle_id);

DROP TRIGGER IF EXISTS employee_title_earnings_set_updated_at ON public.employee_title_earnings;
CREATE TRIGGER employee_title_earnings_set_updated_at
  BEFORE UPDATE ON public.employee_title_earnings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Earnings records and their audit history are permanent.
DROP TRIGGER IF EXISTS employee_title_earnings_prevent_delete ON public.employee_title_earnings;
CREATE TRIGGER employee_title_earnings_prevent_delete
  BEFORE DELETE ON public.employee_title_earnings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_record_delete();

DROP TRIGGER IF EXISTS title_bmv_submissions_prevent_delete ON public.title_bmv_submissions;
CREATE TRIGGER title_bmv_submissions_prevent_delete
  BEFORE DELETE ON public.title_bmv_submissions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_record_delete();

CREATE TABLE IF NOT EXISTS public.title_earnings_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.title_bmv_submissions (id) ON DELETE RESTRICT,
  earnings_id uuid REFERENCES public.employee_title_earnings (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN (
    'earned', 'corrected', 'reversed', 'reattributed', 'reconciled', 'reconciliation_reversed'
  )),
  reason text,
  changed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_by_name text,
  previous_values jsonb,
  new_values jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_earnings_audits_submission_idx
  ON public.title_earnings_audits (submission_id, changed_at DESC);

DROP TRIGGER IF EXISTS title_earnings_audits_prevent_change ON public.title_earnings_audits;
CREATE TRIGGER title_earnings_audits_prevent_change
  BEFORE UPDATE OR DELETE ON public.title_earnings_audits
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_audit_change();

-- ---------------------------------------------------------------- weekly report review flags
ALTER TABLE public.weekly_report_review_flags
  ADD COLUMN IF NOT EXISTS submission_id uuid REFERENCES public.title_bmv_submissions (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------- backfill helper
-- When this migration runs, every existing (non-excluded) bmv_submission
-- activity becomes a qualifying submission WITHOUT an earnings record.
-- Earnings for these rows only appear after an administrator runs the
-- reconciliation (Review > Title Earnings) with a reason. Nothing is paid silently.
INSERT INTO public.title_bmv_submissions
  (title_transaction_id, vehicle_id, vin, vehicle_label, customer_id, customer_name,
   deal_number, dealership_location_id, dealership_location_name, bmv_location_id,
   bmv_location_name, submission_date, submitted_by, submitted_by_name, source)
SELECT tx.id, tx.vehicle_id, v.vin,
       concat_ws(' ', v.year, v.make, v.model),
       COALESCE(tx.customer_id, v.customer_id),
       NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''),
       NULLIF(trim(COALESCE(v.deal_number, '')), ''),
       COALESCE(tx.dealership_location_id, v.dealership_location_id),
       COALESCE(l.name, NULLIF(trim(v.dealership_location), '')),
       tx.bmv_location_id,
       COALESCE(tx.bmv_location_name_snapshot, b.name),
       COALESCE(tx.submission_date, tx.transaction_date),
       tx.created_by,
       u.name,
       'reconciled'
  FROM public.title_transactions tx
  JOIN public.vehicles v ON v.id = tx.vehicle_id AND v.deleted_at IS NULL
  LEFT JOIN public.customers c ON c.id = COALESCE(tx.customer_id, v.customer_id)
  LEFT JOIN public.locations l ON l.id = COALESCE(tx.dealership_location_id, v.dealership_location_id)
  LEFT JOIN public.bmv_locations b ON b.id = tx.bmv_location_id
  LEFT JOIN public.users u ON u.id = tx.created_by
 WHERE tx.transaction_type = 'bmv_submission'
   AND tx.deleted_at IS NULL
   AND tx.excluded_at IS NULL
ON CONFLICT (title_transaction_id) DO NOTHING;
