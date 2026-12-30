import { createHash, randomUUID } from "node:crypto";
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
  vehicle_id?: string | null;
  parent_attachment_id?: string | null;
  superseded_at?: string | null;
  superseded_by_attachment_id?: string | null;
  replaced_at?: string | null;
  replaced_by?: string | null;
  content_sha256?: string | null;
  created_at: string;
};

export type AttachmentTransactionLink = {
  id: string;
  title_transaction_id: string;
  transaction_type: string | null;
  transaction_date: string | null;
  linked_at: string;
  unlinked_at: string | null;
};

export type VehicleDocument = Attachment & {
  linked_transactions: AttachmentTransactionLink[];
  status: "current" | "replaced";
  is_current_original_title: boolean;
};

export type AttachmentHistoryEntry = {
  id: string;
  attachment_id: string;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

export type VehicleDocumentLibrary = {
  documents: VehicleDocument[];
  current_original_title: VehicleDocument | null;
  original_title_history: VehicleDocument[];
  latest_document: VehicleDocument | null;
  total_current: number;
  attention: string[];
};

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

const DOCUMENT_TYPE_VALUES = [
  "insurance_total_loss_determination",
  "settlement_letter",
  "claim_documentation",
  "title_assignment",
  "supporting_correspondence",
  "title_scan",
  "charge_off_document",
  ...ATTACHMENT_CATEGORIES.values,
];

export async function recordAttachmentHistory(
  attachmentId: string,
  action: string,
  actorId: string | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  const actorRows = actorId
    ? await query<{ name: string | null }>("SELECT name FROM users WHERE id = $1 LIMIT 1", [actorId]).catch(() => [])
    : [];
  await query(
    `INSERT INTO public.attachment_history (attachment_id, action, actor_id, actor_name, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [attachmentId, action, actorId, actorRows[0]?.name ?? null, JSON.stringify(details)],
  ).catch((error: unknown) => {
    console.error("[attachments] history write failed", attachmentId, action, error);
  });
}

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
        AND (a.vehicle_id = $1
         OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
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
            ))
         OR (a.entity_type = 'expense' AND a.entity_id IN (
              SELECT e.id FROM expenses e
               WHERE e.deleted_at IS NULL
                 AND (e.vehicle_id = $1
                   OR e.title_transaction_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)
                   OR e.deal_id IN (SELECT id FROM deals WHERE vehicle_id = $1))
            ))
         OR (a.entity_type = 'charge_off' AND a.entity_id IN (
              SELECT co.id FROM charge_offs co WHERE co.vehicle_id = $1
            )))
      ORDER BY a.created_at DESC`,
    [vehicleId],
  );
}

/** One central library for a vehicle: direct files, title-transaction files, linked files and original-title history. */
export async function listVehicleDocumentLibrary(vehicleId: string): Promise<VehicleDocumentLibrary> {
  if (!isUuid(vehicleId)) {
    return { documents: [], current_original_title: null, original_title_history: [], latest_document: null, total_current: 0, attention: [] };
  }
  const rows = await query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.deleted_at IS NULL
        AND (a.vehicle_id = $1
         OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
         OR (a.entity_type = 'title_record' AND a.entity_id IN (
              SELECT id FROM title_records WHERE vehicle_id = $1
            ))
         OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
              SELECT id FROM title_transactions WHERE vehicle_id = $1
            ))
         OR (a.entity_type = 'expense' AND a.entity_id IN (
              SELECT e.id FROM expenses e
               WHERE e.deleted_at IS NULL
                 AND (e.vehicle_id = $1
                   OR e.title_transaction_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1)
                   OR e.deal_id IN (SELECT id FROM deals WHERE vehicle_id = $1))
            ))
         OR (a.entity_type = 'charge_off' AND a.entity_id IN (
              SELECT co.id FROM charge_offs co WHERE co.vehicle_id = $1
            )))
      ORDER BY a.created_at DESC`,
    [vehicleId],
  );
  const ids = rows.map((row) => row.id);
  const linkRows = ids.length > 0
    ? await query<{
        id: string;
        attachment_id: string;
        title_transaction_id: string;
        transaction_type: string | null;
        transaction_date: string | null;
        linked_at: string;
        unlinked_at: string | null;
      }>(
        `SELECT l.id, l.attachment_id, l.title_transaction_id,
                t.transaction_type, t.transaction_date::text AS transaction_date,
                l.linked_at, l.unlinked_at
           FROM attachment_transaction_links l
           LEFT JOIN title_transactions t ON t.id = l.title_transaction_id
          WHERE l.attachment_id = ANY($1::uuid[])
          ORDER BY l.linked_at DESC`,
        [ids],
      ).catch(() => [])
    : [];
  const linksByAttachment = new Map<string, AttachmentTransactionLink[]>();
  for (const link of linkRows) {
    if (link.unlinked_at) continue;
    const list = linksByAttachment.get(link.attachment_id) ?? [];
    list.push({
      id: link.id,
      title_transaction_id: link.title_transaction_id,
      transaction_type: link.transaction_type,
      transaction_date: link.transaction_date,
      linked_at: link.linked_at,
      unlinked_at: link.unlinked_at,
    });
    linksByAttachment.set(link.attachment_id, list);
  }
  const docs: VehicleDocument[] = rows.map((row) => {
    const original = row.category === "original_title" || row.document_type === "original_title" || row.category === "title" || row.category === "title_document";
    return {
      ...row,
      linked_transactions: linksByAttachment.get(row.id) ?? [],
      status: row.superseded_at ? "replaced" : "current",
      is_current_original_title: original && !row.superseded_at,
    };
  });
  const originalTitleHistory = docs
    .filter((doc) => doc.category === "original_title" || doc.document_type === "original_title" || doc.category === "title" || doc.category === "title_document")
    .sort((a, b) => Number(b.version ?? 1) - Number(a.version ?? 1) || Date.parse(b.created_at) - Date.parse(a.created_at));
  const currentOriginal = originalTitleHistory.find((doc) => !doc.superseded_at) ?? null;
  const activeDocs = docs.filter((doc) => !doc.superseded_at);
  const attention: string[] = [];
  if (!currentOriginal) attention.push("Original title document has not been uploaded.");
  return {
    documents: docs,
    current_original_title: currentOriginal,
    original_title_history: originalTitleHistory,
    latest_document: activeDocs[0] ?? null,
    total_current: activeDocs.length,
    attention,
  };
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
            ))
         OR (a.entity_type = 'charge_off' AND a.entity_id IN (
              SELECT co.id FROM charge_offs co
               WHERE co.customer_id = $1 OR co.vehicle_id IN (${associatedVehicles})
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
  contact: "SELECT dealership_location_id AS location_id FROM contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1",
  bmv_office: "SELECT NULL::uuid AS location_id FROM bmv_locations WHERE id = $1 LIMIT 1",
  location: "SELECT id AS location_id FROM locations WHERE id = $1 LIMIT 1",
  deal: "SELECT COALESCE(d.location_id, v.dealership_location_id) AS location_id FROM deals d LEFT JOIN vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL WHERE d.id = $1 LIMIT 1",
  charge_off: "SELECT COALESCE(co.dealership_location_id, v.dealership_location_id, c.dealership_location_id) AS location_id FROM charge_offs co LEFT JOIN vehicles v ON v.id = co.vehicle_id LEFT JOIN customers c ON c.id = co.customer_id WHERE co.id = $1 LIMIT 1",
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
    charge_off: "charge_offs",
    contact: "contacts",
    bmv_office: "bmv_locations",
    location: "locations",
    bmv_requirement: "bmv_workflow_requirements",
    bmv_library_form: "bmv_library_forms",
  };
  const rows = await query<{ id: string }>(`SELECT id FROM ${table[entityType]} WHERE id = $1 LIMIT 1`, [entityId]);
  return Boolean(rows[0]);
}

async function resolveAttachmentVehicleId(entityType: AttachmentEntityType, entityId: string): Promise<string | null> {
  if (entityType === "vehicle") return entityId;
  if (entityType === "title_record") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM title_records WHERE id = $1 LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  if (entityType === "title_transaction") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM title_transactions WHERE id = $1 LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  if (entityType === "customer_transfer") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM customer_transfers WHERE id = $1 LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  if (entityType === "deal") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM deals WHERE id = $1 LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  if (entityType === "expense") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM expenses WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  if (entityType === "charge_off") {
    const rows = await query<{ vehicle_id: string | null }>("SELECT vehicle_id FROM charge_offs WHERE id = $1 LIMIT 1", [entityId]);
    return rows[0]?.vehicle_id ?? null;
  }
  return null;
}

export function isOriginalTitleAttachment(attachment: { category?: string | null; document_type?: string | null }): boolean {
  return attachment.category === "original_title" || attachment.document_type === "original_title" || attachment.category === "title" || attachment.category === "title_document";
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

  const requestedCategory = typeof input.category === "string" && ATTACHMENT_CATEGORIES.values.includes(input.category)
    ? input.category
    : "other";
  const category = requestedCategory;
  const rawDocumentType = typeof input.documentType === "string" ? input.documentType.trim() : "";
  const isOriginalTitle =
    category === "original_title" ||
    category === "title" ||
    category === "title_document" ||
    rawDocumentType === "original_title" ||
    rawDocumentType === "title" ||
    rawDocumentType === "title_document";
  const finalCategory = isOriginalTitle ? "original_title" : category;

  const originalFilename = displayFilename(input.filename || "document");
  const digest = sha256Hex(input.data);
  const vehicleId = await resolveAttachmentVehicleId(entityType, entityId);
  const parentLocation = await attachmentParentLocation(entityType, entityId);

  // The same original title file is reused instead of creating a duplicate version.
  if (isOriginalTitle && vehicleId) {
    const existingRows = await query<Attachment>(
      `SELECT * FROM attachments
        WHERE vehicle_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL
          AND content_sha256 = $2
          AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))
        ORDER BY created_at DESC LIMIT 1`,
      [vehicleId, digest],
    );
    const existing = existingRows[0];
    if (existing) {
      if (entityType === "title_transaction" && !(existing.entity_type === "title_transaction" && existing.entity_id === entityId)) {
        await linkAttachmentToTransaction(existing.id, entityId, input.userId);
      }
      return existing;
    }
  }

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

  const documentType = isOriginalTitle
    ? "original_title"
    : DOCUMENT_TYPE_VALUES.includes(rawDocumentType)
      ? rawDocumentType
      : null;
  const documentNotes = typeof input.documentNotes === "string" ? input.documentNotes.trim().slice(0, 1000) || null : null;

  // Original titles get a vehicle-level version chain. Older versions stay intact.
  let version = 1;
  let parentAttachmentId: string | null = null;
  let parentVersion: number | null = null;
  let supersedeId: string | null = null;
  if (isOriginalTitle && vehicleId) {
    const currentRows = await query<{ id: string; version: number | null }>(
      `SELECT id, version FROM attachments
        WHERE vehicle_id = $1 AND deleted_at IS NULL
          AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))
        ORDER BY (superseded_at IS NULL) DESC, COALESCE(version, 1) DESC, created_at DESC
        LIMIT 1`,
      [vehicleId],
    );
    if (currentRows[0]) {
      parentAttachmentId = currentRows[0].id;
      parentVersion = Number(currentRows[0].version ?? 1);
      const maxRows = await query<{ max_version: number }>(
        `SELECT COALESCE(MAX(version), 0) AS max_version FROM attachments
          WHERE vehicle_id = $1 AND deleted_at IS NULL
            AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))`,
        [vehicleId],
      );
      version = Number(maxRows[0]?.max_version ?? 0) + 1;
      if (!currentRows[0] || currentRows[0].version === null) version = Math.max(version, 2);
      const activeCurrent = await query<{ id: string }>(
        `SELECT id FROM attachments
          WHERE vehicle_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL
            AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))
          ORDER BY created_at DESC LIMIT 1`,
        [vehicleId],
      );
      supersedeId = activeCurrent[0]?.id ?? null;
    }
  } else if (documentType) {
    // Version increments per document type on the same record.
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
        document_type, version, document_notes, vehicle_id, parent_attachment_id, content_sha256, dealership_location_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [entityType, entityId, originalFilename, stored.pathname, finalCategory, mimeType, input.size, input.userId,
      documentType, version, documentNotes, vehicleId, parentAttachmentId, digest, parentLocation.locationId],
  );

  if (isOriginalTitle && supersedeId && supersedeId !== inserted[0].id) {
    await query(
      `UPDATE attachments
          SET superseded_at = now(), superseded_by_attachment_id = $2, replaced_at = now(), replaced_by = $3
        WHERE id = $1 AND deleted_at IS NULL AND superseded_at IS NULL`,
      [supersedeId, inserted[0].id, input.userId],
    );
    await recordAttachmentHistory(supersedeId, "replaced", input.userId, {
      replacementAttachmentId: inserted[0].id,
      previousVersion: parentVersion ?? Math.max(1, Number(inserted[0].version ?? 2) - 1),
      replacementVersion: inserted[0].version,
    });
  } else if (isOriginalTitle && parentAttachmentId) {
    await query(
      `UPDATE attachments
          SET superseded_at = now(), superseded_by_attachment_id = $2, replaced_at = now(), replaced_by = $3
        WHERE id = $1 AND deleted_at IS NULL AND superseded_at IS NULL`,
      [parentAttachmentId, inserted[0].id, input.userId],
    );
  }

  await recordAttachmentHistory(inserted[0].id, supersedeId ? "replacement_uploaded" : "uploaded", input.userId, {
    filename: originalFilename,
    category: finalCategory,
    documentType,
    version,
    vehicleId,
    ...(supersedeId ? { replacedAttachmentId: supersedeId } : {}),
  });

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

  // Replacing an original title must preserve the previous version and its file.
  if (input.data && input.size && input.size > 0 && isOriginalTitleAttachment(current)) {
    return replaceAttachmentVersion(id, {
      data: input.data,
      size: input.size,
      filename: input.filename || current.original_filename,
      mimeType: input.mimeType || current.mime_type,
      category: input.category,
      documentNotes: input.documentNotes,
      userId: input.userId,
    });
  }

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
  if (category === "original_title" && updated[0].document_type !== "original_title") {
    await query("UPDATE attachments SET document_type = 'original_title' WHERE id = $1", [id]).catch(() => undefined);
  }
  const metadataChanges: Record<string, unknown> = {};
  if (category !== current.category) metadataChanges.category = { from: current.category, to: category };
  if (documentNotes !== (current.document_notes ?? null)) metadataChanges.notes = { from: current.document_notes ?? null, to: documentNotes };
  if (originalFilename !== current.original_filename) metadataChanges.filename = { from: current.original_filename, to: originalFilename };
  if (replaced) metadataChanges.replaced = true;
  await recordAttachmentHistory(id, replaced ? "replaced" : "updated", input.userId, metadataChanges);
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

/**
 * Creates a new versioned document row and supersedes the old row. The previous
 * stored file and row are never deleted, so original-title history stays intact.
 */
export async function replaceAttachmentVersion(
  id: string,
  input: {
    data: Buffer;
    size: number;
    filename: string;
    mimeType: string;
    category?: unknown;
    documentNotes?: unknown;
    userId: string;
  },
): Promise<Attachment> {
  if (!isUuid(id)) throw new ApiError(404, "Attachment not found.");
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
  const current = rows[0];
  if (!current) throw new ApiError(404, "Attachment not found.");
  if (isOriginalTitleAttachment(current) && current.superseded_at) {
    throw new ApiError(409, "This is a previous version. Replace the current original title instead.");
  }
  const vehicleId = current.vehicle_id ?? (await resolveAttachmentVehicleId(current.entity_type, current.entity_id));
  if (!vehicleId) throw new ApiError(400, "Link this document to a vehicle before replacing it.");
  if (input.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  const originalFilename = displayFilename(input.filename || current.original_filename);
  const mimeType = resolveUploadMime(originalFilename, input.mimeType || "");
  if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(mimeType)) {
    throw new ApiError(400, "Unsupported file type. Use PDF, JPG, PNG, HEIC, XLSX, XLS or CSV.");
  }
  const isOriginal = isOriginalTitleAttachment(current);
  const category = isOriginal
    ? "original_title"
    : typeof input.category === "string" && ATTACHMENT_CATEGORIES.values.includes(input.category)
      ? input.category
      : current.category;
  const documentType = isOriginal ? "original_title" : current.document_type ?? null;
  const maxRows = await query<{ max_version: number }>(
    `SELECT COALESCE(MAX(version), 0) AS max_version FROM attachments
      WHERE vehicle_id = $1 AND deleted_at IS NULL
        AND (category = 'original_title' OR document_type = 'original_title' OR id = $2)`,
    [vehicleId, id],
  );
  const version = Math.max(Number(maxRows[0]?.max_version ?? current.version ?? 1)) + 1;
  const pathname = `${attachmentPrefix(current.entity_type, current.entity_id)}${randomUUID().slice(0, 8)}-${sanitizeFilename(originalFilename)}`;
  let stored: { pathname: string };
  try {
    stored = await putStoredDocument(pathname, input.data, mimeType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("BLOB_READ_WRITE_TOKEN")) throw new ApiError(503, "File storage is not configured on this deployment.");
    console.error("[attachments] storage upload failed", error);
    throw new ApiError(502, "The file could not be uploaded to storage. Try again.");
  }
  const documentNotes =
    input.documentNotes === undefined
      ? current.document_notes ?? null
      : typeof input.documentNotes === "string"
        ? input.documentNotes.trim().slice(0, 1000) || null
        : null;
  const inserted = await query<Attachment>(
    `INSERT INTO attachments
       (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by,
        document_type, version, document_notes, vehicle_id, parent_attachment_id, content_sha256)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [current.entity_type, current.entity_id, originalFilename, stored.pathname, category, mimeType, input.size,
      input.userId, documentType, version, documentNotes, vehicleId, id, sha256Hex(input.data)],
  );
  await query(
    `UPDATE attachments
        SET superseded_at = now(), superseded_by_attachment_id = $2, replaced_at = now(), replaced_by = $3
      WHERE id = $1 AND deleted_at IS NULL AND superseded_at IS NULL`,
    [id, inserted[0].id, input.userId],
  );
  // Carry explicit transaction links to the new current version without copying the file.
  const links = await query<{ title_transaction_id: string }>(
    "SELECT title_transaction_id FROM attachment_transaction_links WHERE attachment_id = $1 AND unlinked_at IS NULL",
    [id],
  ).catch(() => []);
  for (const link of links) {
    await query(
      `INSERT INTO attachment_transaction_links (attachment_id, title_transaction_id, linked_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (attachment_id, title_transaction_id)
       DO UPDATE SET unlinked_at = NULL, unlinked_by = NULL, linked_at = now(), linked_by = EXCLUDED.linked_by`,
      [inserted[0].id, link.title_transaction_id, input.userId],
    ).catch(() => undefined);
  }
  await recordAttachmentHistory(id, "replaced", input.userId, {
    replacementAttachmentId: inserted[0].id,
    previousVersion: Number(current.version ?? 1),
    replacementVersion: version,
  });
  await recordAttachmentHistory(inserted[0].id, "replacement_uploaded", input.userId, {
    filename: originalFilename,
    category,
    documentType,
    version,
    replacedAttachmentId: id,
    vehicleId,
  });
  await recordAuditEvent({
    event_type: "attachment.replaced",
    actorId: input.userId,
    details: { attachmentId: id, replacementAttachmentId: inserted[0].id, entityType: current.entity_type, entityId: current.entity_id, version },
  });
  return inserted[0];
}

export async function linkAttachmentToTransaction(
  attachmentId: string,
  titleTransactionId: string,
  userId: string,
): Promise<{ linked: boolean; alreadyDirect: boolean }> {
  if (!isUuid(attachmentId) || !isUuid(titleTransactionId)) throw new ApiError(404, "Document or transaction not found.");
  const attachmentRows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [attachmentId]);
  const attachment = attachmentRows[0];
  if (!attachment) throw new ApiError(404, "Document not found.");
  const txRows = await query<{ id: string; vehicle_id: string; transaction_type: string | null }>(
    "SELECT id, vehicle_id, transaction_type FROM title_transactions WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
    [titleTransactionId],
  );
  const tx = txRows[0];
  if (!tx) throw new ApiError(404, "Title transaction not found.");
  if (attachment.entity_type === "title_transaction" && attachment.entity_id === titleTransactionId) {
    return { linked: true, alreadyDirect: true };
  }
  if (attachment.vehicle_id && tx.vehicle_id && attachment.vehicle_id !== tx.vehicle_id) {
    throw new ApiError(409, "This document belongs to a different vehicle.");
  }
  await query(
    `INSERT INTO attachment_transaction_links (attachment_id, title_transaction_id, linked_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (attachment_id, title_transaction_id)
     DO UPDATE SET unlinked_at = NULL, unlinked_by = NULL, linked_at = now(), linked_by = EXCLUDED.linked_by`,
    [attachmentId, titleTransactionId, userId],
  );
  await recordAttachmentHistory(attachmentId, "transaction_linked", userId, {
    titleTransactionId,
    transactionType: tx.transaction_type,
  });
  return { linked: true, alreadyDirect: false };
}

export async function unlinkAttachmentFromTransaction(
  attachmentId: string,
  titleTransactionId: string,
  userId: string,
): Promise<{ unlinked: boolean; keptInVehicleLibrary: boolean }> {
  if (!isUuid(attachmentId) || !isUuid(titleTransactionId)) throw new ApiError(404, "Document or transaction not found.");
  const rows = await query<Attachment>("SELECT * FROM attachments WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [attachmentId]);
  const attachment = rows[0];
  if (!attachment) throw new ApiError(404, "Document not found.");
  if (attachment.entity_type === "title_transaction" && attachment.entity_id === titleTransactionId) {
    if (!attachment.vehicle_id) throw new ApiError(409, "This document has no vehicle library association to keep.");
    await query(
      "UPDATE attachments SET entity_type = 'vehicle', entity_id = $2 WHERE id = $1",
      [attachmentId, attachment.vehicle_id],
    );
    await recordAttachmentHistory(attachmentId, "transaction_unlinked", userId, {
      titleTransactionId,
      keptInVehicleLibrary: true,
      movedTo: `vehicle:${attachment.vehicle_id}`,
    });
    return { unlinked: true, keptInVehicleLibrary: true };
  }
  const linkRows = await query<{ id: string }>(
    "SELECT id FROM attachment_transaction_links WHERE attachment_id = $1 AND title_transaction_id = $2 AND unlinked_at IS NULL LIMIT 1",
    [attachmentId, titleTransactionId],
  );
  if (!linkRows[0]) throw new ApiError(404, "This document is not linked to that transaction.");
  await query(
    "UPDATE attachment_transaction_links SET unlinked_at = now(), unlinked_by = $3 WHERE attachment_id = $1 AND title_transaction_id = $2 AND unlinked_at IS NULL",
    [attachmentId, titleTransactionId, userId],
  );
  await recordAttachmentHistory(attachmentId, "transaction_unlinked", userId, {
    titleTransactionId,
    keptInVehicleLibrary: Boolean(attachment.vehicle_id),
  });
  return { unlinked: true, keptInVehicleLibrary: Boolean(attachment.vehicle_id) };
}

export async function getAttachmentDetails(id: string): Promise<{
  attachment: Attachment;
  history: AttachmentHistoryEntry[];
  linked_transactions: AttachmentTransactionLink[];
  is_current_original_title: boolean;
  has_replacement_versions: boolean;
  has_previous_versions: boolean;
} | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Attachment>(
    `SELECT a.*, u.name AS uploaded_by_name FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.id = $1 AND a.deleted_at IS NULL LIMIT 1`,
    [id],
  );
  const attachment = rows[0];
  if (!attachment) return null;
  const [history, links, replacementRows, previousRows] = await Promise.all([
    query<AttachmentHistoryEntry>(
      "SELECT * FROM attachment_history WHERE attachment_id = $1 ORDER BY created_at DESC",
      [id],
    ).catch(() => []),
    query<AttachmentTransactionLink>(
      `SELECT l.id, l.title_transaction_id, t.transaction_type, t.transaction_date::text AS transaction_date,
              l.linked_at, l.unlinked_at
         FROM attachment_transaction_links l
         LEFT JOIN title_transactions t ON t.id = l.title_transaction_id
        WHERE l.attachment_id = $1 AND l.unlinked_at IS NULL
        ORDER BY l.linked_at DESC`,
      [id],
    ).catch(() => []),
    query<{ count: number }>("SELECT COUNT(*)::int AS count FROM attachments WHERE parent_attachment_id = $1 AND deleted_at IS NULL", [id]).catch(() => [{ count: 0 }]),
    query<{ count: number }>("SELECT COUNT(*)::int AS count FROM attachments WHERE superseded_by_attachment_id = $1 AND deleted_at IS NULL", [id]).catch(() => [{ count: 0 }]),
  ]);
  const isOriginal = isOriginalTitleAttachment(attachment);
  return {
    attachment,
    history,
    linked_transactions: links,
    is_current_original_title: isOriginal && !attachment.superseded_at,
    has_replacement_versions: Number(replacementRows[0]?.count ?? 0) > 0,
    has_previous_versions: Number(previousRows[0]?.count ?? 0) > 0 || Boolean(attachment.parent_attachment_id),
  };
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
  await recordAttachmentHistory(id, "archived", actorId, {
    filename: attachment.original_filename,
    entityType: attachment.entity_type,
    entityId: attachment.entity_id,
    recoverable: true,
  });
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
