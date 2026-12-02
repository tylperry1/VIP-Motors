-- VIP Motors Title Tracker — initial schema
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vin text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1885 AND 2100),
  make text NOT NULL,
  model text NOT NULL,
  customer_name text NOT NULL,
  customer_phone text,
  customer_email text,
  state text NOT NULL CHECK (char_length(state) = 2),
  date_added date NOT NULL DEFAULT CURRENT_DATE,
  purchase_date date,
  sale_date date,
  title_number text,
  title_source text CHECK (title_source IN ('auction', 'trade_in', 'customer', 'other')),
  status text NOT NULL DEFAULT 'awaiting_title' CHECK (
    status IN (
      'awaiting_title',
      'title_received',
      'needs_processing',
      'submitted_bmv',
      'issue_rejection',
      'title_issued',
      'completed'
    )
  ),
  date_title_received date,
  date_submitted date,
  date_issued date,
  notes text,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS vehicles_vin_unique ON vehicles (upper(vin));
CREATE INDEX IF NOT EXISTS vehicles_status_idx ON vehicles (status);
CREATE INDEX IF NOT EXISTS vehicles_state_idx ON vehicles (state);
CREATE INDEX IF NOT EXISTS vehicles_date_added_idx ON vehicles (date_added DESC);
CREATE INDEX IF NOT EXISTS vehicles_customer_name_idx ON vehicles (lower(customer_name));
CREATE INDEX IF NOT EXISTS vehicles_title_number_idx ON vehicles (title_number);

-- Trigram indexes keep free-text search fast as the table grows.
CREATE INDEX IF NOT EXISTS vehicles_vin_trgm_idx ON vehicles USING gin (vin gin_trgm_ops);
CREATE INDEX IF NOT EXISTS vehicles_make_trgm_idx ON vehicles USING gin (make gin_trgm_ops);
CREATE INDEX IF NOT EXISTS vehicles_model_trgm_idx ON vehicles USING gin (model gin_trgm_ops);
CREATE INDEX IF NOT EXISTS vehicles_customer_trgm_idx ON vehicles USING gin (customer_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS vehicles_title_number_trgm_idx ON vehicles USING gin (title_number gin_trgm_ops);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  original_filename text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  document_category text NOT NULL CHECK (
    document_category IN (
      'original_title',
      'reassigned_title',
      'bill_of_sale',
      'purchase_documents',
      'st_108',
      'st_921',
      'power_of_attorney',
      'odometer_disclosure',
      'vin_inspection',
      'customer_id',
      'other'
    )
  ),
  mime_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size >= 0),
  uploaded_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS documents_vehicle_id_idx ON documents (vehicle_id, created_at DESC);

CREATE TABLE IF NOT EXISTS status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  changed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS status_history_vehicle_idx ON status_history (vehicle_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_set_updated_at ON users;
CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS vehicles_set_updated_at ON vehicles;
CREATE TRIGGER vehicles_set_updated_at
  BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
