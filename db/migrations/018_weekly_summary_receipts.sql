-- VIP Motors — weekly work summary, permanent report snapshots, title
-- completion tracking, and soft-deleted expenses so audit receipts survive.
-- Additive only: existing rows and legacy data are kept.

-- ---------------------------------------------------------------- expenses
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS expenses_active_date_idx
  ON public.expenses (expense_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS expenses_active_vehicle_idx
  ON public.expenses (vehicle_id)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------- title completions
-- A completion event is recorded every time a title record becomes Completed.
-- Existing completed records get one backfilled event so historical weeks work.
CREATE TABLE IF NOT EXISTS public.title_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT now(),
  completed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'status_change',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_completions_vehicle_idx
  ON public.title_completions (vehicle_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS title_completions_completed_idx
  ON public.title_completions (completed_at);

CREATE OR REPLACE FUNCTION public.record_title_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.title_status = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.title_status IS DISTINCT FROM 'completed') THEN
    INSERT INTO public.title_completions (vehicle_id, completed_at, source)
    VALUES (NEW.vehicle_id, now(), 'status_change');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS title_records_record_completion ON public.title_records;
CREATE TRIGGER title_records_record_completion
  AFTER INSERT OR UPDATE OF title_status ON public.title_records
  FOR EACH ROW EXECUTE FUNCTION public.record_title_completion();

INSERT INTO public.title_completions (vehicle_id, completed_at, source)
SELECT tr.vehicle_id, COALESCE(tr.updated_at, tr.created_at, now()), 'backfill'
  FROM public.title_records tr
 WHERE tr.title_status = 'completed'
   AND NOT EXISTS (
     SELECT 1 FROM public.title_completions tc WHERE tc.vehicle_id = tr.vehicle_id
   );

-- ---------------------------------------------------------------- weekly reports
CREATE TABLE IF NOT EXISTS public.weekly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  week_start date NOT NULL,
  week_end date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'ready_to_submit', 'submitted', 'corrected_resubmitted')
  ),
  current_version integer NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_reports_week_unique UNIQUE (user_id, week_start),
  CONSTRAINT weekly_reports_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS weekly_reports_user_week_idx
  ON public.weekly_reports (user_id, week_start DESC);

DROP TRIGGER IF EXISTS weekly_reports_set_updated_at ON public.weekly_reports;
CREATE TRIGGER weekly_reports_set_updated_at
  BEFORE UPDATE ON public.weekly_reports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.weekly_report_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.weekly_reports (id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL CHECK (status IN ('submitted', 'corrected_resubmitted')),
  week_start date NOT NULL,
  week_end date NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  employee_name text NOT NULL,
  titles_processed integer NOT NULL DEFAULT 0 CHECK (titles_processed >= 0),
  hours_worked numeric(10, 2) NOT NULL DEFAULT 0 CHECK (hours_worked >= 0),
  total_expenses numeric(12, 2) NOT NULL DEFAULT 0 CHECK (total_expenses >= 0),
  days_worked integer NOT NULL DEFAULT 0 CHECK (days_worked >= 0),
  snapshot jsonb NOT NULL,
  submitted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  submitted_by_name text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  correction_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_report_revisions_version_unique UNIQUE (report_id, version),
  CONSTRAINT weekly_report_revisions_week_range CHECK (week_end = week_start + 6)
);

CREATE INDEX IF NOT EXISTS weekly_report_revisions_report_idx
  ON public.weekly_report_revisions (report_id, version DESC);
CREATE INDEX IF NOT EXISTS weekly_report_revisions_user_idx
  ON public.weekly_report_revisions (user_id, week_start DESC, version DESC);
CREATE INDEX IF NOT EXISTS weekly_report_revisions_submitted_idx
  ON public.weekly_report_revisions (submitted_at DESC);
