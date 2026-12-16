import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { deleteStoredDocument, putStoredDocument } from "./blob";
import { ALLOWED_DOCUMENT_TYPES, ATTACHMENT_CATEGORIES, MAX_DOCUMENT_BYTES } from "./constants";
import { query } from "./db";
import {
  attachmentPrefix,
  displayFilename,
  isAttachmentEntityType,
  sanitizeFilename,
  type AttachmentEntityType,
} from "./document-paths";
import { isUuid } from "./validation";

export type Attachment = {
  id: string;
  entity_type: AttachmentEntityType;
  entity_id: string;
  original_filename: string;
  storage_path: string;
  category: string;
  mime_type: string;
  file_size: number;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
};

export async function listAttachments(
  entityType: AttachmentEntityType,
  entityId: string,
): Promise<Attachment[]> {
  if (!isUuid(entityId)) return [];
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.entity_type = $1 AND a.entity_id = $2
      ORDER BY a.created_at DESC`,
    [entityType, entityId],
  );
}

export async function getAttachment(id: string): Promise<Attachment | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 LIMIT 1", [id]);
  return rows[0] ?? null;
}

async function entityExists(entityType: AttachmentEntityType, entityId: string): Promise<boolean> {
  const table: Record<AttachmentEntityType, string> = {
    vehicle: "vehicles",
    title_record: "title_records",
    title_transaction: "title_transactions",
    customer_transfer: "customer_transfers",
    expense: "expenses",
  };
  const rows = await query<{ id: string }>(`SELECT id FROM ${table[entityType]} WHERE id = $1 LIMIT 1`, [entityId]);
  return Boolean(rows[0]);
}

export type NewAttachmentInput = {
  entityType: unknown;
  entityId: unknown;
  category: unknown;
  filename: string;
  mimeType: string;
  data: Buffer;
  size: number;
  userId: string;
};

export async function createAttachment(input: NewAttachmentInput): Promise<Attachment> {
  if (!isAttachmentEntityType(input.entityType)) throw new ApiError(400, "Invalid attachment owner.");
  const entityType = input.entityType;
  const entityId = typeof input.entityId === "string" ? input.entityId : "";
  if (!isUuid(entityId)) throw new ApiError(400, "Select a record before uploading.");
  if (!(await entityExists(entityType, entityId))) throw new ApiError(404, "The selected record was not found.");

  const mimeType = input.mimeType || "application/octet-stream";
  if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(mimeType)) {
    throw new ApiError(400, "Unsupported file type. Use PDF, JPG, PNG, HEIC, XLSX, XLS or CSV.");
  }
  if (input.size <= 0) throw new ApiError(400, "The file is empty.");
  if (input.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");

  const category = typeof input.category === "string" && ATTACHMENT_CATEGORIES.values.includes(input.category)
    ? input.category
    : "other";

  const originalFilename = displayFilename(input.filename || "document");
  const pathname = `${attachmentPrefix(entityType, entityId)}${sanitizeFilename(originalFilename)}`;

  let stored: { pathname: string };
  try {
    stored = await putStoredDocument(pathname, input.data, mimeType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("BLOB_READ_WRITE_TOKEN")) {
      throw new ApiError(503, "File storage is not configured on this deployment.");
    }
    console.error("[attachments] storage upload failed", error);
    throw new ApiError(502, "The file could not be uploaded to storage. Try again.");
  }

  const inserted = await query<Attachment>(
    `INSERT INTO attachments
       (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [entityType, entityId, originalFilename, stored.pathname, category, mimeType, input.size, input.userId],
  );

  await recordAuditEvent({
    event_type: "attachment.uploaded",
    actorId: input.userId,
    details: { entityType, entityId, filename: originalFilename, category },
  });

  return inserted[0];
}

export async function deleteAttachment(id: string, actorId: string): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Attachment not found.");
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 LIMIT 1", [id]);
  const attachment = rows[0];
  if (!attachment) throw new ApiError(404, "Attachment not found.");

  try {
    await deleteStoredDocument(attachment.storage_path);
  } catch (error) {
    console.error("[attachments] blob delete failed", attachment.storage_path, error);
    throw new ApiError(502, "Could not delete the stored file. The attachment was not removed; retry to finish.");
  }

  await query("DELETE FROM attachments WHERE id = $1", [id]);
  await recordAuditEvent({
    event_type: "attachment.deleted",
    actorId,
    details: {
      entityType: attachment.entity_type,
      entityId: attachment.entity_id,
      filename: attachment.original_filename,
    },
  });
}
