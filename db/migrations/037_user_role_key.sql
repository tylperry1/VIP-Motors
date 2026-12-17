-- VIP Motors — custom role assignment.
-- users.role keeps the six base keys (existing data and checks are unchanged).
-- users.role_key holds the assigned role key from the roles table, which may be
-- a custom role. When it is NULL the base key in users.role applies.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS role_key text REFERENCES public.roles (key) ON UPDATE CASCADE ON DELETE RESTRICT;

UPDATE public.users u
   SET role_key = u.role
 WHERE u.role_key IS NULL
   AND EXISTS (SELECT 1 FROM public.roles r WHERE r.key = u.role);
