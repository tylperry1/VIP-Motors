-- 063 Unify customer deal numbers into the authoritative deals table.
--
-- The customer profile Deal Numbers workspace previously stored rows in
-- customer_deal_numbers while vehicles, titles, BMV workflows and merge tools
-- used deals. This migration extends deals with the customer-profile fields and
-- imports safe legacy rows. Conflicting legacy rows are left untouched and
-- recorded in deal_migration_conflicts for manual review. No deal rows are
-- merged when identifiers, customers, vehicles, locations or dates disagree.

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS deal_date date,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS title_transaction_id uuid REFERENCES public.title_transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_customer_deal_number_id uuid REFERENCES public.customer_deal_numbers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS deals_customer_date_idx
  ON public.deals (customer_id, deal_date DESC NULLS LAST, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_vehicle_idx
  ON public.deals (vehicle_id);
CREATE INDEX IF NOT EXISTS deals_legacy_customer_deal_number_idx
  ON public.deals (legacy_customer_deal_number_id);

CREATE TABLE IF NOT EXISTS public.deal_migration_conflicts (
  id bigserial PRIMARY KEY,
  legacy_customer_deal_number_id uuid NOT NULL,
  customer_id uuid,
  deal_number text,
  reason text NOT NULL,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (legacy_customer_deal_number_id)
);

DO $$
DECLARE
  legacy record;
  existing record;
  vehicle_row record;
  location_name text;
  new_deal_id uuid;
  reasons text[];
BEGIN
  FOR legacy IN
    SELECT cdn.*, l.name AS resolved_location_name
      FROM public.customer_deal_numbers cdn
      LEFT JOIN public.locations l ON l.id = cdn.dealership_location_id
     ORDER BY cdn.created_at ASC, cdn.id ASC
  LOOP
    IF NULLIF(btrim(legacy.deal_number), '') IS NULL THEN
      CONTINUE;
    END IF;

    SELECT d.* INTO existing
      FROM public.deals d
     WHERE lower(btrim(d.deal_number)) = lower(btrim(legacy.deal_number))
     LIMIT 1;

    IF FOUND THEN
      reasons := ARRAY[]::text[];
      IF existing.customer_id IS NOT NULL AND existing.customer_id <> legacy.customer_id THEN
        reasons := array_append(reasons, 'different_customer');
      END IF;
      IF existing.vehicle_id IS NOT NULL AND legacy.vehicle_id IS NOT NULL AND existing.vehicle_id <> legacy.vehicle_id THEN
        reasons := array_append(reasons, 'different_vehicle');
      END IF;
      IF existing.location_id IS NOT NULL AND legacy.dealership_location_id IS NOT NULL
         AND existing.location_id <> legacy.dealership_location_id THEN
        reasons := array_append(reasons, 'different_dealership');
      END IF;
      IF existing.deal_date IS NOT NULL AND legacy.deal_date IS NOT NULL AND existing.deal_date <> legacy.deal_date THEN
        reasons := array_append(reasons, 'different_deal_date');
      END IF;
      IF existing.title_transaction_id IS NOT NULL AND legacy.title_transaction_id IS NOT NULL
         AND existing.title_transaction_id <> legacy.title_transaction_id THEN
        reasons := array_append(reasons, 'different_title_transaction');
      END IF;
      IF existing.notes IS NOT NULL AND legacy.notes IS NOT NULL AND btrim(existing.notes) <> btrim(legacy.notes) THEN
        reasons := array_append(reasons, 'different_notes');
      END IF;

      IF array_length(reasons, 1) > 0 THEN
        INSERT INTO public.deal_migration_conflicts
          (legacy_customer_deal_number_id, customer_id, deal_number, reason, details)
        VALUES (
          legacy.id, legacy.customer_id, legacy.deal_number, array_to_string(reasons, ','),
          jsonb_build_object(
            'legacy', to_jsonb(legacy),
            'existing_deal_id', existing.id,
            'existing', to_jsonb(existing)
          )
        )
        ON CONFLICT (legacy_customer_deal_number_id) DO NOTHING;
        CONTINUE;
      END IF;

      -- Compatible duplicate: fill only empty fields on the existing deal row.
      UPDATE public.deals
         SET customer_id = COALESCE(customer_id, legacy.customer_id),
             vehicle_id = COALESCE(vehicle_id, legacy.vehicle_id),
             location_id = COALESCE(location_id, legacy.dealership_location_id),
             dealership_location = COALESCE(dealership_location, legacy.resolved_location_name, legacy.dealership_location),
             deal_date = COALESCE(deal_date, legacy.deal_date),
             notes = COALESCE(notes, legacy.notes),
             title_transaction_id = COALESCE(title_transaction_id, legacy.title_transaction_id),
             legacy_customer_deal_number_id = COALESCE(legacy_customer_deal_number_id, legacy.id)
       WHERE id = existing.id;

      IF legacy.vehicle_id IS NOT NULL THEN
        UPDATE public.vehicles v
           SET deal_id = existing.id,
               deal_number = existing.deal_number
         WHERE v.id = legacy.vehicle_id
           AND v.deal_id IS NULL
           AND (v.customer_id IS NULL OR v.customer_id = legacy.customer_id);
        UPDATE public.title_records tr
           SET deal_number = existing.deal_number
          FROM public.vehicles v
         WHERE tr.vehicle_id = v.id
           AND v.id = legacy.vehicle_id
           AND v.deal_id = existing.id;
      END IF;
      CONTINUE;
    END IF;

    -- No existing deal has this number. Check whether importing would silently
    -- attach an unrelated vehicle or customer.
    reasons := ARRAY[]::text[];
    IF legacy.vehicle_id IS NOT NULL THEN
      SELECT v.id, v.customer_id, v.deal_id INTO vehicle_row
        FROM public.vehicles v
       WHERE v.id = legacy.vehicle_id
       LIMIT 1;
      IF FOUND THEN
        IF vehicle_row.customer_id IS NOT NULL AND vehicle_row.customer_id <> legacy.customer_id THEN
          reasons := array_append(reasons, 'vehicle_belongs_to_other_customer');
        END IF;
        IF vehicle_row.deal_id IS NOT NULL THEN
          reasons := array_append(reasons, 'vehicle_already_has_current_deal');
        END IF;
      END IF;
    END IF;

    IF legacy.title_transaction_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.title_transactions tt
         WHERE tt.id = legacy.title_transaction_id
           AND tt.customer_id IS NOT NULL
           AND tt.customer_id <> legacy.customer_id
      ) THEN
        reasons := array_append(reasons, 'title_transaction_belongs_to_other_customer');
      END IF;
    END IF;

    IF array_length(reasons, 1) > 0 THEN
      INSERT INTO public.deal_migration_conflicts
        (legacy_customer_deal_number_id, customer_id, deal_number, reason, details)
      VALUES (
        legacy.id, legacy.customer_id, legacy.deal_number, array_to_string(reasons, ','),
        jsonb_build_object('legacy', to_jsonb(legacy))
      )
      ON CONFLICT (legacy_customer_deal_number_id) DO NOTHING;
      CONTINUE;
    END IF;

    INSERT INTO public.deals
      (deal_number, customer_id, vehicle_id, location_id, dealership_location,
       deal_date, notes, title_transaction_id, legacy_customer_deal_number_id,
       created_by, created_at, updated_at)
    VALUES
      (btrim(legacy.deal_number), legacy.customer_id, legacy.vehicle_id, legacy.dealership_location_id,
       COALESCE(legacy.resolved_location_name, legacy.dealership_location), legacy.deal_date, legacy.notes,
       legacy.title_transaction_id, legacy.id, legacy.created_by,
       COALESCE(legacy.created_at, now()), COALESCE(legacy.updated_at, legacy.created_at, now()))
    RETURNING id INTO new_deal_id;

    IF legacy.vehicle_id IS NOT NULL THEN
      UPDATE public.vehicles v
         SET deal_id = new_deal_id,
             deal_number = btrim(legacy.deal_number)
       WHERE v.id = legacy.vehicle_id
         AND v.deal_id IS NULL
         AND (v.customer_id IS NULL OR v.customer_id = legacy.customer_id);
      UPDATE public.title_records tr
         SET deal_number = btrim(legacy.deal_number)
        FROM public.vehicles v
       WHERE tr.vehicle_id = v.id
         AND v.id = legacy.vehicle_id
         AND v.deal_id = new_deal_id;
    END IF;
  END LOOP;
END $$;

-- Keep vehicle text fallback aligned with the authoritative linked deal row.
UPDATE public.vehicles v
   SET deal_number = d.deal_number
  FROM public.deals d
 WHERE v.deal_id = d.id
   AND v.deal_number IS DISTINCT FROM d.deal_number;

UPDATE public.title_records tr
   SET deal_number = d.deal_number
  FROM public.vehicles v
  JOIN public.deals d ON d.id = v.deal_id
 WHERE tr.vehicle_id = v.id
   AND tr.deal_number IS DISTINCT FROM d.deal_number;

-- Link legacy vehicles that carry a deal number without a deal_id to a single
-- unambiguous deal row. Conflicting links are left unchanged for review.
DO $$
DECLARE
  vehicle_row record;
  existing record;
BEGIN
  FOR vehicle_row IN
    SELECT v.id, v.customer_id, v.deal_number
      FROM public.vehicles v
     WHERE v.deal_id IS NULL
       AND v.deleted_at IS NULL
       AND NULLIF(btrim(v.deal_number), '') IS NOT NULL
     ORDER BY v.created_at ASC
  LOOP
    SELECT d.* INTO existing
      FROM public.deals d
     WHERE lower(btrim(d.deal_number)) = lower(btrim(vehicle_row.deal_number))
       AND d.vehicle_id IS NULL
       AND (
         d.customer_id IS NULL
         OR (vehicle_row.customer_id IS NOT NULL AND d.customer_id = vehicle_row.customer_id)
       )
     LIMIT 1;
    IF FOUND THEN
      UPDATE public.deals
         SET vehicle_id = vehicle_row.id,
             customer_id = COALESCE(customer_id, vehicle_row.customer_id)
       WHERE id = existing.id;
      UPDATE public.vehicles
         SET deal_id = existing.id,
             deal_number = existing.deal_number
       WHERE id = vehicle_row.id;
      UPDATE public.title_records
         SET deal_number = existing.deal_number
       WHERE vehicle_id = vehicle_row.id;
    END IF;
  END LOOP;
END $$;
