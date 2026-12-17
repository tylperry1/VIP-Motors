-- VIP Motors — state-aware customer title deadlines and priority management.
--
-- Additive migration:
--   * State temporary tag rules with immutable version history.
--   * Administrator-configurable deadline settings.
--   * Extends the existing customer_transfers record (no duplicate transfer table)
--     with purchase, temporary tag, deadline and payment fields.
--   * Temporary tag records, deadline calculations, overrides, payment records,
--     title completion records and deadline activity history.
--   * Existing completed transfers receive a completion record so historical
--     completed records remain blue/complete.
--
-- Historical customer title deadlines are stored on each transfer/calculation.
-- Editing a state rule later does NOT change those stored dates.

-- ---------------------------------------------------------------- settings
CREATE TABLE IF NOT EXISTS public.title_deadline_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  payment_window_days integer NOT NULL DEFAULT 14 CHECK (payment_window_days BETWEEN 1 AND 365),
  safety_buffer_days integer NOT NULL DEFAULT 7 CHECK (safety_buffer_days BETWEEN 0 AND 180),
  due_soon_days integer NOT NULL DEFAULT 7 CHECK (due_soon_days BETWEEN 0 AND 180),
  urgent_days integer NOT NULL DEFAULT 3 CHECK (urgent_days BETWEEN 0 AND 90),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.title_deadline_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- tag rules
CREATE TABLE IF NOT EXISTS public.temp_tag_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_code text NOT NULL,
  state_name text NOT NULL,
  tag_type text NOT NULL,
  tag_type_label text NOT NULL,
  default_validity_days integer NOT NULL CHECK (default_validity_days > 0),
  counting_method text NOT NULL DEFAULT 'calendar_days'
    CHECK (counting_method IN ('calendar_days', 'hours')),
  start_event text NOT NULL
    CHECK (start_event IN ('sale_date', 'lease_date', 'sale_or_lease_date', 'issuance_date', 'delivery_date', 'purchase_date')),
  effective_date date NOT NULL,
  last_verified_date date NOT NULL,
  source_url text NOT NULL,
  admin_notes text,
  active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS temp_tag_rules_state_tag_unique
  ON public.temp_tag_rules (upper(state_code), lower(tag_type));
CREATE UNIQUE INDEX IF NOT EXISTS temp_tag_rules_one_default_per_state
  ON public.temp_tag_rules (upper(state_code)) WHERE is_default;
CREATE INDEX IF NOT EXISTS temp_tag_rules_state_idx ON public.temp_tag_rules (upper(state_code));

DROP TRIGGER IF EXISTS temp_tag_rules_set_updated_at ON public.temp_tag_rules;
CREATE TRIGGER temp_tag_rules_set_updated_at
  BEFORE UPDATE ON public.temp_tag_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS public.temp_tag_rule_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES public.temp_tag_rules (id) ON DELETE CASCADE,
  version integer NOT NULL,
  state_code text NOT NULL,
  state_name text NOT NULL,
  tag_type text NOT NULL,
  tag_type_label text NOT NULL,
  default_validity_days integer NOT NULL,
  counting_method text NOT NULL,
  start_event text NOT NULL,
  effective_date date NOT NULL,
  last_verified_date date NOT NULL,
  source_url text NOT NULL,
  admin_notes text,
  active boolean NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  change_reason text,
  changed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, version)
);

-- Initial configurations. These are starting values and do not apply to every
-- permit type in a state. Indiana's 30-day and 96-hour BMV permits are kept as
-- separate tag types so the dealer interim plate rule is never confused with them.
INSERT INTO public.temp_tag_rules
  (state_code, state_name, tag_type, tag_type_label, default_validity_days, counting_method,
   start_event, effective_date, last_verified_date, source_url, admin_notes, active, is_default)
VALUES
  (
    'IN', 'Indiana', 'dealer_interim_plate', 'Dealer-issued interim plate', 45, 'calendar_days',
    'sale_or_lease_date', '2026-01-01', '2026-12-17',
    'https://www.in.gov/sos/dealer/plates-on-demand',
    'Default dealer-issued interim plate: 45 calendar days after the date of sale or lease. This is separate from BMV temporary permits. Do not apply the 30-day BMV temporary registration permit rule to ordinary dealer-issued interim plates. Dealer tag inventory expiration is not the customer''s plate expiration.',
    true, true
  ),
  (
    'IN', 'Indiana', 'bmv_temporary_registration_permit', 'BMV 30-day temporary registration permit', 30, 'calendar_days',
    'issuance_date', '2026-01-01', '2026-12-17',
    'https://www.in.gov/bmv/registration-plates/vehicle-registrations/temporary-permits/',
    'Separate BMV-issued 30-day temporary registration permit for eligible situations. This is NOT the dealer-issued interim plate.',
    true, false
  ),
  (
    'IN', 'Indiana', 'temporary_delivery_permit', 'BMV 96-hour temporary delivery permit', 96, 'hours',
    'issuance_date', '2026-01-01', '2026-12-17',
    'https://www.in.gov/bmv/registration-plates/vehicle-registrations/temporary-permits/',
    'Separate BMV-issued 96-hour temporary delivery permit valid from the time of issuance. For date-only planning, 96 hours is treated as 4 calendar days. This is NOT the dealer-issued interim plate.',
    true, false
  ),
  (
    'OH', 'Ohio', 'purchaser_temporary_registration', 'Purchaser temporary motor vehicle registration', 45, 'calendar_days',
    'issuance_date', '2026-01-01', '2026-12-17',
    'https://codes.ohio.gov/ohio-revised-code/section-4503.182',
    'Purchaser temporary motor vehicle registration: valid 45 days from the date of issuance and is not transferable or renewable. Dealer tag inventory expiration is not the customer''s temporary registration expiration.',
    true, true
  ),
  (
    'OH', 'Ohio', 'dealer_issued_temporary_registration', 'Dealer-issued temporary motor vehicle registration', 45, 'calendar_days',
    'issuance_date', '2026-01-01', '2026-12-17',
    'https://www.bmv.ohio.gov/vr-firstissuance.aspx',
    'Dealer-issued electronic temporary motor vehicle registration for a purchaser. Use the issuance date printed on the temporary registration.',
    true, false
  ),
  (
    'KY', 'Kentucky', 'dealer_temporary_registration_plate', 'Dealer-issued temporary registration plate', 60, 'calendar_days',
    'delivery_date', '2026-01-01', '2026-12-17',
    'https://apps.legislature.ky.gov/LAW/STATUTES/statute.aspx?id=56224',
    'Dealer-issued temporary registration plate: no more than 60 calendar days following delivery. Use the vehicle delivery date as the calculation starting point. Do not assume that a temporary tag can be renewed.',
    true, true
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.temp_tag_rule_versions
  (rule_id, version, state_code, state_name, tag_type, tag_type_label, default_validity_days,
   counting_method, start_event, effective_date, last_verified_date, source_url, admin_notes,
   active, is_default, change_reason, changed_by, changed_at)
SELECT r.id, r.version, r.state_code, r.state_name, r.tag_type, r.tag_type_label,
       r.default_validity_days, r.counting_method, r.start_event, r.effective_date,
       r.last_verified_date, r.source_url, r.admin_notes, r.active, r.is_default,
       'Initial configuration', r.created_by, r.created_at
FROM public.temp_tag_rules r
WHERE NOT EXISTS (
  SELECT 1 FROM public.temp_tag_rule_versions v WHERE v.rule_id = r.id
);

-- ---------------------------------------------------------------- extend customer_transfers
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS purchase_state text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS purchase_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_rule_id uuid REFERENCES public.temp_tag_rules (id) ON DELETE SET NULL;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_rule_snapshot jsonb;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_type text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_type_label text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_start_event text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_start_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS temp_tag_issue_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS temp_tag_number text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_type text
  CHECK (tag_expiration_type IS NULL OR tag_expiration_type IN ('actual', 'estimated'));
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_estimated_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_overridden boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_verified_at timestamptz;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_expiration_verified_by uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS tag_confirmed boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS assigned_employee_id uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS payment_window_days integer NOT NULL DEFAULT 14;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS safety_buffer_days integer NOT NULL DEFAULT 7;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS settings_snapshot jsonb;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS preferred_completion_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS latest_safe_completion_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS target_completion_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS target_completion_override_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS target_completion_overridden boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS safety_buffer_override_days integer;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS payment_window_conflict boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS missing_tag_expiration boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS original_purchase_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS original_tag_expiration_date date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'not_due'
  CHECK (payment_status IN ('not_due', 'payment_due', 'partially_paid', 'paid', 'payment_arrangement', 'waived_other'));
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS amount_due numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS amount_received numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS date_received date;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS payment_notes text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS customer_documents_missing text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS dealership_location_name_snapshot text;
ALTER TABLE public.customer_transfers ADD COLUMN IF NOT EXISTS deadline_initialized boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS customer_transfers_target_completion_idx
  ON public.customer_transfers (target_completion_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_transfers_purchase_state_idx
  ON public.customer_transfers (purchase_state);
CREATE INDEX IF NOT EXISTS customer_transfers_assigned_employee_idx
  ON public.customer_transfers (assigned_employee_id);

-- ---------------------------------------------------------------- temporary tag records
CREATE TABLE IF NOT EXISTS public.temporary_tag_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL,
  purchase_state text,
  tag_rule_id uuid REFERENCES public.temp_tag_rules (id) ON DELETE SET NULL,
  tag_rule_version integer,
  tag_rule_snapshot jsonb,
  tag_type text,
  tag_type_label text,
  tag_start_event text,
  tag_start_date date,
  temp_tag_issue_date date,
  temp_tag_number text,
  actual_expiration_date date,
  estimated_expiration_date date,
  effective_expiration_date date,
  expiration_type text CHECK (expiration_type IS NULL OR expiration_type IN ('actual', 'estimated')),
  confirmed boolean NOT NULL DEFAULT false,
  attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  is_current boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS temporary_tag_records_current_unique
  ON public.temporary_tag_records (transfer_id) WHERE is_current;
CREATE INDEX IF NOT EXISTS temporary_tag_records_transfer_idx
  ON public.temporary_tag_records (transfer_id, created_at DESC);

-- ---------------------------------------------------------------- deadline calculations
CREATE TABLE IF NOT EXISTS public.title_deadline_calculations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  purchase_date date,
  delivery_date date,
  tag_expiration_date date,
  tag_expiration_type text,
  state_code text,
  tag_type text,
  tag_rule_snapshot jsonb,
  payment_window_days integer NOT NULL,
  safety_buffer_days integer NOT NULL,
  due_soon_days integer,
  urgent_days integer,
  preferred_completion_date date,
  latest_safe_completion_date date,
  target_completion_date date,
  payment_window_conflict boolean NOT NULL DEFAULT false,
  missing_tag_expiration boolean NOT NULL DEFAULT false,
  is_current boolean NOT NULL DEFAULT true,
  trigger text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS title_deadline_calculations_current_unique
  ON public.title_deadline_calculations (transfer_id) WHERE is_current;
CREATE INDEX IF NOT EXISTS title_deadline_calculations_transfer_idx
  ON public.title_deadline_calculations (transfer_id, created_at DESC);

-- ---------------------------------------------------------------- deadline overrides
CREATE TABLE IF NOT EXISTS public.title_deadline_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('purchase_date', 'tag_expiration_date', 'target_completion_date', 'safety_buffer_days')),
  original_calculated_value text,
  previous_value text,
  new_value text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_deadline_overrides_transfer_idx
  ON public.title_deadline_overrides (transfer_id, created_at DESC);

-- ---------------------------------------------------------------- payment records
CREATE TABLE IF NOT EXISTS public.title_deadline_payment_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  payment_status text NOT NULL
    CHECK (payment_status IN ('not_due', 'payment_due', 'partially_paid', 'paid', 'payment_arrangement', 'waived_other')),
  amount_due numeric(12,2) NOT NULL DEFAULT 0,
  amount_received numeric(12,2) NOT NULL DEFAULT 0,
  date_received date,
  payment_method text,
  payment_notes text,
  recorded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_deadline_payment_records_transfer_idx
  ON public.title_deadline_payment_records (transfer_id, created_at DESC);

-- ---------------------------------------------------------------- completion records
CREATE TABLE IF NOT EXISTS public.title_completion_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL UNIQUE REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  actual_completion_date date NOT NULL,
  completed_by_employee_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  completion_notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS title_completion_records_set_updated_at ON public.title_completion_records;
CREATE TRIGGER title_completion_records_set_updated_at
  BEFORE UPDATE ON public.title_completion_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Existing completed transfers keep their completed status and receive a
-- completion record without changing their historical dates.
INSERT INTO public.title_completion_records
  (transfer_id, actual_completion_date, completed_by_employee_id, completion_notes, created_by)
SELECT ct.id,
       COALESCE(ct.date_completed, (ct.updated_at AT TIME ZONE 'America/New_York')::date, ct.created_at::date),
       ct.created_by,
       NULL,
       ct.created_by
FROM public.customer_transfers ct
WHERE ct.status = 'completed' AND ct.deleted_at IS NULL
ON CONFLICT (transfer_id) DO NOTHING;

-- ---------------------------------------------------------------- activity history
CREATE TABLE IF NOT EXISTS public.title_deadline_activity_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.customer_transfers (id) ON DELETE CASCADE,
  activity_type text NOT NULL,
  description text NOT NULL,
  metadata jsonb,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS title_deadline_activity_history_transfer_idx
  ON public.title_deadline_activity_history (transfer_id, created_at DESC);
