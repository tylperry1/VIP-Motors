-- The repossession date and prior owner belong to the vehicle record, where
-- they are captured once. Title submissions keep only why the title was
-- needed (origin), so the duplicate columns go away.
ALTER TABLE title_submissions
  DROP CONSTRAINT IF EXISTS title_submissions_repossessed_from_check;

ALTER TABLE title_submissions
  DROP COLUMN IF EXISTS repossession_date,
  DROP COLUMN IF EXISTS repossessed_from;
