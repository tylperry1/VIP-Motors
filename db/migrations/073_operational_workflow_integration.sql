-- VIP Motors — Operational workflow integration.
-- Additive only. Reuses customers, vehicles, deals, title transactions,
-- title exceptions, attachments, audit history and email notifications.
-- Financial charge-offs are stored separately from repossession authorization.

-- Expenses can reference an existing deal and title transaction. The legacy
-- expenses table had deal_id, but the current public.expenses table (rebuilt
-- later) did not. Existing expense rows, reports, totals and categories are
-- unchanged.
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES public.deals (id) ON DELETE SET NULL;
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS expenses_deal_idx
  ON public.expenses (deal_id)
  WHERE deal_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS expenses_title_transaction_idx
  ON public.expenses (title_transaction_id)
  WHERE title_transaction_id IS NOT NULL AND deleted_at IS NULL;

-- Charge-off documents use the existing attachments infrastructure.
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (entity_type = ANY (ARRAY[
    'vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense',
    'customer', 'bmv_requirement', 'bmv_library_form', 'payment', 'dealer',
    'title_submission_batch', 'deal', 'contact', 'bmv_office', 'location', 'charge_off'
  ]));

-- One financial charge-off record references existing customer, vehicle, deal,
-- dealership and title transaction records. Repossession is never authorized by
-- creating this row; it moves through separate review, approval and recovery steps.
CREATE SEQUENCE IF NOT EXISTS public.charge_off_number_seq;

CREATE TABLE IF NOT EXISTS public.charge_offs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_off_number text NOT NULL UNIQUE DEFAULT (
    'CHG-' || lpad(nextval('public.charge_off_number_seq')::text, 6, '0')
  ),
  customer_id uuid NOT NULL REFERENCES public.customers (id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE RESTRICT,
  deal_id uuid REFERENCES public.deals (id) ON DELETE SET NULL,
  deal_number text,
  account_reference text,
  dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  charge_off_date date NOT NULL DEFAULT CURRENT_DATE,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN (
    'recorded',
    'repossession_review_required',
    'repossession_approved',
    'repossession_referral_submitted',
    'vehicle_recovered',
    'title_processing_completed'
  )),
  repossession_review_requested boolean NOT NULL DEFAULT false,
  assigned_employee_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  review_exception_id uuid REFERENCES public.title_exceptions (id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  approved_by_name text,
  approved_at timestamptz,
  referral_reference text,
  referral_notes text,
  referral_submitted_at timestamptz,
  recovery_date date,
  recovery_notes text,
  title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL,
  title_processing_completed_at timestamptz,
  title_processing_completed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  title_processing_completed_by_name text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS charge_offs_customer_idx
  ON public.charge_offs (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS charge_offs_vehicle_idx
  ON public.charge_offs (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS charge_offs_location_idx
  ON public.charge_offs (dealership_location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS charge_offs_status_idx
  ON public.charge_offs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS charge_offs_assigned_idx
  ON public.charge_offs (assigned_employee_id)
  WHERE assigned_employee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS charge_offs_exception_idx
  ON public.charge_offs (review_exception_id)
  WHERE review_exception_id IS NOT NULL;

DROP TRIGGER IF EXISTS charge_offs_set_updated_at ON public.charge_offs;
CREATE TRIGGER charge_offs_set_updated_at
  BEFORE UPDATE ON public.charge_offs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Dealership Administrators already manage titles and customers. Give the
-- existing titles:approve permission to that system role so repossession
-- approval stays a server-enforced permission. Other roles are unchanged.
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'titles' AND p.action = 'approve'
 WHERE r.key = 'admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;
