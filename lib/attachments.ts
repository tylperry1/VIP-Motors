import { randomUUID } from "node:crypto";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { deleteStoredDocument, putStoredDocument } from "./blob";
import {
  ALLOWED_DOCUMENT_TYPES,
  ATTACHMENT_CATEGORIES,
  MAX_DOCUMENT_BYTES,
  RECEIPT_EXTENSIONS,
  RECEIPT_MIME_TYPES,
} from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { query } from "./db";
import { canSupervise } from "./roles";
import {
  attachmentPrefix,
  displayFilename,
  isAttachmentEntityType,
  sanitizeFilename,
  type AttachmentEntityType,
} from "./document-paths";
import { isUuid } from "./validation";
import { accessHas, type AccessContext } from "./access";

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
  document_type?: string | null;
  version?: number | null;
  document_notes?: string | null;
  created_at: string;
};

export async function listAttachments(
  entityType: AttachmentEntityType,
  entityId: string,
): Promise<Attachment[]> {
  if (entityType === "bmv_requirement" || entityType === "bmv_library_form") {
    throw new ApiError(400, "BMV documents are managed from the BMV Document Center.");
  }
  if (!isUuid(entityId)) return [];
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.entity_type = $1 AND a.entity_id = $2 AND a.deleted_at IS NULL
      ORDER BY a.created_at DESC`,
    [entityType, entityId],
  );
}

export async function listAttachmentsForVehicle(vehicleId: string): Promise<Attachment[]> {
  if (!isUuid(vehicleId)) return [];
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.deleted_at IS NULL
        AND ((a.entity_type = 'vehicle' AND a.entity_id = $1)
         OR (a.entity_type = 'title_record' AND a.entity_id IN (
              SELECT id FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL
            ))
         OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
              SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL
            ))
         OR (a.entity_type = 'customer' AND a.entity_id IN (
              SELECT v.customer_id FROM vehicles v WHERE v.id = $1 AND v.customer_id IS NOT NULL
              UNION
              SELECT cv.customer_id FROM customer_vehicles cv WHERE cv.vehicle_id = $1
            )))
      ORDER BY a.created_at DESC`,
    [vehicleId],
  );
}

/** Documents directly on the customer plus files on their linked vehicles, titles, transfers and expenses. */
export async function listAttachmentsForCustomer(customerId: string): Promise<Attachment[]> {
  if (!isUuid(customerId)) return [];
  const associatedVehicles = `
    SELECT v.id FROM vehicles v WHERE v.customer_id = $1 AND v.deleted_at IS NULL
    UNION
    SELECT cv.vehicle_id FROM customer_vehicles cv
    JOIN vehicles v ON v.id = cv.vehicle_id AND v.deleted_at IS NULL
    WHERE cv.customer_id = $1
  `;
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.deleted_at IS NULL
        AND ((a.entity_type = 'customer' AND a.entity_id = $1)
         OR (a.entity_type = 'vehicle' AND a.entity_id IN (${associatedVehicles}))
         OR (a.entity_type = 'title_record' AND a.entity_id IN (
              SELECT t.id FROM title_records t WHERE t.vehicle_id IN (${associatedVehicles}) AND t.deleted_at IS NULL
            ))
         OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
              SELECT t.id FROM title_transactions t WHERE t.vehicle_id IN (${associatedVehicles}) AND t.deleted_at IS NULL
            ))
         OR (a.entity_type = 'customer_transfer' AND a.entity_id IN (
              SELECT ct.id FROM customer_transfers ct
               WHERE ct.deleted_at IS NULL
                 AND (ct.customer_id = $1 OR ct.vehicle_id IN (${associatedVehicles}))
            ))
         OR (a.entity_type = 'expense' AND a.entity_id IN (
              SELECT e.id FROM expenses e
               WHERE e.deleted_at IS NULL
                 AND (e.customer_id = $1 OR e.vehicle_id IN (${associatedVehicles}))
            ))
         OR (a.entity_type = 'deal' AND a.entity_id IN (
              SELECT d.id FROM deals d
               WHERE d.customer_id = $1
                  OR d.vehicle_id IN (${associatedVehicles})
            )))
      ORDER BY a.created_at DESC`,
    [customerId],
  );
}

/** Documents stored directly on a dealer profile. */
export async function listAttachmentsForDealer(dealerId: string): Promise<Attachment[]> {
  if (!isUuid(dealerId)) return [];
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.entity_type = 'dealer' AND a.entity_id = $1 AND a.deleted_at IS NULL
      ORDER BY a.created_at DESC`,
    [dealerId],
  );
}

export async function listAttachmentsForExpenses(expenseIds: string[]): Promise<Attachment[]> {
  const ids = expenseIds.filter(isUuid);
  if (ids.length === 0) return [];
  return query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.entity_type = 'expense' AND a.entity_id = ANY($1::uuid[]) AND a.deleted_at IS NULL
      ORDER BY a.created_at ASC`,
    [ids],
  );
}

export async function getAttachment(id: string): Promise<Attachment | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
  return rows[0] ?? null;
}

/**
 * Parent-record location for an attachment. Files inherit the dealership
 * location of the record they belong to, so a user cannot download or change
 * a file for a record outside their assigned dealership locations.
 */
const ATTACHMENT_PARENT_SQL: Record<string, string> = {
  vehicle:
    "SELECT dealership_location_id AS location_id FROM vehicles WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
  title_record:
    "SELECT v.dealership_location_id AS location_id FROM title_records t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = $1 AND t.deleted_at IS NULL AND v.deleted_at IS NULL LIMIT 1",
  title_transaction:
    "SELECT COALESCE(t.dealership_location_id, v.dealership_location_id) AS location_id FROM title_transactions t LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = $1 AND t.deleted_at IS NULL LIMIT 1",
  title_submission_batch:
    "SELECT v.dealership_location_id AS location_id FROM title_submission_batches b JOIN title_submission_batch_items i ON i.batch_id = b.id JOIN vehicles v ON v.id = i.vehicle_id WHERE b.id = $1 LIMIT 1",
  customer_transfer:
    "SELECT COALESCE(ct.dealership_location_id, v.dealership_location_id) AS location_id FROM customer_transfers ct LEFT JOIN vehicles v ON v.id = ct.vehicle_id WHERE ct.id = $1 AND ct.deleted_at IS NULL LIMIT 1",
  expense:
    "SELECT COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id) AS location_id FROM expenses e LEFT JOIN vehicles v ON v.id = e.vehicle_id LEFT JOIN customers c ON c.id = e.customer_id WHERE e.id = $1 AND e.deleted_at IS NULL LIMIT 1",
  customer:
    "SELECT dealership_location_id AS location_id FROM customers WHERE id = $1 LIMIT 1",
  dealer: "SELECT dealership_location_id AS location_id FROM dealers WHERE id = $1 LIMIT 1",
  deal: "SELECT COALESCE(d.location_id, v.dealership_location_id) AS location_id FROM deals d LEFT JOIN vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL WHERE d.id = $1 LIMIT 1",
};

export async function attachmentParentLocation(
  entityType: AttachmentEntityType,
  entityId: string,
): Promise<{ exists: boolean; locationId: string | null }> {
  if (entityType === "payment") return { exists: true, locationId: null };
  const sql = ATTACHMENT_PARENT_SQL[entityType];
  if (!sql) throw new ApiError(400, "Invalid attachment owner.");
  if (!isUuid(entityId)) return { exists: false, locationId: null };
  const rows = await query<{ location_id: string | null }>(sql, [entityId]);
  if (!rows[0]) return { exists: false, locationId: null };
  return { exists: true, locationId: rows[0].location_id ?? null };
}

/** Throws unless the attachment's parent record is inside the actor's assigned locations. */
export async function assertAttachmentParentAccess(
  entityType: AttachmentEntityType,
  entityId: string,
  access: AccessContext,
  options: { write?: boolean } = {},
): Promise<{ locationId: string | null }> {
  if (entityType === "bmv_requirement" || entityType === "bmv_library_form") {
    throw new ApiError(400, "BMV documents are managed from the BMV Document Center.");
  }
  if (entityType === "payment") return { locationId: null };
  if (entityType === "expense") {
    if (!isUuid(entityId)) throw new ApiError(404, "The selected record was not found.");
    const rows = await query<{
      id: string;
      location_id: string | null;
      employee_id: string | null;
      created_by: string | null;
      status: string;
    }>(
      `SELECT e.id,
              COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id) AS location_id,
              e.employee_id, e.created_by, e.status
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN customers c ON c.id = e.customer_id
        WHERE e.id = $1 AND e.deleted_at IS NULL
        LIMIT 1`,
      [entityId],
    );
    const expense = rows[0];
    if (!expense) throw new ApiError(404, "The selected record was not found.");
    const supervisor =
      canSupervise(access.role) || access.master || accessHas(access, "expenses:approve");
    const isOwner = Boolean(expense.employee_id && expense.employee_id === access.userId);
    if (expense.employee_id) {
      if (!isOwner && !supervisor) throw new ApiError(404, "The selected record was not found.");
      if (isOwner && !supervisor && options.write && ["approved", "rejected", "reimbursed"].includes(expense.status)) {
        throw new ApiError(409, "Receipts for reviewed expenses are locked.");
      }
      if (isOwner) return { locationId: expense.location_id };
    } else if (!supervisor) {
      if (expense.created_by !== access.userId) throw new ApiError(404, "The selected record was not found.");
      if (options.write) return { locationId: expense.location_id };
    }
    if (access.allLocations || accessHas(access, "administration:manage")) return { locationId: expense.location_id };
    if (!expense.location_id || !access.locationIds.includes(expense.location_id)) {
      throw new ApiError(403, "You do not have access to this record.");
    }
    return { locationId: expense.location_id };
  }
  const parent = await attachmentParentLocation(entityType, entityId);
  if (!parent.exists) throw new ApiError(404, "The selected record was not found.");
  if (access.allLocations || accessHas(access, "administration:manage")) return { locationId: parent.locationId };
  // Unassigned records are visible only to users with all-locations access.
  if (!parent.locationId || !access.locationIds.includes(parent.locationId)) {
    throw new ApiError(403, "You do not have access to this record.");
  }
  return { locationId: parent.locationId };
}

/** Uploader, managers and administrators may delete an attachment. */
export function canDeleteAttachment(
  attachment: { uploaded_by: string | null },
  actor: { id: string; role: string },
  access?: AccessContext,
): boolean {
  if (attachment.uploaded_by && attachment.uploaded_by === actor.id) return true;
  if (canSupervise(actor.role)) return true;
  return Boolean(access && (access.master || accessHas(access, "administration:manage")));
}

const EXTENSION_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".csv": "text/csv",
};

export function resolveUploadMime(filename: string, provided: string): string {
  const trimmed = provided.trim().toLowerCase();
  if (trimmed === "image/jpg" || trimmed === "image/pjpeg") return "image/jpeg";
  const ext = `.${
    filename.split(".").pop()?.toLowerCase() ?? ""
  }`;
  const fromName = EXTENSION_MIME[ext];
  // Mobile browsers sometimes send an empty or generic MIME type for HEIC
  // camera-roll files. Use the extension only when the browser did not send a
  // concrete type (or sent the HEIC family alias).
  if (
    (!trimmed || trimmed === "application/octet-stream" || trimmed === "binary/octet-stream") &&
    fromName
  ) {
    return fromName;
  }
  if (trimmed === "image/heif" || trimmed === "image/heic") return fromName ?? trimmed;
  return trimmed || fromName || "application/octet-stream";
}

export function isAllowedReceiptFile(filename: string, mimeType: string): boolean {
  const lower = filename.toLowerCase();
  if (!RECEIPT_EXTENSIONS.some((ext) => lower.endsWith(ext))) return false;
  return (RECEIPT_MIME_TYPES as readonly string[]).includes(mimeType);
}

async function entityExists(entityType: AttachmentEntityType, entityId: string): Promise<boolean> {
  if (entityType === "expense") {
    const rows = await query<{ id: string }>(
      "SELECT id FROM expenses WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [entityId],
    );
    return Boolean(rows[0]);
  }
  if (entityType === "payment") {
    const rows = await query<{ id: string }>(
      "SELECT id FROM employee_payments WHERE id = $1 LIMIT 1",
      [entityId],
    );
    return Boolean(rows[0]);
  }
  const table: Record<Exclude<AttachmentEntityType, "expense" | "payment">, string> = {
    vehicle: "vehicles",
    title_record: "title_records",
    title_transaction: "title_transactions",
    title_submission_batch: "title_submission_batches",
    customer_transfer: "customer_transfers",
    customer: "customers",
    dealer: "dealers",
    deal: "deals",
    bmv_requirement: "bmv_workflow_requirements",
    bmv_library_form: "bmv_library_forms",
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
  actorRole: string;
  documentType?: unknown;
  documentNotes?: unknown;
};

export async function createAttachment(input: NewAttachmentInput): Promise<Attachment> {
  if (!isAttachmentEntityType(input.entityType)) throw new ApiError(400, "Invalid attachment owner.");
  const entityType = input.entityType;
  if (entityType === "bmv_requirement" || entityType === "bmv_library_form") {
    throw new ApiError(400, "BMV documents must be uploaded from the BMV Document Center.");
  }
  if (entityType === "payment" && !canSupervise(input.actorRole)) {
    throw new ApiError(403, "Only managers and administrators can upload payment proof.");
  }
  const entityId = typeof input.entityId === "string" ? input.entityId : "";
  if (!isUuid(entityId)) throw new ApiError(400, "Select a record before uploading.");
  if (!(await entityExists(entityType, entityId))) throw new ApiError(404, "The selected record was not found.");

  const mimeType = resolveUploadMime(input.filename || "document", input.mimeType || "");
  if (entityType === "expense") {
    if (!isAllowedReceiptFile(input.filename || "document", mimeType)) {
      throw new ApiError(400, "Unsupported receipt file type. Use JPG, JPEG, PNG, HEIC or PDF.");
    }
  } else if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(mimeType)) {
    throw new ApiError(400, "Unsupported file type. Use PDF, JPG, PNG, HEIC, XLSX, XLS or CSV.");
  }
  if (input.size <= 0) throw new ApiError(400, "The file is empty.");
  if (input.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");

  const category = typeof input.category === "string" && ATTACHMENT_CATEGORIES.values.includes(input.category)
    ? input.category
    : "other";

  const originalFilename = displayFilename(input.filename || "document");
  const pathname = `${attachmentPrefix(entityType, entityId)}${randomUUID().slice(0, 8)}-${sanitizeFilename(originalFilename)}`;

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

  const allowedDocTypes = [
    "insurance_total_loss_determination", "settlement_letter", "claim_documentation", "original_title",
    "power_of_attorney", "title_assignment", "odometer_disclosure", "bmv_application",
    "supporting_correspondence", "other",
  ];
  const rawDocType = typeof input.documentType === "string" ? input.documentType.trim() : "";
  const documentType = allowedDocTypes.includes(rawDocType) ? rawDocType : null;
  const documentNotes = typeof input.documentNotes === "string" ? input.documentNotes.trim().slice(0, 1000) || null : null;

  // Version increments per document type on the same title transaction.
  let version = 1;
  if (documentType) {
    const versionRows = await query<{ next_version: number }>(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM attachments
        WHERE entity_type = $1 AND entity_id = $2 AND document_type = $3 AND deleted_at IS NULL`,
      [entityType, entityId, documentType],
    );
    version = Number(versionRows[0]?.next_version ?? 1);
  }

  const inserted = await query<Attachment>(
    `INSERT INTO attachments
       (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by,
        document_type, version, document_notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [entityType, entityId, originalFilename, stored.pathname, category, mimeType, input.size, input.userId,
      documentType, version, documentNotes],
  );

  if (entityType === "title_transaction" && documentType) {
    const insuranceRows = await query<{ id: string; vehicle_id: string }>(
      "SELECT id, vehicle_id FROM insurance_total_loss_details WHERE title_transaction_id = $1 LIMIT 1",
      [entityId],
    );
    if (insuranceRows[0]) {
      await query(
        `INSERT INTO insurance_activity (insurance_detail_id, vehicle_id, title_transaction_id, event_type, description, actor_id)
         VALUES ($1,$2,$3,'document_uploaded',$4,$5)`,
        [insuranceRows[0].id, insuranceRows[0].vehicle_id, entityId, `Document uploaded: ${originalFilename} (${documentType}, v${version}).`, input.userId],
      ).catch(() => undefined);
    }
  }

  await recordAuditEvent({
    event_type: "attachment.uploaded",
    actorId: input.userId,
    details: { entityType, entityId, filename: originalFilename, category, documentType, version },
  });

  if (entityType === "customer") {
    await logCustomerActivity({
      customerId: entityId,
      actorId: input.userId,
      activityType: "document.uploaded",
      description: `Document uploaded: ${originalFilename}.`,
      metadata: { attachmentId: inserted[0].id, category },
    });
  } else if (entityType === "vehicle") {
    const owner = await query<{ customer_id: string | null }>("SELECT customer_id FROM vehicles WHERE id = $1", [entityId]);
    if (owner[0]?.customer_id) {
      await logCustomerActivity({
        customerId: owner[0].customer_id,
        actorId: input.userId,
        activityType: "document.uploaded",
        description: `Vehicle document uploaded: ${originalFilename}.`,
        metadata: { attachmentId: inserted[0].id, vehicleId: entityId, category },
      });
    }
  }

  return inserted[0];
}

export type UpdateAttachmentInput = {
  category?: unknown;
  documentNotes?: unknown;
  filename?: string;
  mimeType?: string;
  data?: Buffer;
  size?: number;
  userId: string;
};

/** Updates attachment metadata and optionally replaces the stored file in place. */
export async function updateAttachment(id: string, input: UpdateAttachmentInput): Promise<Attachment> {
  if (!isUuid(id)) throw new ApiError(404, "Attachment not found.");
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
  const current = rows[0];
  if (!current) throw new ApiError(404, "Attachment not found.");

  const category =
    typeof input.category === "string" && ATTACHMENT_CATEGORIES.values.includes(input.category)
      ? input.category
      : current.category;
  const documentNotes =
    input.documentNotes === undefined
      ? current.document_notes ?? null
      : typeof input.documentNotes === "string"
        ? input.documentNotes.trim().slice(0, 1000) || null
        : null;

  let storedPath = current.storage_path;
  let originalFilename = current.original_filename;
  let mimeType = current.mime_type;
  let fileSize = Number(current.file_size);
  let version = Number(current.version ?? 1);
  let replaced = false;

  if (input.data && input.size && input.size > 0) {
    if (input.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
    const candidateName = displayFilename(input.filename || current.original_filename);
    const candidateMime = resolveUploadMime(candidateName, input.mimeType || "");
    if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(candidateMime)) {
      throw new ApiError(400, "Unsupported file type. Use PDF, JPG, PNG, HEIC, XLSX, XLS or CSV.");
    }
    const pathname = `${attachmentPrefix(current.entity_type, current.entity_id)}${id}-${randomUUID().slice(0, 8)}-${sanitizeFilename(candidateName)}`;
    let stored: { pathname: string };
    try {
      stored = await putStoredDocument(pathname, input.data, candidateMime);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("BLOB_READ_WRITE_TOKEN")) {
        throw new ApiError(503, "File storage is not configured on this deployment.");
      }
      console.error("[attachments] storage upload failed", error);
      throw new ApiError(502, "The file could not be uploaded to storage. Try again.");
    }
    storedPath = stored.pathname;
    originalFilename = candidateName;
    mimeType = candidateMime;
    fileSize = input.size;
    version += 1;
    replaced = true;
  }

  let updated: Attachment[];
  try {
    updated = await query<Attachment>(
      `UPDATE attachments
          SET category = $2, document_notes = $3, storage_path = $4, original_filename = $5,
              mime_type = $6, file_size = $7, version = $8,
              uploaded_by = CASE WHEN $10 THEN $9 ELSE uploaded_by END
        WHERE id = $1
        RETURNING *`,
      [id, category, documentNotes, storedPath, originalFilename, mimeType, fileSize, version, input.userId, replaced],
    );
  } catch (error) {
    if (replaced && storedPath !== current.storage_path) {
      await deleteStoredDocument(storedPath).catch(() => undefined);
    }
    throw error;
  }
  if (replaced && current.storage_path !== storedPath) {
    await deleteStoredDocument(current.storage_path).catch(() => undefined);
  }
  await recordAuditEvent({
    event_type: replaced ? "attachment.replaced" : "attachment.updated",
    actorId: input.userId,
    details: { attachmentId: id, entityType: current.entity_type, entityId: current.entity_id, category, version },
  });
  if (current.entity_type === "customer") {
    await logCustomerActivity({
      customerId: current.entity_id,
      actorId: input.userId,
      activityType: replaced ? "document.replaced" : "document.updated",
      description: replaced
        ? `Document replaced: ${originalFilename}.`
        : `Document details updated: ${originalFilename}.`,
      metadata: { attachmentId: id, category, version },
    });
  } else if (current.entity_type === "vehicle") {
    const owner = await query<{ customer_id: string | null }>("SELECT customer_id FROM vehicles WHERE id = $1", [current.entity_id]);
    if (owner[0]?.customer_id) {
      await logCustomerActivity({
        customerId: owner[0].customer_id,
        actorId: input.userId,
        activityType: replaced ? "document.replaced" : "document.updated",
        description: replaced
          ? `Vehicle document replaced: ${originalFilename}.`
          : `Vehicle document details updated: ${originalFilename}.`,
        metadata: { attachmentId: id, vehicleId: current.entity_id, category, version },
      });
    }
  }
  return updated[0];
}

export async function deleteAttachment(id: string, actorId: string): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Attachment not found.");
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
  const attachment = rows[0];
  if (!attachment) throw new ApiError(404, "Attachment not found.");
  if (attachment.entity_type === "bmv_requirement" || attachment.entity_type === "bmv_library_form") {
    throw new ApiError(400, "BMV documents must be managed from the BMV Document Center.");
  }
  if (attachment.entity_type === "payment") {
    throw new ApiError(409, "Payment proof files cannot be deleted directly. Correct or void the payment record instead.");
  }

  if (attachment.entity_type === "expense") {
    const locked = await query<{ id: string }>(
      `SELECT r.id
         FROM attachments a
         JOIN expenses e ON e.id = a.entity_id
         JOIN weekly_report_revisions r
           ON r.week_start <= e.expense_date AND r.week_end >= e.expense_date
        WHERE a.id = $1 AND a.entity_type = 'expense' AND a.deleted_at IS NULL
        LIMIT 1`,
      [id],
    );
    if (locked[0]) {
      throw new ApiError(
        409,
        "This receipt belongs to a submitted weekly report and must stay on file. Submit a correction instead.",
      );
    }
  }

  // Recoverable archive: keep the row and stored file so an administrator can
  // restore it from Recently Deleted. Permanent purge deletes the stored file.
  await query("UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL", [
    id,
    actorId,
  ]);
  await recordAuditEvent({
    event_type: "attachment.deleted",
    actorId,
    details: {
      entityType: attachment.entity_type,
      entityId: attachment.entity_id,
      filename: attachment.original_filename,
      recoverable: true,
    },
  });
}
