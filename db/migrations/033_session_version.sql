-- Session revocation support.
-- The signed session cookie carries the user's current session_version.
-- Changing a password, resetting two-factor authentication or signing out
-- increments the version, so older cookies stop working immediately.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
