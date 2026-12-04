import { ApiError } from "./api";
import { query } from "./db";
import { isUuid } from "./validation";

export type RecordNoteType = "vehicle" | "deal" | "total_loss" | "expense";

export type RecordNote = {
  id: string;
  record_type: RecordNoteType;
  record_id: string;
  body: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export const RECORD_NOTE_TYPES: RecordNoteType[] = ["vehicle", "deal", "total_loss", "expense"];

/** Fixed table names keep the polymorphic lookup safe from injection. */
const RECORD_TABLES: Record<RecordNoteType, string> = {
  vehicle: "vehicles",
  deal: "deals",
  total_loss: "total_loss_cases",
  expense: "expenses",
};

export function isRecordNoteType(value: unknown): value is RecordNoteType {
  return typeof value === "string" && RECORD_NOTE_TYPES.includes(value as RecordNoteType);
}

export async function listRecordNotes(
  recordType: RecordNoteType,
  recordId: string,
): Promise<RecordNote[]> {
  if (!isUuid(recordId)) return [];
  return query<RecordNote>(
    `SELECT n.*, u.name AS created_by_name
       FROM record_notes n
       LEFT JOIN users u ON u.id = n.created_by
      WHERE n.record_type = $1 AND n.record_id = $2
      ORDER BY n.created_at DESC`,
    [recordType, recordId],
  );
}

export type RecordNoteValidation =
  | { ok: true; values: { record_type: RecordNoteType; record_id: string; body: string } }
  | { ok: false; errors: Record<string, string> };

export function validateRecordNote(body: Record<string, unknown>): RecordNoteValidation {
  const errors: Record<string, string> = {};
  const recordType = body.record_type;
  if (!isRecordNoteType(recordType)) {
    errors.record_type = "Select a valid record type.";
  }
  const recordId = typeof body.record_id === "string" ? body.record_id.trim() : "";
  if (!isUuid(recordId)) errors.record_id = "Select a valid record.";
  const noteBody = typeof body.body === "string" ? body.body.trim() : "";
  if (!noteBody) errors.body = "Enter the note.";
  else if (noteBody.length > 5000) errors.body = "Notes must be 5000 characters or fewer.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: { record_type: recordType as RecordNoteType, record_id: recordId, body: noteBody },
  };
}

export async function addRecordNote(
  recordType: RecordNoteType,
  recordId: string,
  noteBody: string,
  userId: string,
): Promise<RecordNote> {
  // The owner is checked here because record_id cannot carry a foreign key for
  // every possible record type.
  const owner = await query<{ id: string }>(
    `SELECT id FROM ${RECORD_TABLES[recordType]} WHERE id = $1 LIMIT 1`,
    [recordId],
  );
  if (!owner[0]) throw new ApiError(404, "The record could not be found.");

  const inserted = await query<RecordNote>(
    `INSERT INTO record_notes (record_type, record_id, body, created_by)
     VALUES ($1,$2,$3,$4)
     RETURNING *`,
    [recordType, recordId, noteBody, userId],
  );
  const user = await query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]);
  return { ...inserted[0], created_by_name: user[0]?.name ?? null };
}

export async function deleteRecordNote(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const deleted = await query<{ id: string }>(
    "DELETE FROM record_notes WHERE id = $1 RETURNING id",
    [id],
  );
  return deleted.length > 0;
}
