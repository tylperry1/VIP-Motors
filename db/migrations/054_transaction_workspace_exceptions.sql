-- VIP Motors — compact guided exception workflow.
-- Additive only. Existing exception history and resolved exceptions are preserved.

ALTER TABLE public.title_exceptions
  ADD COLUMN IF NOT EXISTS next_action text,
  ADD COLUMN IF NOT EXISTS follow_up_date date;

CREATE INDEX IF NOT EXISTS title_exceptions_follow_up_idx
  ON public.title_exceptions (follow_up_date)
  WHERE follow_up_date IS NOT NULL;
