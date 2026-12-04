-- One notes system. Customer communication notes join record_notes instead of
-- living in their own table, so every record's notes are added, listed and
-- removed the same way.
ALTER TABLE record_notes
  ADD COLUMN IF NOT EXISTS note_type text NOT NULL DEFAULT 'note',
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS contacted_on date;

ALTER TABLE record_notes DROP CONSTRAINT IF EXISTS record_notes_record_type_check;
ALTER TABLE record_notes ADD CONSTRAINT record_notes_record_type_check CHECK (
  record_type IN ('vehicle', 'deal', 'total_loss', 'expense', 'customer')
);

ALTER TABLE record_notes DROP CONSTRAINT IF EXISTS record_notes_note_type_check;
ALTER TABLE record_notes ADD CONSTRAINT record_notes_note_type_check CHECK (
  note_type IN ('note', 'phone', 'email', 'text', 'meeting', 'other')
);

-- Customer notes were never limited to the panel's 5000 characters, so the
-- copy is cut to fit instead of failing the migration on one long entry.
INSERT INTO record_notes
  (record_type, record_id, note_type, subject, contacted_on, body, created_by, created_at)
SELECT 'customer', n.customer_id, n.note_type, n.subject, n.contacted_on,
       left(n.body, 5000), n.created_by, n.created_at
  FROM customer_notes n
 WHERE char_length(n.body) > 0;

DROP TABLE IF EXISTS customer_notes;

-- The single notes column on a title record and on an expense duplicated the
-- note history; the history is now the only place notes live.
ALTER TABLE vehicles DROP COLUMN IF EXISTS notes;
ALTER TABLE expenses DROP COLUMN IF EXISTS notes;
