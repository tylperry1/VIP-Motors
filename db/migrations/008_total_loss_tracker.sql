-- Total Loss Tracker: insurance claims, settlement/payoff tracking, follow-ups
-- and title handoff. Cases link to existing vehicles rather than duplicating
-- customer or vehicle records.

CREATE TABLE IF NOT EXISTS total_loss_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  insurance_company text NOT NULL,
  claim_number text,
  adjuster_name text,
  adjuster_phone text,
  adjuster_email text,
  accident_date date,
  total_loss_date date,
  settlement_amount numeric(12, 2) CHECK (settlement_amount IS NULL OR settlement_amount >= 0),
  lienholder text,
  loan_payoff_amount numeric(12, 2) CHECK (loan_payoff_amount IS NULL OR loan_payoff_amount >= 0),
  customer_notes text,
  status text NOT NULL DEFAULT 'newly_reported' CHECK (
    status IN (
      'newly_reported',
      'waiting_on_insurance',
      'insurance_approved',
      'awaiting_settlement_check',
      'awaiting_lienholder_payoff',
      'awaiting_title',
      'title_received',
      'completed'
    )
  ),
  settlement_check_received boolean NOT NULL DEFAULT false,
  settlement_check_date date,
  payoff_sent_date date,
  payoff_confirmed boolean NOT NULL DEFAULT false,
  title_received_date date,
  title_transferred boolean NOT NULL DEFAULT false,
  bmv_submitted_date date,
  bmv_reference text,
  title_requirements_complete boolean NOT NULL DEFAULT false,
  next_follow_up_date date,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One total-loss case per vehicle. The vehicle itself remains the shared
-- customer/title record, so it is never duplicated by this module.
CREATE UNIQUE INDEX IF NOT EXISTS total_loss_cases_vehicle_unique ON total_loss_cases (vehicle_id);
CREATE INDEX IF NOT EXISTS total_loss_cases_status_idx ON total_loss_cases (status);
CREATE INDEX IF NOT EXISTS total_loss_cases_insurance_idx ON total_loss_cases (lower(insurance_company));
CREATE INDEX IF NOT EXISTS total_loss_cases_follow_up_idx ON total_loss_cases (next_follow_up_date);

DROP TRIGGER IF EXISTS total_loss_cases_set_updated_at ON total_loss_cases;
CREATE TRIGGER total_loss_cases_set_updated_at
  BEFORE UPDATE ON total_loss_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS total_loss_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES total_loss_cases (id) ON DELETE CASCADE,
  contacted_on date NOT NULL,
  contact_method text NOT NULL CHECK (
    contact_method IN ('phone', 'email', 'text', 'mail', 'in_person', 'other')
  ),
  contacted_person text,
  discussion text,
  next_follow_up_date date,
  outstanding_requirements text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS total_loss_followups_case_idx
  ON total_loss_followups (case_id, contacted_on DESC, created_at DESC);

-- Total-loss paperwork is owned by the case. Existing vehicle, expense and
-- Titles Out document ownership stays unchanged.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS total_loss_id uuid REFERENCES total_loss_cases (id) ON DELETE CASCADE;

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_document_category_check;
ALTER TABLE documents ADD CONSTRAINT documents_document_category_check CHECK (
  document_category IN (
    'original_title',
    'reassigned_title',
    'returned_title',
    'title_application',
    'title_document',
    'bmv_receipt',
    'bill_of_sale',
    'purchase_documents',
    'customer_paperwork',
    'customer_correspondence',
    'st_108',
    'st_921',
    'power_of_attorney',
    'odometer_disclosure',
    'vin_inspection',
    'customer_id',
    'tax_form',
    'receipt',
    'insurance_paperwork',
    'settlement_letter',
    'valuation_report',
    'payoff_statement',
    'insurance_payment',
    'other'
  )
);

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_owner_check;
ALTER TABLE documents ADD CONSTRAINT documents_owner_check CHECK (
  vehicle_id IS NOT NULL
  OR expense_id IS NOT NULL
  OR title_submission_id IS NOT NULL
  OR total_loss_id IS NOT NULL
);

CREATE INDEX IF NOT EXISTS documents_total_loss_idx ON documents (total_loss_id, created_at DESC);
