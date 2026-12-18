-- VIP Motors — Unified title compensation system.
-- Additive only. Existing title transactions, BMV submissions, earnings,
-- payments, weekly snapshots and historical records are preserved.
--
-- Qualifying title transaction types:
--   customer_title_transaction      Customer Title Transaction
--   auction_dealer_acquisition      Auction / Dealer Acquisition
--   dealer_to_dealer_transfer       Dealer-to-Dealer Transfer
--   duplicate_title_application     Duplicate Title Application
--   other_title_transaction         Other Title Transaction (description required)

-- ---------------------------------------------------------------- title transactions
ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS title_transaction_type text;

ALTER TABLE public.title_transactions DROP CONSTRAINT IF EXISTS title_transactions_title_category_check;
ALTER TABLE public.title_transactions
  ADD CONSTRAINT title_transactions_title_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'duplicate_title_application',
      'other_title_transaction'
    )
  );

-- ---------------------------------------------------------------- qualifying BMV submissions
ALTER TABLE public.title_bmv_submissions
  ADD COLUMN IF NOT EXISTS title_transaction_type text,
  ADD COLUMN IF NOT EXISTS transaction_description text,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS submission_key text,
  ADD COLUMN IF NOT EXISTS bmv_status text NOT NULL DEFAULT 'submitted',
  ADD COLUMN IF NOT EXISTS bmv_status_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS bmv_status_updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_flagged_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_flag_reason text;

ALTER TABLE public.title_bmv_submissions DROP CONSTRAINT IF EXISTS title_bmv_submissions_category_check;
ALTER TABLE public.title_bmv_submissions
  ADD CONSTRAINT title_bmv_submissions_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'duplicate_title_application',
      'other_title_transaction'
    )
  );

ALTER TABLE public.title_bmv_submissions DROP CONSTRAINT IF EXISTS title_bmv_submissions_other_description_check;
ALTER TABLE public.title_bmv_submissions
  ADD CONSTRAINT title_bmv_submissions_other_description_check CHECK (
    title_transaction_type IS DISTINCT FROM 'other_title_transaction'
    OR NULLIF(btrim(COALESCE(transaction_description, '')), '') IS NOT NULL
  );

ALTER TABLE public.title_bmv_submissions DROP CONSTRAINT IF EXISTS title_bmv_submissions_bmv_status_check;
ALTER TABLE public.title_bmv_submissions
  ADD CONSTRAINT title_bmv_submissions_bmv_status_check CHECK (
    bmv_status IN ('submitted', 'pending', 'approved', 'rejected')
  );

-- Stable submission identifier used for idempotency. Existing rows keep a
-- deterministic key derived from their transaction id.
UPDATE public.title_bmv_submissions
   SET submission_key = COALESCE(NULLIF(idempotency_key, ''), 'tx:' || title_transaction_id::text)
 WHERE submission_key IS NULL;

ALTER TABLE public.title_bmv_submissions ALTER COLUMN submission_key SET NOT NULL;

-- Direct inserts that omit the key still receive a stable per-transaction key.
CREATE OR REPLACE FUNCTION public.set_title_bmv_submission_key()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.submission_key IS NULL OR btrim(NEW.submission_key) = '' THEN
    NEW.submission_key := COALESCE(
      NULLIF(btrim(COALESCE(NEW.idempotency_key, '')), ''),
      'tx:' || NEW.title_transaction_id::text
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS title_bmv_submissions_set_key ON public.title_bmv_submissions;
CREATE TRIGGER title_bmv_submissions_set_key
  BEFORE INSERT ON public.title_bmv_submissions
  FOR EACH ROW EXECUTE FUNCTION public.set_title_bmv_submission_key();
CREATE UNIQUE INDEX IF NOT EXISTS title_bmv_submissions_submission_key_unique
  ON public.title_bmv_submissions (submission_key);
CREATE UNIQUE INDEX IF NOT EXISTS title_bmv_submissions_idempotency_key_unique
  ON public.title_bmv_submissions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS title_bmv_submissions_category_idx
  ON public.title_bmv_submissions (title_transaction_type, submission_date DESC);

-- ---------------------------------------------------------------- per-title earnings records
ALTER TABLE public.employee_title_earnings
  ADD COLUMN IF NOT EXISTS title_transaction_type text,
  ADD COLUMN IF NOT EXISTS transaction_description text,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_by_name_snapshot text,
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dealership_location_name text,
  ADD COLUMN IF NOT EXISTS bmv_location_id uuid REFERENCES public.bmv_locations (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bmv_location_name text,
  ADD COLUMN IF NOT EXISTS review_flagged_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_flag_reason text,
  ADD COLUMN IF NOT EXISTS review_flagged_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS adjustment_total numeric(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.employee_title_earnings DROP CONSTRAINT IF EXISTS employee_title_earnings_category_check;
ALTER TABLE public.employee_title_earnings
  ADD CONSTRAINT employee_title_earnings_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'duplicate_title_application',
      'other_title_transaction'
    )
  );

CREATE INDEX IF NOT EXISTS employee_title_earnings_category_idx
  ON public.employee_title_earnings (title_transaction_type, week_start DESC);

-- ---------------------------------------------------------------- earning adjustments
-- Corrections and reversals never rewrite the original earning. They add a
-- separate, permanent, audited adjustment row.
CREATE TABLE IF NOT EXISTS public.employee_title_earning_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  earning_id uuid NOT NULL REFERENCES public.employee_title_earnings (id) ON DELETE RESTRICT,
  submission_id uuid NOT NULL REFERENCES public.title_bmv_submissions (id) ON DELETE RESTRICT,
  amount_delta numeric(12, 2) NOT NULL CHECK (amount_delta <> 0),
  reason text NOT NULL,
  previous_amount numeric(12, 2) NOT NULL,
  new_amount numeric(12, 2) NOT NULL,
  adjusted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  adjusted_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS employee_title_earning_adjustments_earning_idx
  ON public.employee_title_earning_adjustments (earning_id, created_at DESC);

DROP TRIGGER IF EXISTS employee_title_earning_adjustments_prevent_change ON public.employee_title_earning_adjustments;
CREATE TRIGGER employee_title_earning_adjustments_prevent_change
  BEFORE UPDATE OR DELETE ON public.employee_title_earning_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_audit_change();

-- ---------------------------------------------------------------- earning generation outbox
-- One event per qualifying submission. Records failed and completed earning
-- generation attempts so a failure is visible and can be retried safely.
CREATE TABLE IF NOT EXISTS public.earning_generation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.title_bmv_submissions (id) ON DELETE RESTRICT,
  title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL,
  event_type text NOT NULL DEFAULT 'earning_generation',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS earning_generation_events_status_idx
  ON public.earning_generation_events (status, created_at);

DROP TRIGGER IF EXISTS earning_generation_events_set_updated_at ON public.earning_generation_events;
CREATE TRIGGER earning_generation_events_set_updated_at
  BEFORE UPDATE ON public.earning_generation_events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS earning_generation_events_prevent_delete ON public.earning_generation_events;
CREATE TRIGGER earning_generation_events_prevent_delete
  BEFORE DELETE ON public.earning_generation_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_record_delete();

-- ---------------------------------------------------------------- audit actions
ALTER TABLE public.title_earnings_audits DROP CONSTRAINT IF EXISTS title_earnings_audits_action_check;
ALTER TABLE public.title_earnings_audits
  ADD CONSTRAINT title_earnings_audits_action_check
  CHECK (action IN (
    'earned', 'corrected', 'reversed', 'reattributed', 'reconciled', 'reconciliation_reversed', 'restored',
    'bmv_status_changed', 'flagged_for_review', 'adjusted', 'transaction_type_changed',
    'earning_generation_failed', 'earning_generation_retried'
  ));

-- ---------------------------------------------------------------- rate extensibility
-- Optional transaction-type-specific rate. NULL means the rate applies to all
-- qualifying title transaction types (existing behavior).
ALTER TABLE public.employee_compensation_rates
  ADD COLUMN IF NOT EXISTS title_transaction_type text;

ALTER TABLE public.employee_compensation_rates DROP CONSTRAINT IF EXISTS employee_compensation_rates_category_check;
ALTER TABLE public.employee_compensation_rates
  ADD CONSTRAINT employee_compensation_rates_category_check CHECK (
    title_transaction_type IS NULL OR title_transaction_type IN (
      'customer_title_transaction', 'auction_dealer_acquisition',
      'dealer_to_dealer_transfer', 'duplicate_title_application',
      'other_title_transaction'
    )
  );

-- ---------------------------------------------------------------- weekly snapshot columns
ALTER TABLE public.weekly_earnings_snapshots
  ADD COLUMN IF NOT EXISTS customer_submissions integer NOT NULL DEFAULT 0 CHECK (customer_submissions >= 0),
  ADD COLUMN IF NOT EXISTS auction_submissions integer NOT NULL DEFAULT 0 CHECK (auction_submissions >= 0),
  ADD COLUMN IF NOT EXISTS dealer_transfer_submissions integer NOT NULL DEFAULT 0 CHECK (dealer_transfer_submissions >= 0),
  ADD COLUMN IF NOT EXISTS duplicate_submissions integer NOT NULL DEFAULT 0 CHECK (duplicate_submissions >= 0),
  ADD COLUMN IF NOT EXISTS other_submissions integer NOT NULL DEFAULT 0 CHECK (other_submissions >= 0),
  ADD COLUMN IF NOT EXISTS title_adjustments numeric(12, 2) NOT NULL DEFAULT 0;

-- Historical submission rows keep title_transaction_type = NULL when the type
-- cannot be established reliably. No historical earnings are generated here.
