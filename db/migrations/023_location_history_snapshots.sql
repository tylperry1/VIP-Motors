-- VIP Motors — preserve originating dealership location on historical records.
-- Current vehicle/customer location can change later; these snapshots keep the
-- dealership location that applied when each record was created.

ALTER TABLE public.title_transactions
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.customer_transfers
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.title_completions
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS title_transactions_dealership_location_idx
  ON public.title_transactions (dealership_location_id);
CREATE INDEX IF NOT EXISTS customer_transfers_dealership_location_idx
  ON public.customer_transfers (dealership_location_id);
CREATE INDEX IF NOT EXISTS expenses_dealership_location_idx
  ON public.expenses (dealership_location_id);
CREATE INDEX IF NOT EXISTS title_completions_dealership_location_idx
  ON public.title_completions (dealership_location_id);

-- Backfill existing historical rows from their current linked records.
UPDATE public.title_transactions t
   SET dealership_location_id = v.dealership_location_id
  FROM public.vehicles v
 WHERE v.id = t.vehicle_id
   AND t.dealership_location_id IS NULL;

UPDATE public.customer_transfers ct
   SET dealership_location_id = v.dealership_location_id
  FROM public.vehicles v
 WHERE v.id = ct.vehicle_id
   AND ct.dealership_location_id IS NULL;

UPDATE public.expenses e
   SET dealership_location_id = COALESCE(
     (SELECT v.dealership_location_id FROM public.vehicles v WHERE v.id = e.vehicle_id),
     (SELECT c.dealership_location_id
        FROM public.customers c
       WHERE c.id = COALESCE(
         e.customer_id,
         (SELECT v.customer_id FROM public.vehicles v WHERE v.id = e.vehicle_id)
       ))
   )
 WHERE e.dealership_location_id IS NULL;

UPDATE public.title_completions tc
   SET dealership_location_id = v.dealership_location_id
  FROM public.vehicles v
 WHERE v.id = tc.vehicle_id
   AND tc.dealership_location_id IS NULL;

-- New title completions capture the vehicle's dealership location at completion.
CREATE OR REPLACE FUNCTION public.record_title_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  vehicle_location uuid;
BEGIN
  IF NEW.title_status = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.title_status IS DISTINCT FROM 'completed') THEN
    SELECT dealership_location_id INTO vehicle_location
      FROM public.vehicles
     WHERE id = NEW.vehicle_id;
    INSERT INTO public.title_completions (vehicle_id, completed_at, source, dealership_location_id)
    VALUES (NEW.vehicle_id, now(), 'status_change', vehicle_location);
  END IF;
  RETURN NEW;
END;
$$;
