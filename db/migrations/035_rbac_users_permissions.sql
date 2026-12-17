-- VIP Motors — dealership user management, role-based access control and
-- employee data privacy. Additive only: existing users, timesheets,
-- compensation rates and payments are kept.
--
-- Roles: master_admin, dealership_admin (stored as 'admin' for compatibility),
-- manager, title_processor, sales_office, employee (stored as 'user'), plus
-- custom roles created by administrators.

-- ---------------------------------------------------------------- users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS first_name text,
  ADD COLUMN IF NOT EXISTS last_name text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS hire_date date,
  ADD COLUMN IF NOT EXISTS employee_notes text,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS invitation_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS invited_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS must_accept_invite boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS all_locations boolean NOT NULL DEFAULT false;

UPDATE public.users
   SET first_name = split_part(trim(name), ' ', 1),
       last_name = NULLIF(trim(substring(trim(name) FROM position(' ' IN trim(name)) + 1)), '')
 WHERE first_name IS NULL AND position(' ' IN trim(name)) > 0;
UPDATE public.users
   SET first_name = trim(name)
 WHERE first_name IS NULL AND trim(name) <> '';

-- Initial dealership locations: VIP Motors IN, VIP Motors OH, VIP Cincy.
-- Mark them as dealership locations when the Location Directory is empty of
-- them so location assignment has something to start from.
UPDATE public.locations
   SET is_dealership = true
 WHERE active = true
   AND is_dealership = false
   AND lower(trim(name)) IN ('vip motors in', 'vip motors oh', 'vip cincy');

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_role_check CHECK (role IN (
    'master_admin', 'admin', 'manager', 'title_processor', 'sales_office', 'user'
  ));

-- ---------------------------------------------------------------- roles
CREATE TABLE IF NOT EXISTS public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.roles (key, name, description, is_system) VALUES
  ('master_admin', 'Master Administrator', 'Full platform access across all locations. Manages users, roles, permissions and compensation.', true),
  ('admin', 'Dealership Administrator', 'Manages assigned dealership locations and their operational records. Compensation access only when granted.', true),
  ('manager', 'Manager', 'Operational access to assigned locations. Can approve time entries. Compensation only when granted.', true),
  ('title_processor', 'Title Processor', 'Vehicles and titles, BMV Document Center, customer title transfers and documents at assigned locations.', true),
  ('sales_office', 'Sales / Office', 'Customer records, assigned vehicles and limited title status visibility.', true),
  ('employee', 'Employee', 'Own dashboard, time clock, timesheets, weekly summaries and earnings.', true)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- permissions
CREATE TABLE IF NOT EXISTS public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  action text NOT NULL CHECK (action IN (
    'view', 'create', 'edit', 'delete', 'approve', 'export', 'manage', 'view_all'
  )),
  label text NOT NULL,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT permissions_module_action_unique UNIQUE (module, action)
);

INSERT INTO public.permissions (module, action, label, sort_order) VALUES
  ('dashboard', 'view', 'View dashboard', 1),
  ('vehicles', 'view', 'View vehicles', 2),
  ('vehicles', 'create', 'Create vehicles', 2),
  ('vehicles', 'edit', 'Edit vehicles', 2),
  ('vehicles', 'delete', 'Delete vehicles', 2),
  ('vehicles', 'export', 'Export vehicles', 2),
  ('titles', 'view', 'View titles', 3),
  ('titles', 'create', 'Create title records', 3),
  ('titles', 'edit', 'Edit titles', 3),
  ('titles', 'delete', 'Delete titles', 3),
  ('titles', 'approve', 'Approve title corrections', 3),
  ('titles', 'export', 'Export titles', 3),
  ('transfers', 'view', 'View customer title transfers', 4),
  ('transfers', 'create', 'Create customer title transfers', 4),
  ('transfers', 'edit', 'Edit customer title transfers', 4),
  ('transfers', 'delete', 'Delete customer title transfers', 4),
  ('transfers', 'approve', 'Approve transfers and overrides', 4),
  ('transfers', 'export', 'Export customer title transfers', 4),
  ('customers', 'view', 'View customers', 5),
  ('customers', 'create', 'Create customers', 5),
  ('customers', 'edit', 'Edit customers', 5),
  ('customers', 'delete', 'Delete customers', 5),
  ('customers', 'export', 'Export customers', 5),
  ('dealers', 'view', 'View dealers', 6),
  ('dealers', 'create', 'Create dealers', 6),
  ('dealers', 'edit', 'Edit dealers', 6),
  ('dealers', 'delete', 'Delete dealers', 6),
  ('dealers', 'export', 'Export dealers', 6),
  ('bmv', 'view', 'View BMV Document Center', 7),
  ('bmv', 'create', 'Create BMV workflows', 7),
  ('bmv', 'edit', 'Edit BMV workflows', 7),
  ('bmv', 'delete', 'Archive BMV workflows', 7),
  ('bmv', 'manage', 'Manage BMV templates and states', 7),
  ('documents', 'view', 'View documents', 8),
  ('documents', 'create', 'Upload documents', 8),
  ('documents', 'edit', 'Edit documents', 8),
  ('documents', 'delete', 'Delete documents', 8),
  ('documents', 'export', 'Download documents', 8),
  ('timesheets', 'view', 'View own timesheet', 9),
  ('timesheets', 'create', 'Create own time entries', 9),
  ('timesheets', 'edit', 'Edit own time entries', 9),
  ('timesheets', 'approve', 'Review and approve employee timesheets', 9),
  ('timesheets', 'export', 'Export employee timesheets', 9),
  ('timesheets', 'manage', 'Correct or delete any timesheet entry', 9),
  ('earnings', 'view', 'View own earnings', 10),
  ('earnings', 'view_all', 'View all employee earnings', 10),
  ('earnings', 'edit', 'Correct title earnings attribution', 10),
  ('earnings', 'export', 'Export earnings', 10),
  ('earnings', 'manage', 'Manage per-title earnings and reconciliation', 10),
  ('payments', 'view', 'View own payments', 11),
  ('payments', 'view_all', 'View all employee payments', 11),
  ('payments', 'create', 'Record payments received', 11),
  ('payments', 'edit', 'Correct or void payments', 11),
  ('payments', 'approve', 'Void payments', 11),
  ('payments', 'export', 'Export payments', 11),
  ('expenses', 'view', 'View expenses', 12),
  ('expenses', 'create', 'Create expenses', 12),
  ('expenses', 'edit', 'Edit expenses', 12),
  ('expenses', 'delete', 'Delete expenses', 12),
  ('expenses', 'approve', 'Approve expense deletion', 12),
  ('expenses', 'export', 'Export expenses', 12),
  ('weekly_summary', 'view', 'View own weekly summary', 13),
  ('weekly_summary', 'create', 'Submit own weekly summary', 13),
  ('weekly_summary', 'edit', 'Correct own weekly summary', 13),
  ('weekly_summary', 'approve', 'Review employee weekly summaries', 13),
  ('weekly_summary', 'export', 'Export weekly summaries', 13),
  ('reports', 'view', 'View dealership reports', 14),
  ('reports', 'export', 'Export dealership reports', 14),
  ('users', 'view', 'View users', 15),
  ('users', 'create', 'Add users and send invitations', 15),
  ('users', 'edit', 'Edit users, roles and locations', 15),
  ('users', 'delete', 'Deactivate users', 15),
  ('users', 'manage', 'Manage users and permissions', 15),
  ('administration', 'view', 'View administration', 16),
  ('administration', 'edit', 'Manage dealership locations and settings', 16),
  ('administration', 'manage', 'Manage security settings', 16),
  ('compensation', 'view', 'View compensation settings and rates', 17),
  ('compensation', 'edit', 'Configure compensation rates', 17),
  ('compensation', 'manage', 'Correct compensation rates', 17),
  ('compensation', 'approve', 'Approve compensation corrections', 17)
ON CONFLICT (module, action) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_id uuid NOT NULL REFERENCES public.roles (id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions (id) ON DELETE CASCADE,
  granted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

-- Default permissions per system role. Least privilege first.
WITH defaults(role_key, module, action) AS (VALUES
  -- Master Administrator: everything.
  ('master_admin', '*', '*'),
  -- Dealership Administrator: assigned locations, operations, reporting; no compensation by default.
  ('admin', 'dashboard', 'view'),
  ('admin', 'vehicles', 'view'), ('admin', 'vehicles', 'create'), ('admin', 'vehicles', 'edit'), ('admin', 'vehicles', 'delete'), ('admin', 'vehicles', 'export'),
  ('admin', 'titles', 'view'), ('admin', 'titles', 'create'), ('admin', 'titles', 'edit'), ('admin', 'titles', 'delete'), ('admin', 'titles', 'export'),
  ('admin', 'transfers', 'view'), ('admin', 'transfers', 'create'), ('admin', 'transfers', 'edit'), ('admin', 'transfers', 'delete'), ('admin', 'transfers', 'export'),
  ('admin', 'customers', 'view'), ('admin', 'customers', 'create'), ('admin', 'customers', 'edit'), ('admin', 'customers', 'delete'), ('admin', 'customers', 'export'),
  ('admin', 'dealers', 'view'), ('admin', 'dealers', 'create'), ('admin', 'dealers', 'edit'), ('admin', 'dealers', 'delete'), ('admin', 'dealers', 'export'),
  ('admin', 'bmv', 'view'), ('admin', 'bmv', 'create'), ('admin', 'bmv', 'edit'), ('admin', 'bmv', 'delete'), ('admin', 'bmv', 'manage'),
  ('admin', 'documents', 'view'), ('admin', 'documents', 'create'), ('admin', 'documents', 'edit'), ('admin', 'documents', 'delete'), ('admin', 'documents', 'export'),
  ('admin', 'timesheets', 'approve'), ('admin', 'timesheets', 'export'), ('admin', 'timesheets', 'manage'),
  ('admin', 'expenses', 'view'), ('admin', 'expenses', 'create'), ('admin', 'expenses', 'edit'), ('admin', 'expenses', 'delete'), ('admin', 'expenses', 'export'),
  ('admin', 'weekly_summary', 'approve'), ('admin', 'weekly_summary', 'export'),
  ('admin', 'reports', 'view'), ('admin', 'reports', 'export'),
  ('admin', 'users', 'view'), ('admin', 'users', 'create'), ('admin', 'users', 'edit'),
  ('admin', 'administration', 'view'), ('admin', 'administration', 'edit'),
  -- Manager: operations at assigned locations, time approval. No compensation by default.
  ('manager', 'dashboard', 'view'),
  ('manager', 'vehicles', 'view'), ('manager', 'vehicles', 'create'), ('manager', 'vehicles', 'edit'), ('manager', 'vehicles', 'export'),
  ('manager', 'titles', 'view'), ('manager', 'titles', 'create'), ('manager', 'titles', 'edit'), ('manager', 'titles', 'export'),
  ('manager', 'transfers', 'view'), ('manager', 'transfers', 'create'), ('manager', 'transfers', 'edit'), ('manager', 'transfers', 'export'),
  ('manager', 'customers', 'view'), ('manager', 'customers', 'create'), ('manager', 'customers', 'edit'), ('manager', 'customers', 'export'),
  ('manager', 'dealers', 'view'), ('manager', 'dealers', 'create'), ('manager', 'dealers', 'edit'),
  ('manager', 'bmv', 'view'), ('manager', 'bmv', 'create'), ('manager', 'bmv', 'edit'),
  ('manager', 'documents', 'view'), ('manager', 'documents', 'create'), ('manager', 'documents', 'edit'), ('manager', 'documents', 'export'),
  ('manager', 'timesheets', 'approve'),
  ('manager', 'expenses', 'view'), ('manager', 'expenses', 'create'), ('manager', 'expenses', 'edit'),
  ('manager', 'weekly_summary', 'approve'),
  ('manager', 'reports', 'view'),
  -- Title Processor.
  ('title_processor', 'dashboard', 'view'),
  ('title_processor', 'vehicles', 'view'), ('title_processor', 'vehicles', 'create'), ('title_processor', 'vehicles', 'edit'),
  ('title_processor', 'titles', 'view'), ('title_processor', 'titles', 'create'), ('title_processor', 'titles', 'edit'),
  ('title_processor', 'transfers', 'view'), ('title_processor', 'transfers', 'create'), ('title_processor', 'transfers', 'edit'),
  ('title_processor', 'customers', 'view'),
  ('title_processor', 'dealers', 'view'),
  ('title_processor', 'bmv', 'view'), ('title_processor', 'bmv', 'create'), ('title_processor', 'bmv', 'edit'),
  ('title_processor', 'documents', 'view'), ('title_processor', 'documents', 'create'), ('title_processor', 'documents', 'edit'), ('title_processor', 'documents', 'export'),
  ('title_processor', 'expenses', 'view'), ('title_processor', 'expenses', 'create'),
  -- Sales / Office.
  ('sales_office', 'dashboard', 'view'),
  ('sales_office', 'vehicles', 'view'),
  ('sales_office', 'titles', 'view'),
  ('sales_office', 'transfers', 'view'),
  ('sales_office', 'customers', 'view'), ('sales_office', 'customers', 'create'), ('sales_office', 'customers', 'edit'),
  ('sales_office', 'dealers', 'view'),
  ('sales_office', 'documents', 'view'), ('sales_office', 'documents', 'create'),
  -- Employee.
  ('employee', 'dashboard', 'view'),
  -- Existing role key for Employee accounts.
  ('user', 'dashboard', 'view')
)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM defaults d
  JOIN public.roles r ON r.key = d.role_key
  JOIN public.permissions p ON (d.module = '*' OR p.module = d.module) AND (d.action = '*' OR p.action = d.action)
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ---------------------------------------------------------------- location assignments
CREATE TABLE IF NOT EXISTS public.user_locations (
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations (id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  assigned_by_name text,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, location_id)
);

CREATE INDEX IF NOT EXISTS user_locations_location_idx ON public.user_locations (location_id);

-- Existing Master Admins get all locations.
UPDATE public.users SET all_locations = true WHERE role = 'master_admin';

-- Existing non-master users get the dealership location(s) they already work at.
INSERT INTO public.user_locations (user_id, location_id, assigned_by_name)
SELECT DISTINCT u.id, x.location_id, 'Migration'
  FROM public.users u
  JOIN (
    SELECT user_id, location_id FROM public.time_entries WHERE location_id IS NOT NULL AND deleted_at IS NULL
    UNION
    SELECT created_by, location_id FROM public.time_entries WHERE created_by IS NOT NULL AND location_id IS NOT NULL AND deleted_at IS NULL
    UNION
    SELECT id, default_location_id FROM public.users WHERE default_location_id IS NOT NULL
  ) x ON x.user_id = u.id
 WHERE u.role <> 'master_admin'
ON CONFLICT (user_id, location_id) DO NOTHING;

-- ---------------------------------------------------------------- user activity audit
CREATE TABLE IF NOT EXISTS public.user_activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text,
  actor_email text,
  affected_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  affected_user_name text,
  action_type text NOT NULL,
  description text,
  previous_value jsonb,
  new_value jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_activity_log_affected_idx
  ON public.user_activity_log (affected_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS user_activity_log_created_idx
  ON public.user_activity_log (created_at DESC);

DROP TRIGGER IF EXISTS user_activity_log_prevent_change ON public.user_activity_log;
CREATE TRIGGER user_activity_log_prevent_change
  BEFORE UPDATE OR DELETE ON public.user_activity_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_earnings_audit_change();

-- ---------------------------------------------------------------- employee profiles view
-- Personal employment details (not visible to other employees).
CREATE OR REPLACE VIEW public.employee_profiles AS
SELECT u.id AS user_id,
       COALESCE(u.first_name, '') AS first_name,
       COALESCE(u.last_name, '') AS last_name,
       u.name,
       u.email,
       u.phone,
       u.job_title,
       u.role,
       u.hire_date,
       u.employee_notes,
       u.is_active,
       u.all_locations,
       u.last_login_at,
       u.invitation_sent_at,
       u.created_at,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) ORDER BY l.name)
           FROM public.user_locations ul JOIN public.locations l ON l.id = ul.location_id
          WHERE ul.user_id = u.id
       ), '[]'::jsonb) AS locations
  FROM public.users u;
