-- Repossession details on a title submission. Additive only.

ALTER TABLE title_submissions
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS repossession_date date,
  ADD COLUMN IF NOT EXISTS repossessed_from text;

ALTER TABLE title_submissions DROP CONSTRAINT IF EXISTS title_submissions_origin_check;
ALTER TABLE title_submissions ADD CONSTRAINT title_submissions_origin_check
  CHECK (origin IN ('standard', 'repossession'));

ALTER TABLE title_submissions DROP CONSTRAINT IF EXISTS title_submissions_repossessed_from_check;
ALTER TABLE title_submissions ADD CONSTRAINT title_submissions_repossessed_from_check
  CHECK (repossessed_from IS NULL OR char_length(repossessed_from) <= 200);
