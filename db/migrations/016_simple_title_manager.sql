-- VIP Motors — simplified title management rebuild.
--
-- Strategy:
--   1. The previous tables are MOVED to the `legacy` schema. No row is deleted.
--      They stay available for manual review and reference.
--   2. New, simple tables are created: customers, dealers, vehicles, title_records,
--      title_transactions, customer_transfers, time_entries, time_entry_audits,
--      expenses and attachments.
--   3. Reliable vehicle, title, customer, expense and document records are copied
--      into the new tables. User accounts, passwords, 2FA and auth tables are
--      NOT touched.

CREATE SCHEMA IF NOT EXISTS legacy;

DO $$
DECLARE
  t text;
  legacy_tables text[] := ARRAY[
    'vehicles', 'locations', 'customers', 'customer_notes', 'customer_vehicles',
    'deals', 'deal_vehicles', 'documents', 'status_history', 'title_submissions',
    'expenses', 'expense_vehicles', 'total_loss_cases', 'total_loss_followups',
    'record_notes', 'import_batches', 'import_reference_rows', 'resources',
    'resource_versions', 'vehicle_resources', 'checklist_templates', 'checklist_items',
    'checklist_template_state', 'checklist_item_state', 'registration_providers',
    'registration_lookups', 'registration_events'
  ];
BEGIN
  FOREACH t IN ARRAY legacy_tables LOOP
    IF to_regclass('public.' || quote_ident(t)) IS NOT NULL
       AND to_regclass('legacy.' || quote_ident(t)) IS NULL THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- customers
CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_number text NOT NULL UNIQUE DEFAULT (
    'CUS-' || lpad(nextval('customer_number_seq')::text, 6, '0')
  ),
  first_name text NOT NULL DEFAULT '',
  last_name text NOT NULL DEFAULT '',
  phone text,
  email text,
  address_line1 text,
  city text,
  state text,
  zip text,
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customers_name_idx
  ON customers (lower(first_name || ' ' || last_name));
CREATE INDEX IF NOT EXISTS customers_phone_idx ON customers (phone);

DROP TRIGGER IF EXISTS customers_set_updated_at ON customers;
CREATE TRIGGER customers_set_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- dealers
CREATE TABLE IF NOT EXISTS dealers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  contact_name text,
  phone text,
  email text,
  address text,
  city text,
  state text,
  zip text,
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS dealers_name_unique ON dealers (lower(name));
CREATE INDEX IF NOT EXISTS dealers_name_idx ON dealers (lower(name));

DROP TRIGGER IF EXISTS dealers_set_updated_at ON dealers;
CREATE TRIGGER dealers_set_updated_at
  BEFORE UPDATE ON dealers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- vehicles
CREATE TABLE IF NOT EXISTS vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vin text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1885 AND 2100),
  make text NOT NULL,
  model text NOT NULL,
  trim text,
  body_style text,
  exterior_color text,
  deal_number text,
  customer_id uuid REFERENCES customers (id) ON DELETE SET NULL,
  dealership_location text NOT NULL DEFAULT '',
  vehicle_location text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'in_inventory' CHECK (
    status IN ('in_inventory', 'pending', 'sold', 'wholesale', 'other')
  ),
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS vehicles_vin_unique ON vehicles (upper(vin));
CREATE INDEX IF NOT EXISTS vehicles_status_idx ON vehicles (status);
CREATE INDEX IF NOT EXISTS vehicles_customer_idx ON vehicles (customer_id);

DROP TRIGGER IF EXISTS vehicles_set_updated_at ON vehicles;
CREATE TRIGGER vehicles_set_updated_at
  BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- title records
CREATE TABLE IF NOT EXISTS title_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL UNIQUE REFERENCES vehicles (id) ON DELETE CASCADE,
  title_status text NOT NULL DEFAULT 'waiting_to_receive' CHECK (
    title_status IN (
      'waiting_to_receive', 'in_house', 'sent_out', 'at_bmv',
      'with_dealer', 'with_customer', 'issue', 'completed'
    )
  ),
  title_state text,
  title_number text,
  title_holder text,
  title_location text,
  date_received date,
  date_sent date,
  date_returned date,
  tracking_number text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS title_records_set_updated_at ON title_records;
CREATE TRIGGER title_records_set_updated_at
  BEFORE UPDATE ON title_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- customer transfers
CREATE TABLE IF NOT EXISTS customer_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers (id) ON DELETE SET NULL,
  customer_name text,
  customer_phone text,
  deal_number text,
  current_title_state text,
  destination_title_state text,
  date_requested date NOT NULL DEFAULT CURRENT_DATE,
  date_submitted date,
  bmv_receipt text,
  date_completed date,
  status text NOT NULL DEFAULT 'needs_transfer' CHECK (
    status IN ('needs_transfer', 'ready_to_process', 'submitted', 'waiting_on_bmv', 'issue', 'completed')
  ),
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_transfers_vehicle_idx ON customer_transfers (vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_transfers_status_idx ON customer_transfers (status);
CREATE INDEX IF NOT EXISTS customer_transfers_customer_idx ON customer_transfers (customer_id);

DROP TRIGGER IF EXISTS customer_transfers_set_updated_at ON customer_transfers;
CREATE TRIGGER customer_transfers_set_updated_at
  BEFORE UPDATE ON customer_transfers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- title transactions (permanent history)
CREATE TABLE IF NOT EXISTS title_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  transaction_type text NOT NULL CHECK (
    transaction_type IN (
      'title_received', 'title_sent', 'dealer_handoff', 'bmv_submission', 'bmv_return',
      'customer_title_transfer', 'title_correction', 'title_reassignment', 'other'
    )
  ),
  transaction_date date NOT NULL DEFAULT CURRENT_DATE,
  previous_holder text,
  new_holder text,
  previous_location text,
  new_location text,
  given_by text,
  received_by text,
  party_type text CHECK (party_type IS NULL OR party_type IN ('dealer', 'customer', 'agency', 'other')),
  party_name text,
  dealer_id uuid REFERENCES dealers (id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers (id) ON DELETE SET NULL,
  customer_transfer_id uuid REFERENCES customer_transfers (id) ON DELETE SET NULL,
  tracking_number text,
  receipt_date date,
  return_date date,
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_transactions_vehicle_idx ON title_transactions (vehicle_id, transaction_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS title_transactions_dealer_idx ON title_transactions (dealer_id);
CREATE INDEX IF NOT EXISTS title_transactions_type_idx ON title_transactions (transaction_type);

-- ---------------------------------------------------------------- timesheets
CREATE TABLE IF NOT EXISTS time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  clock_in timestamptz NOT NULL,
  clock_out timestamptz,
  break_minutes integer NOT NULL DEFAULT 0 CHECK (break_minutes >= 0 AND break_minutes <= 1440),
  total_hours numeric(8, 2),
  notes text,
  original_clock_in timestamptz NOT NULL,
  original_clock_out timestamptz,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One active (open) shift per user. This makes duplicate active clock-ins impossible.
CREATE UNIQUE INDEX IF NOT EXISTS time_entries_one_active_per_user
  ON time_entries (user_id) WHERE clock_out IS NULL;

CREATE INDEX IF NOT EXISTS time_entries_user_date_idx ON time_entries (user_id, clock_in DESC);

DROP TRIGGER IF EXISTS time_entries_set_updated_at ON time_entries;
CREATE TRIGGER time_entries_set_updated_at
  BEFORE UPDATE ON time_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS time_entry_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  time_entry_id uuid REFERENCES time_entries (id) ON DELETE SET NULL,
  user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  changed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  changed_by_name text,
  reason text,
  action text NOT NULL DEFAULT 'correction' CHECK (action IN ('correction', 'deletion', 'creation')),
  previous_values jsonb,
  new_values jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS time_entry_audits_entry_idx ON time_entry_audits (time_entry_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS time_entry_audits_user_idx ON time_entry_audits (user_id, changed_at DESC);

-- ---------------------------------------------------------------- expenses
CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date date NOT NULL DEFAULT CURRENT_DATE,
  description text NOT NULL,
  category text NOT NULL CHECK (
    category IN ('bmv_fees', 'title_fees', 'gas', 'travel', 'parking', 'supplies', 'other')
  ),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  payment_method text,
  vehicle_id uuid REFERENCES vehicles (id) ON DELETE SET NULL,
  vin_text text,
  dealer_id uuid REFERENCES dealers (id) ON DELETE SET NULL,
  title_transaction_id uuid REFERENCES title_transactions (id) ON DELETE SET NULL,
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (expense_date DESC);
CREATE INDEX IF NOT EXISTS expenses_category_idx ON expenses (category);
CREATE INDEX IF NOT EXISTS expenses_vehicle_idx ON expenses (vehicle_id);
CREATE INDEX IF NOT EXISTS expenses_dealer_idx ON expenses (dealer_id);

DROP TRIGGER IF EXISTS expenses_set_updated_at ON expenses;
CREATE TRIGGER expenses_set_updated_at
  BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- attachments
CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (
    entity_type IN ('vehicle', 'title_record', 'title_transaction', 'customer_transfer', 'expense')
  ),
  entity_id uuid NOT NULL,
  original_filename text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  category text NOT NULL DEFAULT 'other',
  mime_type text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  uploaded_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attachments_entity_idx ON attachments (entity_type, entity_id, created_at DESC);

-- ================================================================ BACKFILL
-- Customers (same ids keep every relationship intact).
INSERT INTO public.customers
  (id, customer_number, first_name, last_name, phone, email, address_line1, city, state, zip, notes, created_by, created_at, updated_at)
SELECT id, customer_number, first_name, last_name, phone, email, address_line1, city, state, zip, notes, created_by, created_at, updated_at
FROM legacy.customers
ON CONFLICT DO NOTHING;

-- Customers that existed only as free text on a legacy vehicle.
INSERT INTO public.customers (first_name, last_name, phone, email)
SELECT s.first_name, s.last_name, s.phone, s.email
FROM (
  SELECT DISTINCT ON (
           lower(trim(v.customer_name)),
           COALESCE(regexp_replace(COALESCE(v.customer_phone, ''), '\D', '', 'g'), '')
         )
         split_part(trim(v.customer_name), ' ', 1) AS first_name,
         trim(substr(trim(v.customer_name), length(split_part(trim(v.customer_name), ' ', 1)) + 1)) AS last_name,
         NULLIF(trim(v.customer_phone), '') AS phone,
         NULLIF(trim(v.customer_email), '') AS email
    FROM legacy.vehicles v
   WHERE v.customer_id IS NULL
     AND NULLIF(trim(v.customer_name), '') IS NOT NULL
   ORDER BY lower(trim(v.customer_name)),
            COALESCE(regexp_replace(COALESCE(v.customer_phone, ''), '\D', '', 'g'), ''),
            v.created_at
) s
WHERE NOT EXISTS (
  SELECT 1 FROM public.customers c
   WHERE lower(trim(c.first_name || ' ' || c.last_name)) = lower(trim(s.first_name || ' ' || s.last_name))
     AND COALESCE(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g'), '')
       = COALESCE(regexp_replace(COALESCE(s.phone, ''), '\D', '', 'g'), '')
);

-- Vehicles (ids preserved).
INSERT INTO public.vehicles
  (id, vin, year, make, model, deal_number, customer_id, dealership_location, vehicle_location,
   status, notes, created_by, created_at, updated_at)
SELECT v.id,
       upper(v.vin),
       v.year,
       v.make,
       v.model,
       v.deal_number,
       COALESCE(
         v.customer_id,
         (
           SELECT c.id
             FROM public.customers c
            WHERE lower(trim(c.first_name || ' ' || c.last_name)) = lower(trim(v.customer_name))
              AND COALESCE(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g'), '')
                = COALESCE(regexp_replace(COALESCE(v.customer_phone, ''), '\D', '', 'g'), '')
            ORDER BY c.created_at
            LIMIT 1
         )
       ),
       COALESCE(l.location_name, ''),
       COALESCE(l.location_name, ''),
       CASE WHEN v.sale_status = 'sold' THEN 'sold' ELSE 'in_inventory' END,
       v.review_note,
       v.created_by,
       v.created_at,
       v.updated_at
  FROM legacy.vehicles v
  LEFT JOIN legacy.locations l ON l.id = v.location_id
ON CONFLICT DO NOTHING;

-- Title records, one per migrated vehicle.
INSERT INTO public.title_records
  (vehicle_id, title_status, title_state, title_number, title_holder, title_location,
   date_received, date_sent, date_returned, notes)
SELECT v.id,
       CASE v.status
         WHEN 'awaiting_title' THEN 'waiting_to_receive'
         WHEN 'waiting_on_documents' THEN 'waiting_to_receive'
         WHEN 'title_received' THEN 'in_house'
         WHEN 'needs_processing' THEN 'in_house'
         WHEN 'ready_to_process' THEN 'in_house'
         WHEN 'submitted_bmv' THEN 'at_bmv'
         WHEN 'waiting_on_bmv' THEN 'at_bmv'
         WHEN 'title_out' THEN 'sent_out'
         WHEN 'issue_rejection' THEN 'issue'
         WHEN 'issue' THEN 'issue'
         WHEN 'not_completed' THEN 'waiting_to_receive'
         WHEN 'title_issued' THEN 'completed'
         WHEN 'completed' THEN 'completed'
         ELSE 'waiting_to_receive'
       END,
       COALESCE(NULLIF(v.bmv_state, ''), NULLIF(v.state, '')),
       v.title_number,
       CASE WHEN v.status IN ('completed', 'title_issued') THEN 'Customer' ELSE 'VIP Motors' END,
       COALESCE(l.location_name, ''),
       v.date_title_received,
       v.date_submitted,
       v.date_issued,
       'Migrated from the previous title tracker.'
  FROM legacy.vehicles v
  JOIN public.vehicles nv ON nv.id = v.id
  LEFT JOIN legacy.locations l ON l.id = v.location_id
ON CONFLICT (vehicle_id) DO NOTHING;

-- History entries for dates that were recorded on the legacy vehicle.
INSERT INTO public.title_transactions
  (vehicle_id, transaction_type, transaction_date, new_holder, new_location, notes)
SELECT v.id, x.ttype, x.tdate, x.new_holder, x.new_location, 'Migrated from the previous title tracker.'
  FROM legacy.vehicles v
  JOIN public.vehicles nv ON nv.id = v.id
  LEFT JOIN legacy.locations l ON l.id = v.location_id
  CROSS JOIN LATERAL (VALUES
    ('title_received', v.date_title_received, 'VIP Motors', COALESCE(l.location_name, '')),
    ('bmv_submission', v.date_submitted, 'BMV', 'BMV'),
    ('bmv_return', v.date_issued, 'VIP Motors', COALESCE(l.location_name, ''))
  ) AS x(ttype, tdate, new_holder, new_location)
 WHERE x.tdate IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.title_transactions tt
      WHERE tt.vehicle_id = v.id AND tt.notes = 'Migrated from the previous title tracker.'
   );

-- Expenses (ids preserved; unknown legacy categories become "other").
INSERT INTO public.expenses
  (id, expense_date, description, category, amount, payment_method, vehicle_id, vin_text,
   dealer_id, notes, created_by, created_at, updated_at)
SELECT e.id,
       e.expense_date,
       e.description,
       CASE e.category
         WHEN 'bmv_fees' THEN 'bmv_fees'
         WHEN 'title_fees' THEN 'title_fees'
         WHEN 'registration' THEN 'title_fees'
         WHEN 'gas' THEN 'gas'
         WHEN 'parking' THEN 'parking'
         WHEN 'travel' THEN 'travel'
         ELSE 'other'
       END,
       COALESCE(e.amount, 0),
       e.payment_method,
       (
         SELECT ev.vehicle_id FROM legacy.expense_vehicles ev
          WHERE ev.expense_id = e.id
            AND EXISTS (SELECT 1 FROM public.vehicles nv WHERE nv.id = ev.vehicle_id)
          LIMIT 1
       ),
       NULLIF(trim(COALESCE(e.vin_text, '')), ''),
       NULL,
       CASE WHEN NULLIF(trim(COALESCE(e.customer_name, '')), '') IS NOT NULL
            THEN 'Legacy customer: ' || e.customer_name ELSE NULL END,
       e.created_by,
       e.created_at,
       e.updated_at
  FROM legacy.expenses e
ON CONFLICT DO NOTHING;

-- Attachments that belonged to a migrated vehicle.
INSERT INTO public.attachments
  (id, entity_type, entity_id, original_filename, storage_path, category, mime_type,
   file_size, uploaded_by, created_at)
SELECT d.id, 'vehicle', d.vehicle_id, d.original_filename, d.storage_path,
       COALESCE(d.document_category, 'other'), d.mime_type, d.file_size, d.uploaded_by, d.created_at
  FROM legacy.documents d
  JOIN public.vehicles v ON v.id = d.vehicle_id
ON CONFLICT DO NOTHING;

-- Expense receipts that were not already copied as a vehicle attachment.
INSERT INTO public.attachments
  (id, entity_type, entity_id, original_filename, storage_path, category, mime_type,
   file_size, uploaded_by, created_at)
SELECT gen_random_uuid(), 'expense', d.expense_id, d.original_filename, d.storage_path,
       COALESCE(d.document_category, 'receipt'), d.mime_type, d.file_size, d.uploaded_by, d.created_at
  FROM legacy.documents d
  JOIN public.expenses e ON e.id = d.expense_id
 WHERE d.expense_id IS NOT NULL
   AND d.vehicle_id IS NULL
ON CONFLICT DO NOTHING;
