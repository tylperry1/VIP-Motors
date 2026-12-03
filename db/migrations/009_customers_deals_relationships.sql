-- Central customer and deal records, ownership history and document/expense
-- relationships. Additive only: existing vehicle, title, total-loss, expense and
-- document data stays in place. Relationships are backfilled only when the
-- match is unambiguous; uncertain customers are flagged for manual review.

CREATE SEQUENCE IF NOT EXISTS customer_number_seq START 1001;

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
  state text CHECK (state IS NULL OR char_length(state) = 2),
  zip text,
  notes text,
  needs_review boolean NOT NULL DEFAULT false,
  review_note text,
  legacy_key text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS customers_legacy_key_unique
  ON customers (legacy_key);
CREATE INDEX IF NOT EXISTS customers_name_trgm_idx
  ON customers USING gin ((lower(first_name || ' ' || last_name)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS customers_phone_idx
  ON customers (regexp_replace(coalesce(phone, ''), '\D', '', 'g'));
CREATE INDEX IF NOT EXISTS customers_email_idx ON customers (lower(coalesce(email, '')));

DROP TRIGGER IF EXISTS customers_set_updated_at ON customers;
CREATE TRIGGER customers_set_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS customer_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  note_type text NOT NULL DEFAULT 'note' CHECK (
    note_type IN ('note', 'phone', 'email', 'text', 'meeting', 'other')
  ),
  subject text,
  body text NOT NULL,
  contacted_on date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_notes_customer_idx
  ON customer_notes (customer_id, contacted_on DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS customer_vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  relationship text NOT NULL DEFAULT 'current_owner' CHECK (
    relationship IN ('current_owner', 'previous_owner', 'co_owner')
  ),
  is_current boolean NOT NULL DEFAULT true,
  start_date date,
  end_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, vehicle_id)
);

CREATE INDEX IF NOT EXISTS customer_vehicles_customer_idx
  ON customer_vehicles (customer_id, is_current DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_vehicles_vehicle_idx
  ON customer_vehicles (vehicle_id, is_current DESC);

CREATE TABLE IF NOT EXISTS deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_number text NOT NULL,
  customer_id uuid REFERENCES customers (id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES vehicles (id) ON DELETE SET NULL,
  location_id uuid REFERENCES locations (id) ON DELETE SET NULL,
  purchase_date date,
  sale_date date,
  needs_review boolean NOT NULL DEFAULT false,
  review_note text,
  legacy_key text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS deals_legacy_key_unique
  ON deals (legacy_key);
CREATE INDEX IF NOT EXISTS deals_number_idx ON deals (lower(deal_number));
CREATE INDEX IF NOT EXISTS deals_customer_idx ON deals (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_vehicle_idx ON deals (vehicle_id);
CREATE INDEX IF NOT EXISTS deals_location_idx ON deals (location_id);

DROP TRIGGER IF EXISTS deals_set_updated_at ON deals;
CREATE TRIGGER deals_set_updated_at
  BEFORE UPDATE ON deals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS deal_vehicles (
  deal_id uuid NOT NULL REFERENCES deals (id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'sold' CHECK (role IN ('sold', 'trade_in', 'other')),
  PRIMARY KEY (deal_id, vehicle_id)
);

CREATE INDEX IF NOT EXISTS deal_vehicles_vehicle_idx ON deal_vehicles (vehicle_id);

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers (id) ON DELETE SET NULL;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals (id) ON DELETE SET NULL;
ALTER TABLE total_loss_cases ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals (id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers (id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals (id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS total_loss_case_id uuid REFERENCES total_loss_cases (id) ON DELETE SET NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers (id) ON DELETE SET NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS vehicles_customer_idx ON vehicles (customer_id);
CREATE INDEX IF NOT EXISTS vehicles_deal_idx ON vehicles (deal_id);
CREATE INDEX IF NOT EXISTS total_loss_cases_deal_idx ON total_loss_cases (deal_id);
CREATE INDEX IF NOT EXISTS expenses_customer_idx ON expenses (customer_id);
CREATE INDEX IF NOT EXISTS expenses_deal_idx ON expenses (deal_id);
CREATE INDEX IF NOT EXISTS expenses_total_loss_idx ON expenses (total_loss_case_id);
CREATE INDEX IF NOT EXISTS documents_customer_idx ON documents (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS documents_deal_idx ON documents (deal_id, created_at DESC);

-- A document may be customer-only, deal-only, or linked to any combination of
-- the existing owners. General dealership documents remain allowed.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_owner_check;
ALTER TABLE documents ADD CONSTRAINT documents_owner_check CHECK (
  customer_id IS NOT NULL
  OR vehicle_id IS NOT NULL
  OR deal_id IS NOT NULL
  OR expense_id IS NOT NULL
  OR title_submission_id IS NOT NULL
  OR total_loss_id IS NOT NULL
);

-- ------------------------------------------------------------ customer backfill
-- Phone/email are treated as strong identifiers. Records without either are
-- grouped by normalized name + state and flagged for manual review.
CREATE TEMP TABLE _vehicle_customer_source ON COMMIT DROP AS
SELECT
  v.id AS vehicle_id,
  trim(v.customer_name) AS name,
  lower(trim(coalesce(v.customer_email, ''))) AS email,
  regexp_replace(coalesce(v.customer_phone, ''), '\D', '', 'g') AS phone,
  nullif(upper(trim(v.state)), '') AS state,
  CASE
    WHEN lower(trim(coalesce(v.customer_email, ''))) <> '' THEN
      'email:' || lower(trim(v.customer_email))
    WHEN length(regexp_replace(coalesce(v.customer_phone, ''), '\D', '', 'g')) >= 7 THEN
      'phone:' || right(regexp_replace(coalesce(v.customer_phone, ''), '\D', '', 'g'), 10)
    ELSE
      'name:' || lower(regexp_replace(trim(v.customer_name), '\s+', ' ', 'g')) || '|' || coalesce(nullif(upper(trim(v.state)), ''), '')
  END AS legacy_key
FROM vehicles v
WHERE trim(coalesce(v.customer_name, '')) <> '';

CREATE INDEX ON _vehicle_customer_source (legacy_key);

INSERT INTO customers
  (legacy_key, first_name, last_name, phone, email, state, needs_review, review_note)
SELECT DISTINCT ON (s.legacy_key)
  s.legacy_key,
  split_part(s.name, ' ', 1),
  coalesce(nullif(trim(substr(s.name, length(split_part(s.name, ' ', 1)) + 1)), ''), ''),
  nullif(s.phone, ''),
  nullif(s.email, ''),
  s.state,
  s.legacy_key LIKE 'name:%',
  CASE
    WHEN s.legacy_key LIKE 'name:%'
      THEN 'Imported without an email or phone; verify the customer identity.'
    ELSE NULL
  END
FROM _vehicle_customer_source s
ORDER BY s.legacy_key, s.name
ON CONFLICT (legacy_key) DO NOTHING;

CREATE TEMP TABLE _customer_backfill ON COMMIT DROP AS
SELECT legacy_key, id AS customer_id
FROM customers
WHERE legacy_key IS NOT NULL;

CREATE INDEX ON _customer_backfill (legacy_key);

UPDATE vehicles v
   SET customer_id = m.customer_id
  FROM _vehicle_customer_source s
  JOIN _customer_backfill m ON m.legacy_key = s.legacy_key
 WHERE v.id = s.vehicle_id
   AND v.customer_id IS NULL;

INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current)
SELECT customer_id, id, 'current_owner', true
  FROM vehicles
 WHERE customer_id IS NOT NULL
ON CONFLICT (customer_id, vehicle_id) DO NOTHING;

-- Same-name records are not merged automatically. Flag them so staff can review
-- the possible duplicate on the customer profile.
WITH duplicate_names AS (
  SELECT lower(trim(first_name || ' ' || last_name)) AS name_key
    FROM customers
   GROUP BY 1
  HAVING count(*) > 1
)
UPDATE customers c
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(c.review_note, '') ILIKE '%Another customer record has the same name%'
           THEN c.review_note
         ELSE concat_ws(
           ' ',
           nullif(c.review_note, ''),
           'Another customer record has the same name; review for a possible duplicate.'
         )
       END
  FROM duplicate_names d
 WHERE lower(trim(c.first_name || ' ' || c.last_name)) = d.name_key;

-- An email is a strong identifier, but a shared household or dealership email
-- can hide two different people. Flag those groups instead of silently merging.
WITH email_collisions AS (
  SELECT legacy_key
    FROM _vehicle_customer_source
   WHERE legacy_key LIKE 'email:%'
   GROUP BY legacy_key
  HAVING count(DISTINCT lower(name)) > 1
)
UPDATE customers c
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(c.review_note, '') ILIKE '%Different names share this email%'
           THEN c.review_note
         ELSE concat_ws(
           ' ',
           nullif(c.review_note, ''),
           'Different names share this email; verify the customer identity.'
         )
       END
  FROM email_collisions e
 WHERE c.legacy_key = e.legacy_key;

-- The same phone can be a household or a shared dealership number. Keep the
-- grouping but make the identity uncertainty visible for review.
WITH phone_collisions AS (
  SELECT legacy_key
    FROM _vehicle_customer_source
   WHERE legacy_key LIKE 'phone:%'
   GROUP BY legacy_key
  HAVING count(DISTINCT lower(name)) > 1
)
UPDATE customers c
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(c.review_note, '') ILIKE '%Different names share this phone%'
           THEN c.review_note
         ELSE concat_ws(
           ' ',
           nullif(c.review_note, ''),
           'Different names share this phone; verify the customer identity.'
         )
       END
  FROM phone_collisions p
 WHERE c.legacy_key = p.legacy_key;

-- ------------------------------------------------------------ deal backfill
CREATE TEMP TABLE _vehicle_deal_source ON COMMIT DROP AS
SELECT
  v.id AS vehicle_id,
  v.location_id,
  v.customer_id,
  trim(v.deal_number) AS deal_number,
  lower(trim(v.deal_number)) || '|' || coalesce(v.location_id::text, '') || '|' || coalesce(v.customer_id::text, '') AS legacy_key,
  v.purchase_date,
  v.sale_date
FROM vehicles v
WHERE trim(coalesce(v.deal_number, '')) <> '';

CREATE INDEX ON _vehicle_deal_source (legacy_key);

INSERT INTO deals
  (legacy_key, deal_number, customer_id, vehicle_id, location_id, purchase_date, sale_date)
SELECT
  s.legacy_key,
  min(s.deal_number),
  min(s.customer_id::text)::uuid,
  min(s.vehicle_id::text)::uuid,
  min(s.location_id::text)::uuid,
  min(s.purchase_date),
  max(s.sale_date)
FROM _vehicle_deal_source s
GROUP BY s.legacy_key
ON CONFLICT (legacy_key) DO NOTHING;

UPDATE vehicles v
   SET deal_id = d.id
  FROM _vehicle_deal_source s
  JOIN deals d ON d.legacy_key = s.legacy_key
 WHERE v.id = s.vehicle_id
   AND v.deal_id IS NULL;

INSERT INTO deal_vehicles (deal_id, vehicle_id, role)
SELECT deal_id, id, 'sold'
  FROM vehicles
 WHERE deal_id IS NOT NULL
ON CONFLICT (deal_id, vehicle_id) DO NOTHING;

WITH duplicate_numbers AS (
  SELECT lower(deal_number) AS deal_key, location_id
    FROM deals
   GROUP BY 1, 2
  HAVING count(*) > 1
)
UPDATE deals d
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(d.review_note, '') ILIKE '%This deal number appears more than once at the same location%'
           THEN d.review_note
         ELSE concat_ws(
           ' ',
           nullif(d.review_note, ''),
           'This deal number appears more than once at the same location; review the customer/vehicle links.'
         )
       END
  FROM duplicate_numbers dup
 WHERE lower(d.deal_number) = dup.deal_key
   AND d.location_id IS NOT DISTINCT FROM dup.location_id;

UPDATE total_loss_cases c
   SET deal_id = v.deal_id
  FROM vehicles v
 WHERE c.vehicle_id = v.id
   AND c.deal_id IS NULL
   AND v.deal_id IS NOT NULL;

-- ------------------------------------------------------------ expense links
WITH vehicle_links AS (
  SELECT
    ev.expense_id,
    count(*)::int AS vehicle_count,
    count(v.customer_id)::int AS customer_known,
    count(DISTINCT v.customer_id) FILTER (WHERE v.customer_id IS NOT NULL)::int AS customer_count,
    min(v.customer_id::text)::uuid AS customer_id,
    count(v.deal_id)::int AS deal_known,
    count(DISTINCT v.deal_id) FILTER (WHERE v.deal_id IS NOT NULL)::int AS deal_count,
    min(v.deal_id::text)::uuid AS deal_id
  FROM expense_vehicles ev
  JOIN vehicles v ON v.id = ev.vehicle_id
  GROUP BY ev.expense_id
)
UPDATE expenses e
   SET customer_id = CASE
         WHEN e.customer_id IS NULL
              AND links.customer_count = 1
              AND links.customer_known = links.vehicle_count
           THEN links.customer_id
         ELSE e.customer_id
       END,
       deal_id = CASE
         WHEN e.deal_id IS NULL
              AND links.deal_count = 1
              AND links.deal_known = links.vehicle_count
           THEN links.deal_id
         ELSE e.deal_id
       END
  FROM vehicle_links links
 WHERE e.id = links.expense_id
   AND (
     (e.customer_id IS NULL AND links.customer_count = 1 AND links.customer_known = links.vehicle_count)
     OR (e.deal_id IS NULL AND links.deal_count = 1 AND links.deal_known = links.vehicle_count)
   );

-- A name alone is not enough to identify a customer: states, households and
-- common names can collide. Text-only names stay unlinked and are flagged below.

WITH case_links AS (
  SELECT vehicle_id, min(id::text)::uuid AS case_id, count(*)::int AS matches
  FROM total_loss_cases
  GROUP BY vehicle_id
)
UPDATE expenses e
   SET total_loss_case_id = links.case_id
  FROM expense_vehicles ev
  JOIN case_links links ON links.vehicle_id = ev.vehicle_id
 WHERE e.id = ev.expense_id
   AND e.total_loss_case_id IS NULL
   AND links.matches = 1;

-- Do not guess a customer for text-only names. Flag them instead.
UPDATE expenses
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(review_note, '') ILIKE '%Customer name is not linked to a customer record%'
           THEN review_note
         ELSE concat_ws(
           ' ',
           nullif(review_note, ''),
           'Customer name is not linked to a customer record; review the customer link.'
         )
       END
 WHERE customer_id IS NULL
   AND trim(coalesce(customer_name, '')) <> '';

-- ------------------------------------------------------------ document links
UPDATE documents d
   SET customer_id = COALESCE(d.customer_id, v.customer_id),
       deal_id = COALESCE(d.deal_id, v.deal_id)
  FROM vehicles v
 WHERE d.vehicle_id = v.id
   AND (d.customer_id IS NULL OR d.deal_id IS NULL);

UPDATE documents d
   SET customer_id = COALESCE(d.customer_id, e.customer_id),
       deal_id = COALESCE(d.deal_id, e.deal_id)
  FROM expenses e
 WHERE d.expense_id = e.id
   AND (d.customer_id IS NULL OR d.deal_id IS NULL);

UPDATE documents d
   SET customer_id = COALESCE(d.customer_id, v.customer_id),
       deal_id = COALESCE(d.deal_id, v.deal_id)
  FROM total_loss_cases c
  JOIN vehicles v ON v.id = c.vehicle_id
 WHERE d.total_loss_id = c.id
   AND (d.customer_id IS NULL OR d.deal_id IS NULL);

UPDATE documents d
   SET customer_id = COALESCE(d.customer_id, v.customer_id),
       deal_id = COALESCE(d.deal_id, v.deal_id)
  FROM title_submissions s
  JOIN vehicles v ON v.id = s.vehicle_id
 WHERE d.title_submission_id = s.id
   AND (d.customer_id IS NULL OR d.deal_id IS NULL);
