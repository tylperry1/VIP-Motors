-- VIP Motors — explicit dealership classification for the Location Directory.
-- The global dealership selector and dealership-location filters use this flag
-- instead of a hardcoded name list. Existing title-holder/agency aliases are
-- marked as non-dealerships; administrators can change the flag in Locations.

ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS is_dealership boolean NOT NULL DEFAULT true;

UPDATE public.locations
   SET is_dealership = false
 WHERE lower(btrim(name)) IN ('bmv', 'customer', 'another dealer', 'other', 'midwest title group');
