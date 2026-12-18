-- VIP Motors — durable shared rate limiting for sensitive endpoints.
-- Counters are stored in PostgreSQL so limits survive restarts and apply
-- across all serverless instances.

CREATE TABLE IF NOT EXISTS public.rate_limit_counters (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE INDEX IF NOT EXISTS rate_limit_counters_window_idx
  ON public.rate_limit_counters (window_start);
