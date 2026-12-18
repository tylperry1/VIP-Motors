-- Active break tracking for the time clock.
-- break_started_at is set while an employee is on a break and cleared when the
-- break ends or the shift is clocked out. break_minutes keeps completed breaks.
ALTER TABLE time_entries
  ADD COLUMN IF NOT EXISTS break_started_at timestamptz;
