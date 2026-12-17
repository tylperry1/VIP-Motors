-- VIP Motors — centralized customer database with dealership locations,
-- multiple deals, customer-vehicle history, customer expenses, customer
-- documents and customer activity history.
-- Additive only: existing customers, vehicles, title records, transfers,
-- transactions, expenses and attachments are preserved.

-- ---------------------------------------------------------------- customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS dealership_location text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS customers_archived_idx ON public.customers (archived_at);
CREATE INDEX IF NOT EXISTS customers_location_idx ON public.customers (dealership_location_id);
CREATE INDEX IF NOT EXISTS customers_email_idx ON public.customers (lower(email));

-- Backfill known dealership location ids from the central directory.
UPDATE public.customers c
   SET dealership_location_id = l.id,
       dealership_location = l.name
  FROM public.locations l
 WHERE c.dealership_location_id IS NULL
   AND NULLIF(btrim(c.dealership_location), '') IS NOT NULL
   AND lower(l.name) = lower(btrim(c.dealership_location));

-- ---------------------------------------------------------------- deals
-- A customer may have multiple deals; deal_number is intentionally NOT unique.
CREATE TABLE IF NOT EXISTS public.deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_number text NOT NULL,
  customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL,
  location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  dealership_location text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deals_customer_idx ON public.deals (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_vehicle_idx ON public.deals (vehicle_id);
CREATE INDEX IF NOT EXISTS deals_number_idx ON public.deals (lower(deal_number));

DROP TRIGGER IF EXISTS deals_set_updated_at ON public.deals;
CREATE TRIGGER deals_set_updated_at
  BEFORE UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES public.deals (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS vehicles_deal_idx ON public.vehicles (deal_id);

ALTER TABLE public.title_records ADD COLUMN IF NOT EXISTS deal_number text;

-- Preserve every existing vehicle/customer association as current history.
CREATE TABLE IF NOT EXISTS public.customer_vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers (id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles (id) ON DELETE CASCADE,
  relationship text NOT NULL DEFAULT 'customer',
  is_current boolean NOT NULL DEFAULT true,
  start_date date NOT NULL DEFAULT CURRENT_DATE,
  end_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_vehicles_pair_unique
  ON public.customer_vehicles (customer_id, vehicle_id);
CREATE INDEX IF NOT EXISTS customer_vehicles_vehicle_idx ON public.customer_vehicles (vehicle_id);
CREATE INDEX IF NOT EXISTS customer_vehicles_customer_idx ON public.customer_vehicles (customer_id, is_current);

DROP TRIGGER IF EXISTS customer_vehicles_set_updated_at ON public.customer_vehicles;
CREATE TRIGGER customer_vehicles_set_updated_at
  BEFORE UPDATE ON public.customer_vehicles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- customer expenses
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS expenses_customer_idx ON public.expenses (customer_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------- customer documents
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN ('vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense', 'customer')
  );

-- ---------------------------------------------------------------- activity history
CREATE TABLE IF NOT EXISTS public.customer_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers (id) ON DELETE CASCADE,
  activity_type text NOT NULL,
  description text NOT NULL,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_activities_customer_idx
  ON public.customer_activities (customer_id, created_at DESC);

-- ================================================================ BACKFILL
-- Existing vehicle deals become deal records linked to the same customer,
-- vehicle and dealership location.
INSERT INTO public.deals
  (deal_number, customer_id, vehicle_id, location_id, dealership_location, created_by, created_at, updated_at)
SELECT btrim(v.deal_number), v.customer_id, v.id, v.dealership_location_id,
       NULLIF(btrim(v.dealership_location), ''), v.created_by, v.created_at, v.updated_at
  FROM public.vehicles v
 WHERE NULLIF(btrim(v.deal_number), '') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.deals d WHERE d.vehicle_id = v.id);

UPDATE public.vehicles v
   SET deal_id = d.id
  FROM public.deals d
 WHERE v.deal_id IS NULL
   AND d.vehicle_id = v.id;

UPDATE public.title_records tr
   SET deal_number = v.deal_number
  FROM public.vehicles v
 WHERE tr.vehicle_id = v.id
   AND tr.deal_number IS NULL
   AND NULLIF(btrim(v.deal_number), '') IS NOT NULL;

INSERT INTO public.customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date)
SELECT v.customer_id, v.id, 'customer', true, v.created_at::date
  FROM public.vehicles v
 WHERE v.customer_id IS NOT NULL
ON CONFLICT (customer_id, vehicle_id) DO NOTHING;

-- Expenses tied to a customer's vehicle are backfilled with that customer.
UPDATE public.expenses e
   SET customer_id = v.customer_id
  FROM public.vehicles v
 WHERE e.customer_id IS NULL
   AND e.vehicle_id = v.id
   AND v.customer_id IS NOT NULL;
