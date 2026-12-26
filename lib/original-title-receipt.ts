import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { query, withTransaction } from "./db";
import { businessDateIso } from "./timezone";
import { isUuid, validDateString } from "./validation";

export type OriginalTitleReceiptActor = {
  id: string;
  name?: string | null;
  email?: string | null;
};

export type OriginalTitleReceiptState = {
  title_record_id: string;
  vehicle_id: string;
  original_title_received: boolean;
  original_title_receipt_date: string | null;
  original_title_received_by: string | null;
  original_title_received_by_name: string | null;
  original_title_received_at: string | null;
  original_title_attachment_id: string | null;
  attachment_id: string | null;
  attachment_filename: string | null;
  attachment_uploaded_at: string | null;
  attachment_uploaded_by_name: string | null;
  processing_status: string;
  title_status: string;
  physical_location: string | null;
  physical_location_verified: boolean;
};

export const ORIGINAL_TITLE_SCAN_PENDING_ACTION = "Original title scan uploaded — confirm physical receipt";

const ORIGINAL_TITLE_SQL = "(a.category IN ('original_title','title','title_document') OR a.document_type IN ('original_title','title','title_document'))";

const PRE_RECEIPT_STATUSES = ["awaiting_original_title", "title_documents_requested", "disposition_confirmed"];

function stripDate(value: unknown): string | null {
  if (!value) return null;
  const text = String(value);
  return text.length >= 10 ? text.slice(0, 10) : text;
}

type OriginalTitleAttachmentRow = {
  id: string;
  original_filename: string;
  category: string;
  document_type: string | null;
  created_at: string;
  uploaded_by_name: string | null;
};

async function findCurrentOriginalTitle(
  vehicleId: string,
  client?: PoolClient,
): Promise<OriginalTitleAttachmentRow | null> {
  const sql = `SELECT a.id, a.original_filename, a.category, a.document_type, a.created_at, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.deleted_at IS NULL
        AND a.superseded_at IS NULL
        AND ${ORIGINAL_TITLE_SQL}
        AND (a.vehicle_id = $1
          OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
          OR (a.entity_type = 'title_record' AND a.entity_id IN (
                SELECT id FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL
              ))
          OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL
              )))
      ORDER BY a.created_at DESC
      LIMIT 1`;
  if (client) return (await client.query<OriginalTitleAttachmentRow>(sql, [vehicleId])).rows[0] ?? null;
  const rows = await query<OriginalTitleAttachmentRow>(sql, [vehicleId]);
  return rows[0] ?? null;
}

async function loadReceiptState(vehicleId: string, client?: PoolClient): Promise<OriginalTitleReceiptState | null> {
  const sql = `SELECT tr.id AS title_record_id, tr.vehicle_id,
            tr.original_title_received, tr.original_title_receipt_date::text AS original_title_receipt_date,
            tr.original_title_received_by, tr.original_title_received_by_name,
            tr.original_title_received_at, tr.original_title_attachment_id,
            a.id AS attachment_id, a.original_filename AS attachment_filename,
            a.created_at AS attachment_uploaded_at, u.name AS attachment_uploaded_by_name,
            tr.processing_status, tr.title_status, tr.physical_location, tr.physical_location_verified
       FROM title_records tr
       LEFT JOIN attachments a ON a.id = tr.original_title_attachment_id AND a.deleted_at IS NULL
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE tr.vehicle_id = $1 AND tr.deleted_at IS NULL
      LIMIT 1`;
  if (client) return (await client.query<OriginalTitleReceiptState>(sql, [vehicleId])).rows[0] ?? null;
  const rows = await query<OriginalTitleReceiptState>(sql, [vehicleId]);
  return rows[0] ?? null;
}

export async function getOriginalTitleReceiptState(vehicleId: string): Promise<OriginalTitleReceiptState | null> {
  if (!isUuid(vehicleId)) return null;
  return loadReceiptState(vehicleId);
}

/**
 * Records explicit physical receipt of the original paper title.
 * Uploading a scan alone must never call this automatically.
 */
export async function confirmOriginalTitleReceipt(input: {
  vehicleId: string;
  attachmentId?: string | null;
  receiptDate?: string | null;
  actor: OriginalTitleReceiptActor;
  source?: string;
}): Promise<OriginalTitleReceiptState> {
  if (!isUuid(input.vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const requestedDate = input.receiptDate ? String(input.receiptDate).trim() : "";
  if (requestedDate && !validDateString(requestedDate)) {
    throw new ApiError(400, "Enter a valid physical receipt date.", { receiptDate: "Enter a valid date." });
  }
  if (input.attachmentId && !isUuid(input.attachmentId)) {
    throw new ApiError(400, "Original title document not found.");
  }

  const outcome = await withTransaction(async (client) => {
    const recordRows = await client.query<{
      id: string;
      vehicle_id: string;
      processing_status: string;
      title_status: string;
      physical_location: string | null;
      physical_location_verified: boolean;
      original_title_received: boolean;
      original_title_receipt_date: string | null;
      original_title_received_by: string | null;
      original_title_received_by_name: string | null;
      original_title_received_at: string | null;
      original_title_attachment_id: string | null;
    }>(
      `SELECT id, vehicle_id, processing_status, title_status, physical_location, physical_location_verified,
              original_title_received, original_title_receipt_date::text AS original_title_receipt_date,
              original_title_received_by, original_title_received_by_name, original_title_received_at,
              original_title_attachment_id
         FROM title_records
        WHERE vehicle_id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [input.vehicleId],
    );
    const record = recordRows.rows[0];
    if (!record) throw new ApiError(404, "Title record not found for this vehicle.");

    const current = await findCurrentOriginalTitle(input.vehicleId, client);
    let attachment = current;
    if (input.attachmentId) {
      if (!current || current.id !== input.attachmentId) {
        // Allow confirming an explicit non-current original title only for legacy scan history.
        const explicit = await client.query<{ id: string; vehicle_id: string | null; original_filename: string; category: string; document_type: string | null; created_at: string; uploaded_by_name: string | null; superseded_at: string | null }>(
          `SELECT a.id, a.vehicle_id, a.original_filename, a.category, a.document_type, a.created_at,
                  u.name AS uploaded_by_name, a.superseded_at
             FROM attachments a
             LEFT JOIN users u ON u.id = a.uploaded_by
            WHERE a.id = $1 AND a.deleted_at IS NULL
            LIMIT 1`,
          [input.attachmentId],
        );
        const candidate = explicit.rows[0];
        if (!candidate || !(candidate.category === "original_title" || candidate.document_type === "original_title" || candidate.category === "title" || candidate.category === "title_document")) {
          throw new ApiError(400, "The selected document is not an original title document.");
        }
        if (candidate.vehicle_id !== input.vehicleId) {
          throw new ApiError(409, "This document belongs to a different vehicle.");
        }
        if (candidate.superseded_at) {
          throw new ApiError(409, "Confirm the current original title version instead.");
        }
        attachment = candidate;
      }
    }
    if (!attachment) {
      throw new ApiError(409, "Upload an original title scan before confirming physical receipt.");
    }

    const actorRows = await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1 LIMIT 1", [input.actor.id]);
    const actorName = input.actor.name || actorRows.rows[0]?.name || input.actor.email || "User";
    const alreadyReceived = record.original_title_received === true;
    const receiptDate = alreadyReceived
      ? record.original_title_receipt_date
      : requestedDate || businessDateIso();
    const shouldAdvanceStage = PRE_RECEIPT_STATUSES.includes(record.processing_status);
    const nextStatus = shouldAdvanceStage ? "title_received" : record.processing_status;
    const unknownLocation =
      !record.physical_location ||
      /unknown|needs verification/i.test(record.physical_location) ||
      record.physical_location_verified === false;
    const nextAction = shouldAdvanceStage
      ? unknownLocation
        ? "Verify physical title location"
        : "Prepare BMV submission"
      : null;

    await client.query(
      `UPDATE title_records
          SET original_title_received = true,
              original_title_attachment_id = $2,
              original_title_receipt_date = COALESCE(original_title_receipt_date, $3::date),
              original_title_received_by = COALESCE(original_title_received_by, $4::uuid),
              original_title_received_by_name = COALESCE(original_title_received_by_name, $5),
              original_title_received_at = COALESCE(original_title_received_at, now()),
              processing_status = CASE WHEN $6::boolean THEN $7 ELSE processing_status END,
              title_status = CASE WHEN $6::boolean THEN 'in_house' ELSE title_status END,
              status_entered_at = CASE WHEN $6::boolean AND processing_status <> $7 THEN now() ELSE status_entered_at END,
              date_received = CASE WHEN $6::boolean THEN COALESCE(date_received, $3::date) ELSE date_received END,
              next_required_action = CASE WHEN $8::text IS NOT NULL THEN $8 ELSE next_required_action END,
              updated_at = now()
        WHERE id = $1`,
      [
        record.id,
        attachment.id,
        receiptDate,
        input.actor.id,
        actorName,
        shouldAdvanceStage,
        nextStatus,
        nextAction,
      ],
    );

    if (shouldAdvanceStage && record.processing_status !== nextStatus) {
      await client.query(
        `INSERT INTO title_processing_history
           (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          input.vehicleId,
          record.id,
          record.processing_status,
          nextStatus,
          input.actor.id,
          actorName,
          `Original title physical receipt confirmed (${input.source ?? "manual"})`,
        ],
      );
    }

    return { receiptDate, alreadyReceived, statusChanged: record.processing_status !== nextStatus, attachmentId: attachment.id };
  });

  await recordAuditEvent({
    event_type: "title.original_title_receipt_confirmed",
    actorId: input.actor.id,
    actorEmail: input.actor.email ?? null,
    details: {
      vehicleId: input.vehicleId,
      attachmentId: outcome.attachmentId,
      receiptDate: outcome.receiptDate,
      source: input.source ?? "manual",
      alreadyReceived: outcome.alreadyReceived,
      statusChanged: outcome.statusChanged,
    },
  });

  const state = await loadReceiptState(input.vehicleId);
  if (!state) throw new ApiError(404, "Title record not found for this vehicle.");
  return state;
}

/**
 * Keeps one central source of truth after an original title scan is uploaded or
 * replaced. It never confirms physical receipt.
 */
export async function syncOriginalTitleAttachmentAfterUpload(input: {
  vehicleId: string;
  attachmentId: string;
}): Promise<void> {
  if (!isUuid(input.vehicleId) || !isUuid(input.attachmentId)) return;
  const rows = await query<{
    id: string;
    processing_status: string;
    original_title_received: boolean;
    original_title_attachment_id: string | null;
  }>(
    `SELECT id, processing_status, original_title_received, original_title_attachment_id
       FROM title_records
      WHERE vehicle_id = $1 AND deleted_at IS NULL
      LIMIT 1`,
    [input.vehicleId],
  );
  const record = rows[0];
  if (!record) return;
  if (record.original_title_received) {
    // A replacement scan stays linked to the already confirmed physical receipt.
    if (record.original_title_attachment_id !== input.attachmentId) {
      await query(
        "UPDATE title_records SET original_title_attachment_id = $2, updated_at = now() WHERE id = $1",
        [record.id, input.attachmentId],
      );
    }
    return;
  }
  if (PRE_RECEIPT_STATUSES.includes(record.processing_status)) {
    await query(
      `UPDATE title_records
          SET next_required_action = $2, updated_at = now()
        WHERE id = $1 AND original_title_received = false`,
      [record.id, ORIGINAL_TITLE_SCAN_PENDING_ACTION],
    );
  }
}
