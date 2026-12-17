-- VIP Motors — unified contact database with separate Customer and Dealer profiles.
-- Additive only: existing customers and dealers keep their IDs, relationships and
-- history. Each existing customer and dealer gets one linked contact record.
-- Overlapping contacts are NOT merged automatically; duplicate candidates are
-- shown for administrator review in the Contacts screen.

CREATE SEQUENCE IF NOT EXISTS public.contact_number_seq START 1001;

CREATE TABLE IF NOT EXISTS public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_number text NOT NULL UNIQUE DEFAULT (
    'CNT-' || lpad(nextval('public.contact_number_seq')::text, 6, '0')
  ),
  first_name text NOT NULL DEFAULT '',
  last_name text NOT NULL DEFAULT '',
  business_name text,
  phone text,
  email text,
  address_line1 text,
  city text,
  state text CHECK (state IS NULL OR char_length(state) = 2),
  zip text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  dealership_location text,
  legacy_customer_id uuid UNIQUE,
  legacy_dealer_id uuid UNIQUE,
  merged_into_contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contacts_name_idx
  ON public.contacts USING gin ((lower(btrim(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '') || ' ' || COALESCE(business_name, '')))) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS contacts_business_idx ON public.contacts (lower(COALESCE(business_name, '')));
CREATE INDEX IF NOT EXISTS contacts_email_idx ON public.contacts (lower(COALESCE(email, '')));
CREATE INDEX IF NOT EXISTS contacts_phone_idx
  ON public.contacts (regexp_replace(COALESCE(phone, ''), '\D', '', 'g'));
CREATE INDEX IF NOT EXISTS contacts_location_idx ON public.contacts (dealership_location_id);
CREATE INDEX IF NOT EXISTS contacts_active_idx ON public.contacts (is_active) WHERE merged_into_contact_id IS NULL;

DROP TRIGGER IF EXISTS contacts_set_updated_at ON public.contacts;
CREATE TRIGGER contacts_set_updated_at
  BEFORE UPDATE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.contact_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('customer', 'dealer')),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contact_id, role)
);

CREATE INDEX IF NOT EXISTS contact_roles_role_idx ON public.contact_roles (role, contact_id);

CREATE TABLE IF NOT EXISTS public.contact_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  activity_type text NOT NULL,
  description text NOT NULL,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contact_activities_contact_idx
  ON public.contact_activities (contact_id, created_at DESC);

-- ------------------------------------------------ link role profiles to contacts
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
ALTER TABLE public.dealers
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;

ALTER TABLE public.dealers ADD COLUMN IF NOT EXISTS license_number text;
ALTER TABLE public.dealers ADD COLUMN IF NOT EXISTS license_state text;
ALTER TABLE public.dealers ADD COLUMN IF NOT EXISTS license_expiration date;
ALTER TABLE public.dealers
  ADD COLUMN IF NOT EXISTS dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
ALTER TABLE public.dealers ADD COLUMN IF NOT EXISTS dealership_location text;

CREATE UNIQUE INDEX IF NOT EXISTS customers_contact_unique ON public.customers (contact_id) WHERE contact_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS dealers_contact_unique ON public.dealers (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS dealers_location_idx ON public.dealers (dealership_location_id);
CREATE INDEX IF NOT EXISTS dealers_state_idx ON public.dealers (state);

-- Dealer documents and dealer profile notes use the existing attachments table.
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'vehicle', 'title_record', 'title_transaction', 'customer_transfer',
      'expense', 'customer', 'bmv_requirement', 'bmv_library_form', 'payment', 'dealer'
    )
  );

-- ------------------------------------------------------------ customer backfill
INSERT INTO public.contacts
  (legacy_customer_id, first_name, last_name, phone, email, address_line1, city, state, zip, notes,
   is_active, dealership_location_id, dealership_location, created_by, created_at, updated_at)
SELECT c.id, c.first_name, c.last_name, c.phone, c.email, c.address_line1, c.city, c.state, c.zip, c.notes,
       (c.archived_at IS NULL), c.dealership_location_id, c.dealership_location,
       c.created_by, c.created_at, c.updated_at
  FROM public.customers c
 WHERE NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.legacy_customer_id = c.id);

UPDATE public.customers c
   SET contact_id = ct.id
  FROM public.contacts ct
 WHERE ct.legacy_customer_id = c.id
   AND c.contact_id IS NULL;

INSERT INTO public.contact_roles (contact_id, role, created_by, created_at)
SELECT ct.id, 'customer', NULL, ct.created_at
  FROM public.contacts ct
 WHERE ct.legacy_customer_id IS NOT NULL
ON CONFLICT (contact_id, role) DO NOTHING;

-- -------------------------------------------------------------- dealer backfill
INSERT INTO public.contacts
  (legacy_dealer_id, first_name, last_name, business_name, phone, email, address_line1, city, state, zip, notes,
   is_active, dealership_location_id, dealership_location, created_by, created_at, updated_at)
SELECT d.id,
       COALESCE(split_part(btrim(COALESCE(d.contact_name, '')), ' ', 1), ''),
       COALESCE(NULLIF(btrim(substr(btrim(COALESCE(d.contact_name, '')), length(split_part(btrim(COALESCE(d.contact_name, '')), ' ', 1)) + 1)), ''), ''),
       d.name, d.phone, d.email, d.address, d.city, d.state, d.zip, d.notes,
       (d.deleted_at IS NULL), d.dealership_location_id, d.dealership_location,
       d.created_by, d.created_at, d.updated_at
  FROM public.dealers d
 WHERE NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.legacy_dealer_id = d.id);

UPDATE public.dealers d
   SET contact_id = ct.id
  FROM public.contacts ct
 WHERE ct.legacy_dealer_id = d.id
   AND d.contact_id IS NULL;

INSERT INTO public.contact_roles (contact_id, role, created_by, created_at)
SELECT ct.id, 'dealer', NULL, ct.created_at
  FROM public.contacts ct
 WHERE ct.legacy_dealer_id IS NOT NULL
ON CONFLICT (contact_id, role) DO NOTHING;

-- ------------------------------------------------------------ role change history
INSERT INTO public.contact_activities
  (contact_id, activity_type, description, metadata, created_at)
SELECT ct.id, 'contact.created',
       CASE WHEN ct.legacy_dealer_id IS NOT NULL AND ct.legacy_customer_id IS NULL
            THEN 'Dealer record linked to the central contact database.'
            ELSE 'Customer record linked to the central contact database.' END,
       jsonb_build_object('migrated', true), ct.created_at
  FROM public.contacts ct
 WHERE NOT EXISTS (
   SELECT 1 FROM public.contact_activities ca
    WHERE ca.contact_id = ct.id AND ca.activity_type = 'contact.created'
 );
