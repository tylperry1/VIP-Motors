-- VIP Motors — BMV Document Center.
-- Additive only. Reuses existing users, vehicles, customers, deals, locations,
-- bmv_locations, attachments (private Blob metadata) and audit_log.
-- Uploaded BMV files are stored in private Blob storage and represented by
-- attachments rows with entity_type 'bmv_requirement' or 'bmv_library_form'.

-- ---------------------------------------------------------------- states
CREATE TABLE IF NOT EXISTS public.bmv_states (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS bmv_states_set_updated_at ON public.bmv_states;
CREATE TRIGGER bmv_states_set_updated_at
  BEFORE UPDATE ON public.bmv_states
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.bmv_states (code, name, display_order)
VALUES
  ('IN', 'Indiana', 1),
  ('OH', 'Ohio', 2),
  ('KY', 'Kentucky', 3)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------- workflow templates
CREATE TABLE IF NOT EXISTS public.bmv_workflow_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_code text NOT NULL REFERENCES public.bmv_states (code) ON DELETE RESTRICT,
  name text NOT NULL,
  transaction_type text NOT NULL,
  description text,
  instructions text,
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS bmv_workflow_templates_state_name_unique
  ON public.bmv_workflow_templates (state_code, lower(name))
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS bmv_workflow_templates_state_idx
  ON public.bmv_workflow_templates (state_code, active);
CREATE INDEX IF NOT EXISTS bmv_workflow_templates_type_idx
  ON public.bmv_workflow_templates (lower(transaction_type));

DROP TRIGGER IF EXISTS bmv_workflow_templates_set_updated_at ON public.bmv_workflow_templates;
CREATE TRIGGER bmv_workflow_templates_set_updated_at
  BEFORE UPDATE ON public.bmv_workflow_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- template requirements
CREATE TABLE IF NOT EXISTS public.bmv_template_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.bmv_workflow_templates (id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  required boolean NOT NULL DEFAULT true,
  instructions text,
  display_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_template_requirements_template_idx
  ON public.bmv_template_requirements (template_id, display_order)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS bmv_template_requirements_set_updated_at ON public.bmv_template_requirements;
CREATE TRIGGER bmv_template_requirements_set_updated_at
  BEFORE UPDATE ON public.bmv_template_requirements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- active workflows
CREATE SEQUENCE IF NOT EXISTS public.bmv_workflow_number_seq;

CREATE TABLE IF NOT EXISTS public.bmv_workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_number text NOT NULL UNIQUE DEFAULT (
    'BMV-' || lpad(nextval('public.bmv_workflow_number_seq')::text, 6, '0')
  ),
  template_id uuid REFERENCES public.bmv_workflow_templates (id) ON DELETE SET NULL,
  template_name text NOT NULL,
  state_code text NOT NULL REFERENCES public.bmv_states (code) ON DELETE RESTRICT,
  transaction_type text NOT NULL,
  template_description text,
  template_instructions text,
  vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL,
  vin text,
  vehicle_year integer,
  vehicle_make text,
  vehicle_model text,
  customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL,
  customer_name text,
  customer_phone text,
  deal_id uuid REFERENCES public.deals (id) ON DELETE SET NULL,
  deal_number text,
  dealership_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
  dealership_location text,
  assigned_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  start_date date NOT NULL DEFAULT CURRENT_DATE,
  status text NOT NULL DEFAULT 'in_progress' CHECK (
    status IN (
      'not_started', 'in_progress', 'missing_documents', 'ready_for_submission',
      'submitted', 'completed', 'on_hold'
    )
  ),
  bmv_location_id uuid REFERENCES public.bmv_locations (id) ON DELETE SET NULL,
  submission_date date,
  receipt_number text,
  tracking_number text,
  return_date date,
  final_notes text,
  submitted_at timestamptz,
  completed_at timestamptz,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_workflows_state_idx ON public.bmv_workflows (state_code, status);
CREATE INDEX IF NOT EXISTS bmv_workflows_status_idx ON public.bmv_workflows (status);
CREATE INDEX IF NOT EXISTS bmv_workflows_vehicle_idx ON public.bmv_workflows (vehicle_id);
CREATE INDEX IF NOT EXISTS bmv_workflows_vin_idx ON public.bmv_workflows (upper(vin));
CREATE INDEX IF NOT EXISTS bmv_workflows_customer_idx ON public.bmv_workflows (customer_id);
CREATE INDEX IF NOT EXISTS bmv_workflows_deal_idx ON public.bmv_workflows (lower(deal_number));
CREATE INDEX IF NOT EXISTS bmv_workflows_dealership_location_idx ON public.bmv_workflows (dealership_location_id);
CREATE INDEX IF NOT EXISTS bmv_workflows_bmv_location_idx ON public.bmv_workflows (bmv_location_id);
CREATE INDEX IF NOT EXISTS bmv_workflows_assigned_idx ON public.bmv_workflows (assigned_user_id);
CREATE INDEX IF NOT EXISTS bmv_workflows_start_date_idx ON public.bmv_workflows (start_date DESC);
CREATE INDEX IF NOT EXISTS bmv_workflows_archived_idx ON public.bmv_workflows (archived_at);

DROP TRIGGER IF EXISTS bmv_workflows_set_updated_at ON public.bmv_workflows;
CREATE TRIGGER bmv_workflows_set_updated_at
  BEFORE UPDATE ON public.bmv_workflows
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- workflow requirement snapshots
CREATE TABLE IF NOT EXISTS public.bmv_workflow_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES public.bmv_workflows (id) ON DELETE CASCADE,
  template_requirement_id uuid REFERENCES public.bmv_template_requirements (id) ON DELETE SET NULL,
  name text NOT NULL,
  description text,
  required boolean NOT NULL DEFAULT true,
  instructions text,
  display_order integer NOT NULL DEFAULT 0,
  not_applicable boolean NOT NULL DEFAULT false,
  not_applicable_reason text,
  not_applicable_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  not_applicable_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_workflow_requirements_workflow_idx
  ON public.bmv_workflow_requirements (workflow_id, display_order);

DROP TRIGGER IF EXISTS bmv_workflow_requirements_set_updated_at ON public.bmv_workflow_requirements;
CREATE TRIGGER bmv_workflow_requirements_set_updated_at
  BEFORE UPDATE ON public.bmv_workflow_requirements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- notes (append-only)
CREATE TABLE IF NOT EXISTS public.bmv_workflow_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES public.bmv_workflows (id) ON DELETE CASCADE,
  note text NOT NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_workflow_notes_workflow_idx
  ON public.bmv_workflow_notes (workflow_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.bmv_requirement_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_requirement_id uuid NOT NULL REFERENCES public.bmv_workflow_requirements (id) ON DELETE CASCADE,
  note text NOT NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_requirement_notes_requirement_idx
  ON public.bmv_requirement_notes (workflow_requirement_id, created_at ASC);

-- ---------------------------------------------------------------- workflow activity history
CREATE TABLE IF NOT EXISTS public.bmv_workflow_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES public.bmv_workflows (id) ON DELETE CASCADE,
  activity_type text NOT NULL,
  description text NOT NULL,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_workflow_activities_workflow_idx
  ON public.bmv_workflow_activities (workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bmv_workflow_activities_created_idx
  ON public.bmv_workflow_activities (created_at DESC);

-- ---------------------------------------------------------------- reusable blank forms library
CREATE TABLE IF NOT EXISTS public.bmv_library_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  state_code text NOT NULL REFERENCES public.bmv_states (code) ON DELETE RESTRICT,
  document_type text NOT NULL,
  workflow_type text,
  description text,
  notes text,
  current_attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmv_library_forms_state_idx ON public.bmv_library_forms (state_code, active);
CREATE INDEX IF NOT EXISTS bmv_library_forms_document_type_idx ON public.bmv_library_forms (lower(document_type));
CREATE INDEX IF NOT EXISTS bmv_library_forms_workflow_type_idx ON public.bmv_library_forms (lower(workflow_type));
CREATE INDEX IF NOT EXISTS bmv_library_forms_archived_idx ON public.bmv_library_forms (archived_at);

DROP TRIGGER IF EXISTS bmv_library_forms_set_updated_at ON public.bmv_library_forms;
CREATE TRIGGER bmv_library_forms_set_updated_at
  BEFORE UPDATE ON public.bmv_library_forms
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.bmv_library_form_templates (
  form_id uuid NOT NULL REFERENCES public.bmv_library_forms (id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.bmv_workflow_templates (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (form_id, template_id)
);

CREATE INDEX IF NOT EXISTS bmv_library_form_templates_template_idx
  ON public.bmv_library_form_templates (template_id);

-- ---------------------------------------------------------------- attachments entity types
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'vehicle', 'title_record', 'title_transaction', 'customer_transfer',
      'expense', 'customer', 'bmv_requirement', 'bmv_library_form'
    )
  );
