import { ApiError } from "./api";
import { logCustomerActivity } from "./customer-activity";
import { query, withTransaction } from "./db";
import { isUuid, optionalText } from "./validation";

export type CustomerNote = {
  id: string;
  customer_id: string;
  body: string;
  created_by: string | null;
  created_by_name: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
  edited: boolean;
};

const SELECT = `
  SELECT n.id, n.customer_id, n.body, n.created_by, cu.name AS created_by_name,
         n.updated_by, uu.name AS updated_by_name, n.created_at, n.updated_at,
         (n.updated_at > n.created_at) AS edited
    FROM customer_notes n
    LEFT JOIN users cu ON cu.id = n.created_by
    LEFT JOIN users uu ON uu.id = n.updated_by
`;

export function validateCustomerNoteBody(body: unknown): string {
  const value = optionalText(body);
  if (!value) throw new ApiError(400, "Enter a note.", { body: "Enter a note." });
  if (value.length > 5000) throw new ApiError(400, "Notes must be 5000 characters or fewer.", { body: "Notes must be 5000 characters or fewer." });
  return value;
}

export async function listCustomerNotes(customerId: string): Promise<CustomerNote[]> {
  if (!isUuid(customerId)) return [];
  return query<CustomerNote>(
    `${SELECT}
      WHERE n.customer_id = $1 AND n.deleted_at IS NULL
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT 300`,
    [customerId],
  );
}

export async function createCustomerNote(
  customerId: string,
  rawBody: unknown,
  actor: { id: string; name?: string | null },
): Promise<CustomerNote> {
  if (!isUuid(customerId)) throw new ApiError(404, "Customer not found.");
  const body = validateCustomerNoteBody(rawBody);
  const note = await withTransaction(async (client) => {
    const exists = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [customerId]);
    if (!exists.rows[0]) throw new ApiError(404, "Customer not found.");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customer_notes (customer_id, body, created_by, updated_by)
       VALUES ($1, $2, $3, $3) RETURNING id`,
      [customerId, body, actor.id],
    );
    await logCustomerActivity(
      {
        customerId,
        actorId: actor.id,
        activityType: "customer.note_added",
        description: `Note added: ${body.slice(0, 100)}${body.length > 100 ? "…" : ""}`,
        metadata: { noteId: inserted.rows[0].id },
      },
      client,
    );
    return inserted.rows[0].id;
  });
  const rows = await query<CustomerNote>(`${SELECT} WHERE n.id = $1`, [note]);
  if (!rows[0]) throw new ApiError(500, "Unable to load the saved note.");
  return rows[0];
}

export async function updateCustomerNote(
  customerId: string,
  noteId: string,
  rawBody: unknown,
  actor: { id: string; name?: string | null },
): Promise<CustomerNote> {
  if (!isUuid(customerId) || !isUuid(noteId)) throw new ApiError(404, "Note not found.");
  const body = validateCustomerNoteBody(rawBody);
  await withTransaction(async (client) => {
    const current = await client.query<{ id: string; body: string }>(
      "SELECT id, body FROM customer_notes WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL FOR UPDATE",
      [noteId, customerId],
    );
    if (!current.rows[0]) throw new ApiError(404, "Note not found.");
    if (current.rows[0].body === body) return;
    await client.query(
      `UPDATE customer_notes SET body = $3, updated_by = $4, updated_at = now()
        WHERE id = $1 AND customer_id = $2`,
      [noteId, customerId, body, actor.id],
    );
    await logCustomerActivity(
      {
        customerId,
        actorId: actor.id,
        activityType: "customer.note_updated",
        description: `Note updated: ${body.slice(0, 100)}${body.length > 100 ? "…" : ""}`,
        metadata: { noteId, previousBody: current.rows[0].body.slice(0, 500) },
      },
      client,
    );
  });
  const rows = await query<CustomerNote>(`${SELECT} WHERE n.id = $1 AND n.customer_id = $2`, [noteId, customerId]);
  if (!rows[0]) throw new ApiError(404, "Note not found.");
  return rows[0];
}

export async function deleteCustomerNote(
  customerId: string,
  noteId: string,
  actor: { id: string; name?: string | null },
): Promise<void> {
  if (!isUuid(customerId) || !isUuid(noteId)) throw new ApiError(404, "Note not found.");
  await withTransaction(async (client) => {
    const current = await client.query<{ id: string; body: string; created_by: string | null }>(
      "SELECT id, body, created_by FROM customer_notes WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL FOR UPDATE",
      [noteId, customerId],
    );
    if (!current.rows[0]) throw new ApiError(404, "Note not found.");
    await client.query(
      "UPDATE customer_notes SET deleted_at = now(), deleted_by = $3 WHERE id = $1 AND customer_id = $2",
      [noteId, customerId, actor.id],
    );
    await logCustomerActivity(
      {
        customerId,
        actorId: actor.id,
        activityType: "customer.note_removed",
        description: `Note removed: ${current.rows[0].body.slice(0, 100)}${current.rows[0].body.length > 100 ? "…" : ""}`,
        metadata: { noteId },
      },
      client,
    );
  });
}
