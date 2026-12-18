-- Lightweight customer-to-deal-number relationship.
-- Additive only. Existing customers, vehicles, deals, title records, transfers
-- and associations are preserved and never rewritten by this migration.
CREATE TABLE IF NOT EXISTS public.customer_deal_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers (id) ON DELETE CASCADE,
  deal_number text NOT NULL,
  dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  dealership_location text,
  deal_date date,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_deal_numbers_customer_idx
  ON public.customer_deal_numbers (customer_id, deal_date DESC NULLS LAST, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_deal_numbers_number_idx
  ON public.customer_deal_numbers (lower(btrim(deal_number)));

-- Prevent the same deal number from being entered twice for one customer and
-- one dealership. A blank dealership is treated as its own location value.
CREATE UNIQUE INDEX IF NOT EXISTS customer_deal_numbers_customer_number_location_unique
  ON public.customer_deal_numbers (customer_id, lower(btrim(deal_number)), dealership_location_id)
  WHERE dealership_location_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS customer_deal_numbers_customer_number_no_location_unique
  ON public.customer_deal_numbers (customer_id, lower(btrim(deal_number)))
  WHERE dealership_location_id IS NULL;

DROP TRIGGER IF EXISTS customer_deal_numbers_set_updated_at ON public.customer_deal_numbers;
CREATE TRIGGER customer_deal_numbers_set_updated_at
  BEFORE UPDATE ON public.customer_deal_numbers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Preserve the deal numbers that appeared in the old "Associated Deal Numbers"
-- section. The previous screen read public.deals linked directly to the customer
-- or linked through one of the customer's vehicles.
INSERT INTO public.customer_deal_numbers
  (customer_id, deal_number, dealership_location_id, dealership_location, deal_date, created_by, created_at, updated_at)
SELECT DISTINCT ON (
         src.customer_id,
         lower(btrim(src.deal_number)),
         COALESCE(src.dealership_location_id, '00000000-0000-0000-0000-000000000000'::uuid)
       )
       src.customer_id,
       btrim(src.deal_number),
       src.dealership_location_id,
       src.dealership_location,
       COALESCE(src.created_at::date, CURRENT_DATE),
       src.created_by,
       src.created_at,
       src.updated_at
  FROM (
    SELECT COALESCE(d.customer_id, v.customer_id, cv.customer_id) AS customer_id,
           d.deal_number,
           COALESCE(d.location_id, v.dealership_location_id) AS dealership_location_id,
           COALESCE(l.name, d.dealership_location, v.dealership_location) AS dealership_location,
           d.created_by, d.created_at, d.updated_at
      FROM public.deals d
      LEFT JOIN public.vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL
      LEFT JOIN public.customer_vehicles cv ON cv.vehicle_id = v.id AND cv.is_current = true
      LEFT JOIN public.locations l ON l.id = COALESCE(d.location_id, v.dealership_location_id)
     WHERE btrim(COALESCE(d.deal_number, '')) <> ''
  ) src
  JOIN public.customers cu ON cu.id = src.customer_id
 WHERE src.customer_id IS NOT NULL
 ORDER BY src.customer_id,
          lower(btrim(src.deal_number)),
          COALESCE(src.dealership_location_id, '00000000-0000-0000-0000-000000000000'::uuid),
          src.created_at DESC
ON CONFLICT DO NOTHING;

-- Also preserve vehicle deal numbers that did not have a matching deals row.
INSERT INTO public.customer_deal_numbers
  (customer_id, deal_number, dealership_location_id, dealership_location, deal_date, created_by, created_at, updated_at)
SELECT v.customer_id,
       btrim(v.deal_number),
       v.dealership_location_id,
       COALESCE(l.name, v.dealership_location),
       v.created_at::date,
       v.created_by,
       v.created_at,
       v.updated_at
  FROM public.vehicles v
  JOIN public.customers cu ON cu.id = v.customer_id
  LEFT JOIN public.locations l ON l.id = v.dealership_location_id
 WHERE v.deleted_at IS NULL
   AND v.customer_id IS NOT NULL
   AND btrim(COALESCE(v.deal_number, '')) <> ''
ON CONFLICT DO NOTHING;
