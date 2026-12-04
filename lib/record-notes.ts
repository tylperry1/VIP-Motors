import { ApiError } from "./api";
import { query } from "./db";
import { CUSTOMER_NOTE_TYPES } from "./constants";
import { isUuid, optionalDate } from "./validation";

function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export type RecordNoteType = "vehicle" | "deal" | "total_loss" | "expense" | "customer";

/** The kind of contact a note records; customer notes use the whole list. */
export type NoteKind = (typeof CUSTOMER_NOTE_TYPES)[number]["value"];

export type RecordNote = {
  id: string;
  record_type: RecordNoteType;
  record_id: string;
  note_type: NoteKind;
  subject: string | null;
  contacted_on: string | null;
  body: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export const RECORD_NOTE_TYPES: RecordNoteType[] = [
  "vehicle",
  "deal",
  "total_loss",
  "expense",
  "customer",
];

/** Fixed table names keep the polymorphic lookup safe from injection. */
const RECORD_TABLES: Record<RecordNoteType, string> = {
  vehicle: "vehicles",
  deal: "deals",
  total_loss: "total_loss_cases",
  expense: "expenses",
  customer: "customers",
};

export function isRecordNoteType(value: unknown): value is RecordNoteType {
  return typeof value === "string" && RECORD_NOTE_TYPES.includes(value as RecordNoteType);
}

export function isNoteKind(value: unknown): value is NoteKind {
  return (
    typeof value === "string" && CUSTOMER_NOTE_TYPES.some((entry) => entry.value === value)
  );
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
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
      ORDER BY COALESCE(n.contacted_on, n.created_at::date) DESC, n.created_at DESC`,
    [recordType, recordId],
  );
}

export type RecordNoteValues = {
  record_type: RecordNoteType;
  record_id: string;
  note_type: NoteKind;
  subject: string | null;
  contacted_on: string | null;
  body: string;
};

export type RecordNoteValidation =
  | { ok: true; values: RecordNoteValues }
  | { ok: false; errors: Record<string, string> };

export function validateRecordNote(body: Record<string, unknown>): RecordNoteValidation {
  const errors: Record<string, string> = {};
  const recordType = body.record_type;
  if (!isRecordNoteType(recordType)) {
    errors.record_type = "Select a valid record type.";
  }
  const recordId = typeof body.record_id === "string" ? body.record_id.trim() : "";
  if (!isUuid(recordId)) errors.record_id = "Select a valid record.";

  const rawType = typeof body.note_type === "string" && body.note_type ? body.note_type : "note";
  if (!isNoteKind(rawType)) errors.note_type = "Select a valid note type.";
  const noteType = isNoteKind(rawType) ? rawType : "note";

  const subject = optionalText(body.subject);
  if (subject && subject.length > 200) errors.subject = "Subject must be 200 characters or fewer.";

  // A communication is logged on the day it happened; internal notes have no
  // contact date of their own.
  const contactedOn = optionalDate(body.contacted_on, "contacted_on", errors);

  const noteBody = typeof body.body === "string" ? body.body.trim() : "";
  if (!noteBody) errors.body = "Enter the note.";
  else if (noteBody.length > 5000) errors.body = "Notes must be 5000 characters or fewer.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: {
      record_type: recordType as RecordNoteType,
      record_id: recordId,
      note_type: noteType,
      subject,
      contacted_on:
        recordType === "customer" ? (contactedOn ?? todayIso()) : contactedOn,
      body: noteBody,
    },
  };
}

export async function addRecordNote(
  values: RecordNoteValues,
  userId: string,
): Promise<RecordNote> {
  // The owner is checked here because record_id cannot carry a foreign key for
  // every possible record type.
  const owner = await query<{ id: string }>(
    `SELECT id FROM ${RECORD_TABLES[values.record_type]} WHERE id = $1 LIMIT 1`,
    [values.record_id],
  );
  if (!owner[0]) throw new ApiError(404, "The record could not be found.");

  const inserted = await query<RecordNote>(
    `INSERT INTO record_notes
       (record_type, record_id, note_type, subject, contacted_on, body, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      values.record_type,
      values.record_id,
      values.note_type,
      values.subject,
      values.contacted_on,
      values.body,
      userId,
    ],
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
