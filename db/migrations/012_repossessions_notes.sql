-- Repossessions and per-record notes. Additive only.

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS repossession_date date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS repossessed_from text;

ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_title_source_check;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_title_source_check CHECK (
  title_source IS NULL
  OR title_source IN ('auction', 'trade_in', 'customer', 'repossession', 'other')
);

ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_repossessed_from_check;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_repossessed_from_check CHECK (
  repossessed_from IS NULL OR char_length(repossessed_from) <= 200
);

CREATE INDEX IF NOT EXISTS vehicles_repossession_date_idx
  ON vehicles (repossession_date DESC);

-- Notes that staff can add and remove individually, kept for any main record.
-- record_id is deliberately polymorphic; the application checks the owner
-- before inserting and removes notes when the owner is deleted.
CREATE TABLE IF NOT EXISTS record_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type text NOT NULL CHECK (
    record_type IN ('vehicle', 'deal', 'total_loss', 'expense')
  ),
  record_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS record_notes_record_idx
  ON record_notes (record_type, record_id, created_at DESC);

-- The single notes field on older vehicles and expenses becomes the first
-- entry in the new note history instead of being lost. Spreadsheet imports were
-- never held to the panel's 5000-character limit, so the copy is cut to fit
-- rather than failing the whole migration on one long row.
INSERT INTO record_notes (record_type, record_id, body, created_by, created_at)
SELECT 'vehicle', v.id, left(v.notes, 5000), v.created_by, v.updated_at
  FROM vehicles v
 WHERE trim(coalesce(v.notes, '')) <> '';

INSERT INTO record_notes (record_type, record_id, body, created_by, created_at)
SELECT 'expense', e.id, left(e.notes, 5000), e.created_by, e.updated_at
  FROM expenses e
 WHERE trim(coalesce(e.notes, '')) <> '';
