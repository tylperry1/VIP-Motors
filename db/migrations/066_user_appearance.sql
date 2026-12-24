-- Per-user appearance preference: light, dark or auto (follows the OS).
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS theme_preference text NOT NULL DEFAULT 'auto';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_theme_preference_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_theme_preference_check
      CHECK (theme_preference IN ('light', 'dark', 'auto'));
  END IF;
END $$;
