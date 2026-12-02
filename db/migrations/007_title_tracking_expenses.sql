-- Title tracking module: workbook fields, Titles Out, expenses, reimbursements
-- and Excel import provenance. Additive only; existing rows are preserved.

-- ------------------------------------------------------------ import records
CREATE TABLE IF NOT EXISTS import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  uploaded_by uuid REFERENCES users (id) ON DELETE SET NULL,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import_reference_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES import_batches (id) ON DELETE CASCADE,
  sheet_name text NOT NULL,
  row_number integer,
  reason text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS import_reference_rows_batch_idx ON import_reference_rows (batch_id, sheet_name);

-- ------------------------------------------------------------ title fields
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS deal_number text;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS bmv_state text;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS paid_via text;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS contact_date date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS complete_by date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS source_sheet text;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS source_row integer;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS import_batch_id uuid REFERENCES import_batches (id) ON DELETE SET NULL;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS review_note text;

-- Workflow statuses from the workbook, plus the existing statuses so historical
-- records keep their value instead of being rewritten.
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_status_check;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_status_check CHECK (
  status IN (
    'ready_to_process',
    'issue',
    'not_completed',
    'completed',
    'waiting_on_bmv',
    'title_out',
    'waiting_on_documents',
    'awaiting_title',
    'title_received',
    'needs_processing',
    'submitted_bmv',
    'issue_rejection',
    'title_issued'
  )
);

-- A second transaction for the same VIN is legitimate. The application blocks
-- duplicate active VIN + deal records and requires an authorised override, so
-- the blanket VIN uniqueness is replaced by a plain index.
DROP INDEX IF EXISTS vehicles_vin_unique;
CREATE INDEX IF NOT EXISTS vehicles_vin_idx ON vehicles (upper(vin));
CREATE INDEX IF NOT EXISTS vehicles_deal_number_idx ON vehicles (deal_number);
CREATE INDEX IF NOT EXISTS vehicles_bmv_state_idx ON vehicles (bmv_state);
CREATE INDEX IF NOT EXISTS vehicles_purchase_date_idx ON vehicles (purchase_date DESC);
CREATE INDEX IF NOT EXISTS vehicles_complete_by_idx ON vehicles (complete_by);
CREATE INDEX IF NOT EXISTS vehicles_import_batch_idx ON vehicles (import_batch_id);

-- ------------------------------------------------------------ titles out
CREATE TABLE IF NOT EXISTS title_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  bmv_state text,
  bmv_date date,
  receipt_date date,
  party_type text,
  party_name text,
  notes text,
  tracking_number text,
  check_number text,
  status text NOT NULL DEFAULT 'submitted' CHECK (
    status IN ('preparing', 'submitted', 'waiting', 'received', 'completed', 'issue')
  ),
  source_sheet text,
  source_row integer,
  import_batch_id uuid REFERENCES import_batches (id) ON DELETE SET NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One submission record per customer title record; resubmissions update it.
CREATE UNIQUE INDEX IF NOT EXISTS title_submissions_vehicle_unique ON title_submissions (vehicle_id);
CREATE INDEX IF NOT EXISTS title_submissions_status_idx ON title_submissions (status);
CREATE INDEX IF NOT EXISTS title_submissions_receipt_idx ON title_submissions (receipt_date DESC);

DROP TRIGGER IF EXISTS title_submissions_set_updated_at ON title_submissions;
CREATE TRIGGER title_submissions_set_updated_at
  BEFORE UPDATE ON title_submissions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ expenses
CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date date NOT NULL,
  description text NOT NULL,
  category text NOT NULL CHECK (
    category IN (
      'bmv_fees',
      'title_fees',
      'registration',
      'gas',
      'parking',
      'travel',
      'general_dealership',
      'other'
    )
  ),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  payment_method text,
  customer_name text,
  vin_text text,
  location_id uuid REFERENCES locations (id) ON DELETE SET NULL,
  reimbursement_status text NOT NULL DEFAULT 'not_requested' CHECK (
    reimbursement_status IN ('not_requested', 'pending', 'reimbursed', 'denied')
  ),
  reimbursement_date date,
  notes text,
  source_sheet text,
  source_row integer,
  import_batch_id uuid REFERENCES import_batches (id) ON DELETE SET NULL,
  needs_review boolean NOT NULL DEFAULT false,
  review_note text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (expense_date DESC);
CREATE INDEX IF NOT EXISTS expenses_category_idx ON expenses (category);
CREATE INDEX IF NOT EXISTS expenses_reimbursement_idx ON expenses (reimbursement_status);
CREATE INDEX IF NOT EXISTS expenses_location_idx ON expenses (location_id);
CREATE INDEX IF NOT EXISTS expenses_import_batch_idx ON expenses (import_batch_id);

CREATE TABLE IF NOT EXISTS expense_vehicles (
  expense_id uuid NOT NULL REFERENCES expenses (id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  PRIMARY KEY (expense_id, vehicle_id)
);

CREATE INDEX IF NOT EXISTS expense_vehicles_vehicle_idx ON expense_vehicles (vehicle_id);

DROP TRIGGER IF EXISTS expenses_set_updated_at ON expenses;
CREATE TRIGGER expenses_set_updated_at
  BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ documents
ALTER TABLE documents ADD COLUMN IF NOT EXISTS expense_id uuid REFERENCES expenses (id) ON DELETE CASCADE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS title_submission_id uuid REFERENCES title_submissions (id) ON DELETE CASCADE;
ALTER TABLE documents ALTER COLUMN vehicle_id DROP NOT NULL;

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_document_category_check;
ALTER TABLE documents ADD CONSTRAINT documents_document_category_check CHECK (
  document_category IN (
    'original_title',
    'reassigned_title',
    'returned_title',
    'title_application',
    'bmv_receipt',
    'bill_of_sale',
    'purchase_documents',
    'customer_paperwork',
    'st_108',
    'st_921',
    'power_of_attorney',
    'odometer_disclosure',
    'vin_inspection',
    'customer_id',
    'tax_form',
    'receipt',
    'other'
  )
);

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_owner_check;
ALTER TABLE documents ADD CONSTRAINT documents_owner_check CHECK (
  vehicle_id IS NOT NULL OR expense_id IS NOT NULL OR title_submission_id IS NOT NULL
);

CREATE INDEX IF NOT EXISTS documents_expense_idx ON documents (expense_id, created_at DESC);
CREATE INDEX IF NOT EXISTS documents_title_submission_idx ON documents (title_submission_id, created_at DESC);
