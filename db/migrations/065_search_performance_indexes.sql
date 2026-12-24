-- Trigram indexes for the leading-wildcard searches used by global search
-- and the title record workspace. All statements are idempotent and make no
-- data changes.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS vehicles_vin_trgm_idx
  ON public.vehicles USING gin (vin gin_trgm_ops);

CREATE INDEX IF NOT EXISTS customers_full_name_trgm_idx
  ON public.customers USING gin ((COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS customers_phone_trgm_idx
  ON public.customers USING gin (phone gin_trgm_ops);
CREATE INDEX IF NOT EXISTS customers_email_trgm_idx
  ON public.customers USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS customers_number_trgm_idx
  ON public.customers USING gin (customer_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS deals_number_trgm_idx
  ON public.deals USING gin (deal_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS title_records_title_number_trgm_idx
  ON public.title_records USING gin (title_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS title_records_deal_number_trgm_idx
  ON public.title_records USING gin (deal_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS title_transactions_receipt_trgm_idx
  ON public.title_transactions USING gin (receipt_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS title_transactions_reference_trgm_idx
  ON public.title_transactions USING gin (submission_reference gin_trgm_ops);
CREATE INDEX IF NOT EXISTS title_transactions_tracking_trgm_idx
  ON public.title_transactions USING gin (tracking_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS title_bmv_submissions_receipt_trgm_idx
  ON public.title_bmv_submissions USING gin (receipt_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS title_bmv_submissions_confirmation_trgm_idx
  ON public.title_bmv_submissions USING gin (confirmation_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS dealers_name_trgm_idx
  ON public.dealers USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS dealers_contact_trgm_idx
  ON public.dealers USING gin (contact_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS dealers_phone_trgm_idx
  ON public.dealers USING gin (phone gin_trgm_ops);
