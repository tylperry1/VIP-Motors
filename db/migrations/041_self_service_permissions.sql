-- Baseline self-service permissions for employee-facing roles.
-- Employees, Sales/Office and Title Processors need to clock in/out, view and
-- submit their own weekly summary, view their own earnings and create expenses.
-- These grants do not expose any other employee's records: the API and service
-- layer still enforce ownership, approval permissions and location scope.
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM public.roles r
  JOIN public.permissions p
    ON (p.module = 'timesheets' AND p.action IN ('view', 'create', 'export'))
    OR (p.module = 'earnings' AND p.action = 'view')
    OR (p.module = 'expenses' AND p.action IN ('view', 'create'))
    OR (p.module = 'weekly_summary' AND p.action IN ('view', 'create', 'export'))
 WHERE r.key IN ('employee', 'user', 'sales_office', 'title_processor', 'manager')
ON CONFLICT (role_id, permission_id) DO NOTHING;
