-- VIP Motors — Insurance total-loss title transactions.
-- Additive only. Existing title, vehicle, customer, document and payroll data stay intact.

-- Add Insurance Total Loss to the unified title transaction categories.
ALTER TABLE public.title_transactions DROP CONSTRAINT IF EXISTS title_transactions_title_category_check;
ALTER TABLE public.title_transactions
  ADD CONSTRAINT title_transactions_title_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'insurance_total_loss',
      'duplicate_title_application', 'other_title_transaction'
    )
  );

ALTER TABLE public.title_bmv_submissions DROP CONSTRAINT IF EXISTS title_bmv_submissions_category_check;
ALTER TABLE public.title_bmv_submissions
  ADD CONSTRAINT title_bmv_submissions_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'insurance_total_loss',
      'duplicate_title_application', 'other_title_transaction'
    )
  );

ALTER TABLE public.employee_title_earnings DROP CONSTRAINT IF EXISTS employee_title_earnings_category_check;
ALTER TABLE public.employee_title_earnings
  ADD CONSTRAINT employee_title_earnings_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'insurance_total_loss',
      'duplicate_title_application', 'other_title_transaction'
    )
  );

ALTER TABLE public.employee_compensation_rates DROP CONSTRAINT IF EXISTS employee_compensation_rates_category_check;
ALTER TABLE public.employee_compensation_rates
  ADD CONSTRAINT employee_compensation_rates_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'insurance_total_loss',
      'duplicate_title_application', 'other_title_transaction'
    )
  );

-- Supporting insurance document metadata on the existing attachments table.
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS document_type text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS document_notes text;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_version_check;
ALTER TABLE public.attachments ADD CONSTRAINT attachments_version_check CHECK (version >= 1);

-- Each row is one insurance total-loss transaction. Multiple rows may exist for one
-- vehicle, and each links to its own title transaction history.
CREATE TABLE IF NOT EXISTS public.insurance_total_loss_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  title_transaction_id uuid UNIQUE REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  insurance_company text NOT NULL,
  claim_number text,
  policyholder_name text,
  policyholder_phone text,
  policyholder_email text,
  policyholder_address text,
  date_of_loss date,
  date_declared_total_loss date,
  settlement_status text NOT NULL DEFAULT 'pending' CHECK (
    settlement_status IN ('pending', 'under_review', 'approved', 'paid', 'denied', 'not_applicable')
  ),
  settlement_amount numeric(12, 2) CHECK (settlement_amount IS NULL OR settlement_amount >= 0),
  settlement_approval_date date,
  vehicle_disposition text CHECK (
    vehicle_disposition IS NULL OR vehicle_disposition IN (
      'owner_retains', 'insurer_acquires', 'salvage_yard', 'repair', 'other'
    )
  ),
  owner_retains_vehicle boolean,
  insurer_acquires_vehicle boolean,
  original_title_status text,
  current_title_holder text,
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  dealership_location_id uuid REFERENCES public.locations(id) ON DELETE SET NULL,
  physical_vehicle_location text,
  physical_title_location text,
  next_required_action text,
  follow_up_date date,
  notes text,
  stage text NOT NULL DEFAULT 'total_loss_reported',
  stage_entered_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_claim_identity CHECK (NULLIF(btrim(COALESCE(insurance_company, '')), '') IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS insurance_total_loss_vehicle_idx
  ON public.insurance_total_loss_details (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS insurance_total_loss_stage_idx
  ON public.insurance_total_loss_details (stage, follow_up_date);
CREATE INDEX IF NOT EXISTS insurance_total_loss_company_idx
  ON public.insurance_total_loss_details (lower(insurance_company));

DROP TRIGGER IF EXISTS insurance_total_loss_set_updated_at ON public.insurance_total_loss_details;
CREATE TRIGGER insurance_total_loss_set_updated_at
  BEFORE UPDATE ON public.insurance_total_loss_details
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Permanent insurance activity history. Stage changes are also written to
-- title_processing_history so the unified timeline includes them.
CREATE TABLE IF NOT EXISTS public.insurance_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  insurance_detail_id uuid NOT NULL REFERENCES public.insurance_total_loss_details(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  title_transaction_id uuid REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  description text NOT NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS insurance_activity_detail_idx
  ON public.insurance_activity (insurance_detail_id, created_at DESC);

-- Per-transaction title branding and verification.
CREATE TABLE IF NOT EXISTS public.title_brand_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_record_id uuid REFERENCES public.title_records(id) ON DELETE SET NULL,
  title_transaction_id uuid REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  insurance_detail_id uuid REFERENCES public.insurance_total_loss_details(id) ON DELETE CASCADE,
  brand text NOT NULL CHECK (
    brand IN ('clean', 'salvage', 'rebuilt', 'nonrepairable', 'junk', 'other', 'pending_determination')
  ),
  issuing_state text,
  effective_date date,
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN ('unverified', 'pending', 'verified', 'rejected')
  ),
  notes text,
  supporting_attachment_id uuid REFERENCES public.attachments(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS title_brand_records_detail_idx
  ON public.title_brand_records (insurance_detail_id, created_at DESC);
CREATE INDEX IF NOT EXISTS title_brand_records_transaction_idx
  ON public.title_brand_records (title_transaction_id, created_at DESC);

DROP TRIGGER IF EXISTS title_brand_records_set_updated_at ON public.title_brand_records;
CREATE TRIGGER title_brand_records_set_updated_at
  BEFORE UPDATE ON public.title_brand_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Configurable insurance workflow stages. Existing title_records processing_status
-- stays a free text workflow field so historical stages are never rewritten.
CREATE TABLE IF NOT EXISTS public.title_workflow_stages (
  key text PRIMARY KEY,
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  insurance_stage boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.title_workflow_stages (key, label, sort_order, insurance_stage) VALUES
  ('total_loss_reported', 'Total Loss Reported', 10, true),
  ('insurance_claim_opened', 'Insurance Claim Opened', 20, true),
  ('settlement_pending', 'Settlement Pending', 30, true),
  ('settlement_approved', 'Settlement Approved', 40, true),
  ('disposition_confirmed', 'Vehicle Disposition Confirmed', 50, true),
  ('title_documents_requested', 'Title Documentation Requested', 60, true),
  ('awaiting_original_title', 'Awaiting Original Title', 70, true),
  ('title_received', 'Title Received', 80, true),
  ('awaiting_documents', 'Awaiting Documents', 90, true),
  ('ready_for_processing', 'Ready for Processing', 100, true),
  ('ready_for_bmv', 'Ready for BMV', 110, true),
  ('submitted_to_bmv', 'Submitted to BMV', 120, true),
  ('bmv_pending', 'BMV Pending', 130, true),
  ('bmv_rejected', 'BMV Rejected', 140, true),
  ('awaiting_return', 'Title Returned', 150, true),
  ('final_disposition_recorded', 'Final Disposition Recorded', 160, true),
  ('completed', 'Completed', 170, true),
  ('exception_needs_attention', 'Exception / Needs Attention', 180, true)
ON CONFLICT (key) DO NOTHING;

-- State-specific branding/document configuration. The default checklist entries are
-- starting configuration only and must be reviewed for the applicable state.
CREATE TABLE IF NOT EXISTS public.title_state_brand_rules (
  state_code text PRIMARY KEY CHECK (state_code IN ('IN', 'OH', 'KY')),
  state_name text NOT NULL,
  brand_required boolean NOT NULL DEFAULT false,
  document_checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.title_state_brand_rules (state_code, state_name, brand_required, document_checklist, notes) VALUES
  ('IN', 'Indiana', false,
   '["insurance_total_loss_determination","settlement_letter","original_title","power_of_attorney","title_assignment","odometer_disclosure","bmv_application","supporting_correspondence"]'::jsonb,
   'Starting checklist. Verify Indiana BMV title-brand and total-loss requirements before relying on it.'),
  ('OH', 'Ohio', false,
   '["insurance_total_loss_determination","settlement_letter","original_title","power_of_attorney","title_assignment","odometer_disclosure","bmv_application","supporting_correspondence"]'::jsonb,
   'Starting checklist. Verify Ohio BMV title-brand and total-loss requirements before relying on it.'),
  ('KY', 'Kentucky', false,
   '["insurance_total_loss_determination","settlement_letter","original_title","power_of_attorney","title_assignment","odometer_disclosure","bmv_application","supporting_correspondence"]'::jsonb,
   'Starting checklist. Verify Kentucky title-brand and total-loss requirements before relying on it.')
ON CONFLICT (state_code) DO NOTHING;

-- Document requirement rows for insurance transactions use the existing
-- title_document_requirements table (state/transaction specific checklists).
