-- VIP Motors — location filtering support.
-- Timesheet entries need an explicit dealership location link. Existing rows
-- remain NULL (Unassigned) and are never assigned automatically.

ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.locations (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS time_entries_location_idx ON public.time_entries (location_id);
