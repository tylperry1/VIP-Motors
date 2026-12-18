-- VIP Motors — employee payment allocations to individual title earnings.
-- Additive and backward compatible. Existing employee payments, allocation
-- rows, audits, earnings, snapshots and weekly reports are preserved.
--
-- Before this migration a payment had one week allocation row and
-- payment_allocations.payment_id was UNIQUE. Now a payment may allocate its
-- amount across:
--   * individual title earnings (earning_id set), and/or
--   * payroll weeks (earning_id NULL, one row per payment per week).
-- Any part of a payment that is not allocated stays visible as unallocated.

ALTER TABLE public.payment_allocations
  ADD COLUMN IF NOT EXISTS earning_id uuid REFERENCES public.employee_title_earnings (id) ON DELETE RESTRICT;

-- Drop the old single-allocation-per-payment uniqueness. Existing legacy rows
-- stay valid; a partial unique index still blocks a duplicate week-level row
-- for the same payment and week.
DO $$
DECLARE
  con record;
BEGIN
  FOR con IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.payment_allocations'::regclass
       AND contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE public.payment_allocations DROP CONSTRAINT %I', con.conname);
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS payment_allocations_payment_week_unique
  ON public.payment_allocations (payment_id, week_start)
  WHERE earning_id IS NULL AND voided_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payment_allocations_payment_earning_unique
  ON public.payment_allocations (payment_id, earning_id)
  WHERE earning_id IS NOT NULL AND voided_at IS NULL;

CREATE INDEX IF NOT EXISTS payment_allocations_earning_idx
  ON public.payment_allocations (earning_id)
  WHERE earning_id IS NOT NULL AND voided_at IS NULL;

-- Application-level validation prevents over-allocation. This trigger is a
-- final database guard for direct writes: an active allocation cannot push
-- the total allocated to an earning above its net earned amount.
CREATE OR REPLACE FUNCTION public.check_payment_allocation_limits()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  earning_net numeric(12, 2);
  earning_user uuid;
  allocated numeric(12, 2);
BEGIN
  IF NEW.voided_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.earning_id IS NOT NULL THEN
    SELECT (amount + COALESCE(adjustment_total, 0)), user_id
      INTO earning_net, earning_user
      FROM public.employee_title_earnings
     WHERE id = NEW.earning_id AND status = 'active';
    IF earning_net IS NULL THEN
      RAISE EXCEPTION 'Earning is not active or does not exist.' USING ERRCODE = '23514';
    END IF;
    IF earning_user <> NEW.user_id THEN
      RAISE EXCEPTION 'Allocation employee does not match the earning employee.' USING ERRCODE = '23514';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
      INTO allocated
      FROM public.payment_allocations
     WHERE earning_id = NEW.earning_id
       AND voided_at IS NULL
       AND id IS DISTINCT FROM NEW.id;
    IF allocated + NEW.amount > earning_net + 0.009 THEN
      RAISE EXCEPTION 'Allocation exceeds the unpaid amount for this earning.' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT COALESCE(SUM(amount), 0)
    INTO allocated
    FROM public.payment_allocations
   WHERE payment_id = NEW.payment_id
     AND voided_at IS NULL
     AND id IS DISTINCT FROM NEW.id;
  IF allocated + NEW.amount > (SELECT amount FROM public.employee_payments WHERE id = NEW.payment_id) + 0.009 THEN
    RAISE EXCEPTION 'Allocations exceed the payment amount.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_allocations_check_limits ON public.payment_allocations;
CREATE TRIGGER payment_allocations_check_limits
  BEFORE INSERT OR UPDATE OF amount, earning_id, payment_id, voided_at ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.check_payment_allocation_limits();
