-- Resource Center: dealership forms, procedures and title processing checklists.

CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text,
  original_filename text NOT NULL,
  source_path text NOT NULL,
  storage_path text,
  mime_type text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  content_sha256 text,
  category text NOT NULL CHECK (category IN ('indiana', 'ohio', 'kentucky', 'cvr', 'review')),
  state_code text CHECK (state_code IS NULL OR char_length(state_code) = 2),
  document_type text NOT NULL CHECK (
    document_type IN (
      'bmv_form',
      'tax_form',
      'odometer_disclosure',
      'vin_inspection',
      'reassignment',
      'repossession',
      'title_application',
      'affidavit',
      'disclosure',
      'procedure',
      'presentation',
      'cover_sheet',
      'shipping',
      'other'
    )
  ),
  is_fillable boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  review_status text NOT NULL DEFAULT 'verified' CHECK (review_status IN ('verified', 'needs_review')),
  provenance_note text,
  version integer NOT NULL DEFAULT 1,
  view_count integer NOT NULL DEFAULT 0,
  download_count integer NOT NULL DEFAULT 0,
  last_reviewed_at timestamptz,
  uploaded_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS resources_source_path_unique ON resources (source_path);
CREATE INDEX IF NOT EXISTS resources_category_idx ON resources (category, title);
CREATE INDEX IF NOT EXISTS resources_state_idx ON resources (state_code);
CREATE INDEX IF NOT EXISTS resources_status_idx ON resources (status);
CREATE INDEX IF NOT EXISTS resources_title_trgm_idx ON resources USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS resources_filename_trgm_idx ON resources USING gin (original_filename gin_trgm_ops);

CREATE TABLE IF NOT EXISTS resource_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources (id) ON DELETE CASCADE,
  version integer NOT NULL,
  original_filename text NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size >= 0),
  content_sha256 text,
  replaced_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resource_id, version)
);

CREATE INDEX IF NOT EXISTS resource_versions_resource_idx ON resource_versions (resource_id, version DESC);

-- Checklist templates (Indiana submission, CVR PSB, state workflows...).
CREATE TABLE IF NOT EXISTS checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL UNIQUE,
  title text NOT NULL,
  description text,
  state_code text CHECK (state_code IS NULL OR char_length(state_code) = 2),
  review_status text NOT NULL DEFAULT 'needs_review' CHECK (review_status IN ('verified', 'needs_review')),
  instructions text,
  source_note text,
  disclaimer text,
  position integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  last_reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES checklist_templates (id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  label text NOT NULL,
  detail text,
  source_note text,
  is_required boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS checklist_items_template_idx ON checklist_items (template_id, position);

-- Completion state is shared across staff, one row per item.
CREATE TABLE IF NOT EXISTS checklist_item_state (
  item_id uuid PRIMARY KEY REFERENCES checklist_items (id) ON DELETE CASCADE,
  is_complete boolean NOT NULL DEFAULT false,
  completed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  completed_at timestamptz,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_template_state (
  template_id uuid PRIMARY KEY REFERENCES checklist_templates (id) ON DELETE CASCADE,
  notes text,
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Resources pinned to a specific vehicle, plus the documents attached to them.
CREATE TABLE IF NOT EXISTS vehicle_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources (id) ON DELETE CASCADE,
  note text,
  pinned_by uuid REFERENCES users (id) ON DELETE SET NULL,
  pinned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vehicle_id, resource_id)
);

CREATE INDEX IF NOT EXISTS vehicle_resources_vehicle_idx ON vehicle_resources (vehicle_id, pinned_at DESC);

DROP TRIGGER IF EXISTS resources_set_updated_at ON resources;
CREATE TRIGGER resources_set_updated_at
  BEFORE UPDATE ON resources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS checklist_templates_set_updated_at ON checklist_templates;
CREATE TRIGGER checklist_templates_set_updated_at
  BEFORE UPDATE ON checklist_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS checklist_items_set_updated_at ON checklist_items;
CREATE TRIGGER checklist_items_set_updated_at
  BEFORE UPDATE ON checklist_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
