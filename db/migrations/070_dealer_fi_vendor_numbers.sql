-- VIP Motors — dedicated dealer identification fields.
-- Dealer Number continues to use public.dealers.license_number.
-- FI Number and Vendor Number get separate columns so identifiers are never combined.
ALTER TABLE public.dealers
  ADD COLUMN IF NOT EXISTS fi_number text,
  ADD COLUMN IF NOT EXISTS vendor_number text;
