-- VIP Motors — Smart State Forms Generator.
-- Additive only. Templates and versions are private; completed forms reuse the
-- existing attachments table and private storage. Previous template versions
-- and previously generated forms are preserved.
CREATE TABLE IF NOT EXISTS public.smart_form_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_code text NOT NULL,
  name text NOT NULL,
  form_number text NOT NULL,
  category text NOT NULL CHECK (category IN (
    'physical_inspections',
    'title_applications',
    'dealer_reassignments',
    'power_of_attorney',
    'odometer_disclosures',
    'tax_forms',
    'registration',
    'ownership_transfers',
    'other'
  )),
  description text,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS smart_form_templates_state_number_unique
  ON public.smart_form_templates (state_code, lower(form_number));
CREATE INDEX IF NOT EXISTS smart_form_templates_state_idx
  ON public.smart_form_templates (state_code, category, active);

DROP TRIGGER IF EXISTS smart_form_templates_set_updated_at ON public.smart_form_templates;
CREATE TRIGGER smart_form_templates_set_updated_at
  BEFORE UPDATE ON public.smart_form_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.smart_form_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.smart_form_templates (id) ON DELETE CASCADE,
  revision text,
  effective_date date,
  original_filename text NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/pdf',
  file_size bigint NOT NULL,
  content_sha256 text NOT NULL,
  pdf_field_names jsonb NOT NULL DEFAULT '[]'::jsonb,
  field_mapping jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_current boolean NOT NULL DEFAULT false,
  notes text,
  uploaded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS smart_form_template_versions_current_unique
  ON public.smart_form_template_versions (template_id)
  WHERE is_current = true;
CREATE INDEX IF NOT EXISTS smart_form_template_versions_template_idx
  ON public.smart_form_template_versions (template_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.smart_form_generations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid REFERENCES public.smart_form_templates (id) ON DELETE SET NULL,
  template_version_id uuid REFERENCES public.smart_form_template_versions (id) ON DELETE SET NULL,
  attachment_id uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES public.vehicles (id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL,
  deal_id uuid REFERENCES public.deals (id) ON DELETE SET NULL,
  title_transaction_id uuid REFERENCES public.title_transactions (id) ON DELETE SET NULL,
  bmv_workflow_id uuid REFERENCES public.bmv_workflows (id) ON DELETE SET NULL,
  state_code text NOT NULL,
  form_number text NOT NULL,
  form_name text NOT NULL,
  category text NOT NULL,
  file_name text NOT NULL,
  template_revision text,
  field_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  missing_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  confirmations jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  generated_by_name text,
  generated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS smart_form_generations_vehicle_idx
  ON public.smart_form_generations (vehicle_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS smart_form_generations_workflow_idx
  ON public.smart_form_generations (bmv_workflow_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS smart_form_generations_transaction_idx
  ON public.smart_form_generations (title_transaction_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS smart_form_generations_template_idx
  ON public.smart_form_generations (template_id, generated_at DESC);
