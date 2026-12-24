-- VIP Motors — Customer Management Center.
-- Additive only: extends the existing customer deal-number relationship and
-- adds structured customer notes. Existing customer, deal, vehicle, title,
-- transfer, expense and document records are preserved.

ALTER TABLE public.customer_deal_numbers
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL;
ALTER TABLE public.customer_deal_numbers
  ADD COLUMN IF NOT EXISTS title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL;
ALTER TABLE public.customer_deal_numbers
  ADD COLUMN IF NOT EXISTS notes text;

CREATE INDEX IF NOT EXISTS customer_deal_numbers_vehicle_idx
  ON public.customer_deal_numbers (vehicle_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_deal_numbers_title_transaction_idx
  ON public.customer_deal_numbers (title_transaction_id) WHERE title_transaction_id IS NOT NULL;

-- Backfill vehicle links from the existing deals relationship when a deal
-- number matches the customer and dealership. Ambiguous matches stay unlinked.
UPDATE public.customer_deal_numbers cdn
   SET vehicle_id = matched.vehicle_id
  FROM (
    SELECT DISTINCT ON (cdn_inner.id)
           cdn_inner.id AS deal_number_id,
           d.vehicle_id
      FROM public.customer_deal_numbers cdn_inner
      JOIN public.deals d
        ON d.customer_id = cdn_inner.customer_id
       AND lower(btrim(d.deal_number)) = lower(btrim(cdn_inner.deal_number))
       AND d.vehicle_id IS NOT NULL
       AND (
         cdn_inner.dealership_location_id IS NULL
         OR d.location_id IS NULL
         OR d.location_id = cdn_inner.dealership_location_id
       )
     ORDER BY cdn_inner.id, d.created_at DESC
  ) matched
 WHERE cdn.id = matched.deal_number_id
   AND cdn.vehicle_id IS NULL;

CREATE TABLE IF NOT EXISTS public.customer_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers (id) ON DELETE CASCADE,
  body text NOT NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS customer_notes_customer_idx
  ON public.customer_notes (customer_id, created_at DESC)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS customer_notes_set_updated_at ON public.customer_notes;
CREATE TRIGGER customer_notes_set_updated_at
  BEFORE UPDATE ON public.customer_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
