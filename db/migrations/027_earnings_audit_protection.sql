-- VIP Motors — earnings audit protections and post-submission review flags.
-- Additive only.

-- ---------------------------------------------------------------- permanent payment records
CREATE OR REPLACE FUNCTION public.prevent_earnings_record_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% rows are permanent and cannot be deleted.', TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_earnings_audit_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% history is append-only and cannot be changed or deleted.', TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS employee_payments_prevent_delete ON public.employee_payments;
CREATE TRIGGER employee_payments_prevent_delete
  BEFORE DELETE ON public.employee_payments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_record_delete();

DROP TRIGGER IF EXISTS payment_allocations_prevent_delete ON public.payment_allocations;
CREATE TRIGGER payment_allocations_prevent_delete
  BEFORE DELETE ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_record_delete();

DROP TRIGGER IF EXISTS payment_audits_prevent_change ON public.payment_audits;
CREATE TRIGGER payment_audits_prevent_change
  BEFORE UPDATE OR DELETE ON public.payment_audits
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_audit_change();

DROP TRIGGER IF EXISTS title_completion_corrections_prevent_change ON public.title_completion_corrections;
CREATE TRIGGER title_completion_corrections_prevent_change
  BEFORE UPDATE OR DELETE ON public.title_completion_corrections
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_audit_change();

-- ---------------------------------------------------------------- title completion trigger + review flags
-- Capture the user who marked a title complete, exclude the active completion
-- when a title is reopened, and flag any already-submitted weekly report when
-- a completion is added or removed after submission.
CREATE OR REPLACE FUNCTION public.record_title_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  vehicle_location uuid;
  actor uuid;
  actor_name text;
  new_completion_id uuid;
  week_start_date date;
  week_end_date date;
  comp record;
BEGIN
  actor := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  IF actor IS NOT NULL THEN
    SELECT name INTO actor_name FROM public.users WHERE id = actor;
  END IF;

  IF NEW.title_status = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.title_status IS DISTINCT FROM 'completed') THEN
    SELECT dealership_location_id INTO vehicle_location
      FROM public.vehicles
     WHERE id = NEW.vehicle_id;
    INSERT INTO public.title_completions
      (vehicle_id, completed_at, completed_by, source, dealership_location_id)
    VALUES
      (NEW.vehicle_id, now(), actor, 'status_change', vehicle_location)
    RETURNING id INTO new_completion_id;

    IF actor IS NOT NULL THEN
      week_start_date := date_trunc('week', now() AT TIME ZONE 'America/New_York')::date;
      week_end_date := week_start_date + 6;
      INSERT INTO public.weekly_report_review_flags
        (user_id, week_start, week_end, report_id, revision_id, title_completion_id,
         reason, flagged_by, flagged_by_name)
      SELECT wr.user_id, wr.week_start, wr.week_end, wr.id, rev.id, new_completion_id,
             'A qualifying title completion affecting this week was added after the report was submitted.',
             actor, COALESCE(actor_name, 'System')
        FROM public.weekly_reports wr
        JOIN LATERAL (
          SELECT id FROM public.weekly_report_revisions rv
           WHERE rv.report_id = wr.id
           ORDER BY rv.version DESC
           LIMIT 1
        ) rev ON true
       WHERE wr.user_id = actor
         AND wr.week_start = week_start_date
         AND wr.status IN ('submitted', 'corrected_resubmitted')
         AND NOT EXISTS (
           SELECT 1 FROM public.weekly_report_review_flags f
            WHERE f.user_id = wr.user_id
              AND f.week_start = wr.week_start
              AND f.resolved_at IS NULL
              AND f.title_completion_id = new_completion_id
              AND f.reason = 'A qualifying title completion affecting this week was added after the report was submitted.'
         );
    END IF;
  ELSIF TG_OP = 'UPDATE'
        AND OLD.title_status = 'completed'
        AND NEW.title_status IS DISTINCT FROM 'completed' THEN
    FOR comp IN
      UPDATE public.title_completions
         SET excluded_at = now(),
             excluded_by = actor,
             exclusion_reason = 'Title status changed from Completed'
       WHERE vehicle_id = NEW.vehicle_id
         AND excluded_at IS NULL
      RETURNING id, completed_at, completed_by
    LOOP
      IF comp.completed_by IS NOT NULL THEN
        week_start_date := date_trunc('week', comp.completed_at AT TIME ZONE 'America/New_York')::date;
        week_end_date := week_start_date + 6;
        INSERT INTO public.weekly_report_review_flags
          (user_id, week_start, week_end, report_id, revision_id, title_completion_id,
           reason, flagged_by, flagged_by_name)
        SELECT wr.user_id, wr.week_start, wr.week_end, wr.id, rev.id, comp.id,
               'A title completion was excluded after the title was reopened and the report was submitted.',
               actor, COALESCE(actor_name, 'System')
          FROM public.weekly_reports wr
          JOIN LATERAL (
            SELECT id FROM public.weekly_report_revisions rv
             WHERE rv.report_id = wr.id
             ORDER BY rv.version DESC
             LIMIT 1
          ) rev ON true
         WHERE wr.user_id = comp.completed_by
           AND wr.week_start = week_start_date
           AND wr.status IN ('submitted', 'corrected_resubmitted')
           AND NOT EXISTS (
             SELECT 1 FROM public.weekly_report_review_flags f
              WHERE f.user_id = wr.user_id
                AND f.week_start = wr.week_start
                AND f.resolved_at IS NULL
                AND f.title_completion_id = comp.id
                AND f.reason = 'A title completion was excluded after the title was reopened and the report was submitted.'
           );
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;
