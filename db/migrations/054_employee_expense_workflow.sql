-- VIP Motors — employee expense submission, approval workflow and reimbursement tracking.
-- Additive only. Existing expenses keep their rows and become approved company
-- expenses (employee_id NULL, status 'approved'). Payroll tables, snapshots and
-- title compensation records are not changed.

-- ---------------------------------------------------------------- expenses workflow columns
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS business_purpose text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by_name text,
  ADD COLUMN IF NOT EXISTS rejection_reason text;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_status_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_status_check CHECK (
    status IN ('draft', 'submitted', 'pending_approval', 'approved', 'rejected', 'reimbursed')
  );

CREATE INDEX IF NOT EXISTS expenses_employee_date_idx
  ON public.expenses (employee_id, expense_date DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS expenses_status_idx
  ON public.expenses (status, expense_date DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------- workflow audit history
CREATE TABLE IF NOT EXISTS public.expense_workflow_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES public.expenses (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN (
    'submitted', 'pending_approval', 'approved', 'rejected', 'reimbursed', 'reopened', 'status_changed'
  )),
  note text,
  changed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_by_name text,
  previous_values jsonb,
  new_values jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expense_workflow_audits_expense_idx
  ON public.expense_workflow_audits (expense_id, changed_at DESC);

-- ---------------------------------------------------------------- reimbursements
CREATE SEQUENCE IF NOT EXISTS public.expense_reimbursement_number_seq;

CREATE TABLE IF NOT EXISTS public.expense_reimbursements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reimbursement_number text NOT NULL UNIQUE DEFAULT (
    'REIMB-' || lpad(nextval('public.expense_reimbursement_number_seq')::text, 6, '0')
  ),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  date_paid date NOT NULL DEFAULT CURRENT_DATE,
  payment_method text NOT NULL CHECK (
    payment_method IN ('cash', 'check', 'direct_deposit', 'other')
  ),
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
  void_reason text
);

CREATE INDEX IF NOT EXISTS expense_reimbursements_user_idx
  ON public.expense_reimbursements (user_id, date_paid DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS expense_reimbursements_paid_idx
  ON public.expense_reimbursements (date_paid DESC);

DROP TRIGGER IF EXISTS expense_reimbursements_set_updated_at ON public.expense_reimbursements;
CREATE TRIGGER expense_reimbursements_set_updated_at
  BEFORE UPDATE ON public.expense_reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.expense_reimbursement_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reimbursement_id uuid NOT NULL REFERENCES public.expense_reimbursements (id) ON DELETE RESTRICT,
  expense_id uuid NOT NULL REFERENCES public.expenses (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  void_reason text
);

CREATE UNIQUE INDEX IF NOT EXISTS expense_reimbursement_allocations_unique
  ON public.expense_reimbursement_allocations (reimbursement_id, expense_id)
  WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS expense_reimbursement_allocations_expense_idx
  ON public.expense_reimbursement_allocations (expense_id)
  WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS expense_reimbursement_allocations_reimbursement_idx
  ON public.expense_reimbursement_allocations (reimbursement_id)
  WHERE voided_at IS NULL;

DROP TRIGGER IF EXISTS expense_reimbursement_allocations_set_updated_at ON public.expense_reimbursement_allocations;
CREATE TRIGGER expense_reimbursement_allocations_set_updated_at
  BEFORE UPDATE ON public.expense_reimbursement_allocations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.expense_reimbursement_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reimbursement_id uuid NOT NULL REFERENCES public.expense_reimbursements (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created', 'voided')),
  reason text,
  changed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_by_name text,
  previous_values jsonb,
  new_values jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expense_reimbursement_audits_reimbursement_idx
  ON public.expense_reimbursement_audits (reimbursement_id, changed_at DESC);

-- Final database guard against overpayment and duplicate reimbursement of an
-- expense. The application validates the same rules with clear messages.
CREATE OR REPLACE FUNCTION public.check_expense_reimbursement_limits()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  expense_amount numeric(12, 2);
  expense_employee uuid;
  expense_status text;
  reimbursement_amount numeric(12, 2);
  reimbursement_user uuid;
  reimbursement_voided timestamptz;
  allocated numeric(12, 2);
BEGIN
  IF NEW.voided_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT amount, employee_id, status
    INTO expense_amount, expense_employee, expense_status
    FROM public.expenses
   WHERE id = NEW.expense_id AND deleted_at IS NULL;
  IF expense_amount IS NULL THEN
    RAISE EXCEPTION 'Expense does not exist or was deleted.' USING ERRCODE = '23514';
  END IF;
  IF expense_employee IS NULL OR expense_employee <> NEW.user_id THEN
    RAISE EXCEPTION 'Expense does not belong to the reimbursement employee.' USING ERRCODE = '23514';
  END IF;
  IF expense_status NOT IN ('approved', 'reimbursed') THEN
    RAISE EXCEPTION 'Only approved expenses can be reimbursed.' USING ERRCODE = '23514';
  END IF;

  SELECT amount, user_id, voided_at
    INTO reimbursement_amount, reimbursement_user, reimbursement_voided
    FROM public.expense_reimbursements
   WHERE id = NEW.reimbursement_id;
  IF reimbursement_amount IS NULL OR reimbursement_voided IS NOT NULL THEN
    RAISE EXCEPTION 'Reimbursement does not exist or was voided.' USING ERRCODE = '23514';
  END IF;
  IF reimbursement_user <> NEW.user_id THEN
    RAISE EXCEPTION 'Reimbursement employee does not match the expense employee.' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
    INTO allocated
    FROM public.expense_reimbursement_allocations
   WHERE expense_id = NEW.expense_id
     AND voided_at IS NULL
     AND id IS DISTINCT FROM NEW.id;
  IF allocated + NEW.amount > expense_amount + 0.009 THEN
    RAISE EXCEPTION 'Reimbursement allocation exceeds the unpaid expense amount.' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
    INTO allocated
    FROM public.expense_reimbursement_allocations
   WHERE reimbursement_id = NEW.reimbursement_id
     AND voided_at IS NULL
     AND id IS DISTINCT FROM NEW.id;
  IF allocated + NEW.amount > reimbursement_amount + 0.009 THEN
    RAISE EXCEPTION 'Reimbursement allocations exceed the reimbursement amount.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS expense_reimbursement_allocations_check_limits ON public.expense_reimbursement_allocations;
CREATE TRIGGER expense_reimbursement_allocations_check_limits
  BEFORE INSERT OR UPDATE OF amount, expense_id, reimbursement_id, user_id, voided_at
  ON public.expense_reimbursement_allocations
  FOR EACH ROW EXECUTE FUNCTION public.check_expense_reimbursement_limits();

-- ---------------------------------------------------------------- default administrator permission
-- Dealership Administrators may review employee expense submissions by default.
-- Manager, Title Processor, Sales / Office and Employee do not get this grant.
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'expenses' AND p.action = 'approve'
 WHERE r.key = 'admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;
