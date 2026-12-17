-- VIP Motors — location-aware time clock.
-- Every new shift stores the dealership location selected at clock-in. The
-- location name is also snapshotted so a later location rename or directory
-- edit never rewrites historical timesheet records. Existing rows keep their
-- location_id and receive the current name as their snapshot.

ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS location_name_snapshot text;

UPDATE public.time_entries e
   SET location_name_snapshot = l.name
  FROM public.locations l
 WHERE l.id = e.location_id
   AND e.location_name_snapshot IS NULL;

CREATE INDEX IF NOT EXISTS time_entries_user_location_idx
  ON public.time_entries (user_id, location_id, clock_in DESC);

-- Optional default dealership location per employee. Changing it never touches
-- existing time entries because every entry keeps its own location_id and
-- location_name_snapshot.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS default_location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;
