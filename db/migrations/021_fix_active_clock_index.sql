-- Allow a user to clock in again after an administrator archives an open shift.
-- The original unique index only excluded closed shifts; soft-deleted open
-- entries must not block new clock-ins.

DROP INDEX IF EXISTS public.time_entries_one_active_per_user;

CREATE UNIQUE INDEX time_entries_one_active_per_user
  ON public.time_entries (user_id)
  WHERE clock_out IS NULL AND deleted_at IS NULL;
