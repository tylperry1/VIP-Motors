import { createHash } from "node:crypto";
import { ApiError } from "./api";
import { createAttachment, linkAttachmentToTransaction, resolveUploadMime, type Attachment } from "./attachments";
import { query } from "./db";
import { ALLOWED_DOCUMENT_TYPES } from "./constants";
import { isUuid } from "./validation";
import type { TitleScanPage } from "./title-scan";

export type SaveTitleScanFile = { name: string; mimeType: string; buffer: Buffer };

export type SaveTitleScanInput = {
  files: SaveTitleScanFile[];
  entityType: "vehicle" | "title_record";
  entityId: string;
  vehicleId: string;
  transactionId: string | null;
  confirmed: boolean;
  fields: Record<string, unknown>;
  originalFields: Record<string, unknown>;
  fieldStatus: Record<string, unknown>;
  pages: TitleScanPage[];
  pageCount: number;
  titleCount: number;
  selectedTitleIndex: number;
  sourceKind: "pdf" | "image" | "mixed";
  userId: string;
  actorRole: string;
};

export type SavedScanAttachment = {
  attachment_id: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  reused: boolean;
  metadata_id: string | null;
  pdf_or_image: "pdf" | "image";
};

export type SaveTitleScanResult = {
  attachments: SavedScanAttachment[];
  metadata_id: string | null;
  linked_transaction_id: string | null;
  reused: boolean;
};

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function cleanPagesForMetadata(pages: TitleScanPage[]): Array<Record<string, unknown>> {
  // Preview images are intentionally not stored: metadata stays small and the original file is the source of truth.
  return pages.slice(0, 60).map((page) => ({
    index: page.index,
    file_name: page.file_name,
    source: page.source,
    confidence: page.confidence,
    blank: page.blank,
    duplicate_of: page.duplicate_of,
    extraction_note: page.extraction_note,
    text: page.text.slice(0, 4000),
  }));
}

function cleanFieldsForMetadata(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (value === undefined) continue;
    if (typeof value === "string") out[key] = value.slice(0, 4000);
    else if (Array.isArray(value)) out[key] = value.slice(0, 40).map((item) => (typeof item === "string" ? item.slice(0, 400) : item));
    else if (value && typeof value === "object") out[key] = cleanFieldsForMetadata(value as Record<string, unknown>);
    else out[key] = value;
  }
  return out;
}

/**
 * Saves the original scan file in the vehicle document library and stores the
 * confirmed extracted metadata in a separate table. Existing vehicle and title
 * record fields are never updated here. The same file (same SHA-256) is reused
 * instead of creating duplicate document records.
 */
export async function saveTitleScanDocument(input: SaveTitleScanInput): Promise<SaveTitleScanResult> {
  if (!input.confirmed) {
    throw new ApiError(400, "Review and confirm the extracted title information before saving.");
  }
  if (input.files.length === 0) throw new ApiError(400, "The original title file is missing. Scan the file again.");
  if (!isUuid(input.entityId) || !isUuid(input.vehicleId)) throw new ApiError(400, "Select a vehicle or title record before saving.");
  if (input.transactionId && !isUuid(input.transactionId)) throw new ApiError(400, "Select a valid title transaction.");

  // Resolve the real vehicle id from the entity so a title_record match always
  // saves the file into that vehicle's document library.
  let vehicleId = input.vehicleId;
  if (input.entityType === "title_record") {
    const rows = await query<{ vehicle_id: string }>(
      "SELECT vehicle_id FROM title_records WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [input.entityId],
    );
    if (!rows[0]) throw new ApiError(404, "The selected title record was not found.");
    if (rows[0].vehicle_id !== input.vehicleId) {
      throw new ApiError(409, "The selected title record belongs to a different vehicle.");
    }
    vehicleId = rows[0].vehicle_id;
  } else {
    const rows = await query<{ id: string }>("SELECT id FROM vehicles WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [input.entityId]);
    if (!rows[0]) throw new ApiError(404, "The selected vehicle was not found.");
  }

  if (input.transactionId) {
    const txRows = await query<{ id: string; vehicle_id: string }>(
      "SELECT id, vehicle_id FROM title_transactions WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [input.transactionId],
    );
    if (!txRows[0]) throw new ApiError(404, "The selected title transaction was not found.");
    if (txRows[0].vehicle_id !== vehicleId) {
      throw new ApiError(409, "The selected title transaction belongs to a different vehicle.");
    }
  }

  const saved: SavedScanAttachment[] = [];
  let primaryMetadataId: string | null = null;
  let primaryAttachment: Attachment | null = null;
  let allReused = true;

  for (let index = 0; index < input.files.length; index += 1) {
    const file = input.files[index];
    const mimeType = resolveUploadMime(file.name || "document", file.mimeType || "");
    if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(mimeType)) {
      throw new ApiError(400, `Unsupported file type for ${file.name}. Use PDF, JPG, PNG, HEIC, XLSX, XLS or CSV.`);
    }
    const digest = sha256Hex(file.buffer);
    const existingRows = await query<Attachment>(
      `SELECT * FROM attachments
        WHERE vehicle_id = $1 AND deleted_at IS NULL
          AND content_sha256 = $2
          AND category = 'supporting_document'
          AND document_type = 'title_scan'
        ORDER BY created_at ASC LIMIT 1`,
      [vehicleId, digest],
    );
    let attachment = existingRows[0];
    let reused = Boolean(attachment);
    if (!attachment) {
      allReused = false;
      attachment = await createAttachment({
        entityType: "vehicle",
        entityId: vehicleId,
        category: "supporting_document",
        documentType: "title_scan",
        filename: file.name,
        mimeType,
        data: file.buffer,
        size: file.buffer.length,
        userId: input.userId,
        actorRole: input.actorRole,
        documentNotes: `Original title scan saved after user confirmation (extracted data stored separately; vehicle and title fields were not changed). Page count: ${input.pageCount}. Title ${input.selectedTitleIndex} of ${input.titleCount}.`,
      });
    }
    if (input.transactionId) {
      await linkAttachmentToTransaction(attachment.id, input.transactionId, input.userId);
    }
    if (index === 0) primaryAttachment = attachment;

    const isPdf = mimeType === "application/pdf";
    const shouldStoreMetadata = index === 0;
    let metadataId: string | null = null;
    if (shouldStoreMetadata) {
      const metadataRows = await query<{ id: string }>(
        `INSERT INTO public.title_scan_documents
           (attachment_id, vehicle_id, title_transaction_id, original_filename, mime_type, file_size, content_sha256,
            page_count, title_count, selected_title_index, source_kind, pages, extracted_fields, confirmed_fields,
            field_status, confirmed_by, confirmed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,now())
         ON CONFLICT (attachment_id) DO UPDATE SET
           title_transaction_id = COALESCE(EXCLUDED.title_transaction_id, title_scan_documents.title_transaction_id),
           original_filename = EXCLUDED.original_filename,
           mime_type = EXCLUDED.mime_type,
           file_size = EXCLUDED.file_size,
           page_count = EXCLUDED.page_count,
           title_count = EXCLUDED.title_count,
           selected_title_index = EXCLUDED.selected_title_index,
           source_kind = EXCLUDED.source_kind,
           pages = EXCLUDED.pages,
           extracted_fields = EXCLUDED.extracted_fields,
           confirmed_fields = EXCLUDED.confirmed_fields,
           field_status = EXCLUDED.field_status,
           confirmed_by = EXCLUDED.confirmed_by,
           confirmed_at = now(),
           updated_at = now()
         RETURNING id`,
        [
          attachment.id,
          vehicleId,
          input.transactionId,
          attachment.original_filename,
          attachment.mime_type,
          Number(attachment.file_size ?? file.buffer.length),
          digest,
          Math.max(1, input.pageCount),
          Math.max(1, input.titleCount),
          Math.max(1, input.selectedTitleIndex),
          input.sourceKind,
          JSON.stringify(cleanPagesForMetadata(input.pages)),
          JSON.stringify(cleanFieldsForMetadata(input.originalFields)),
          JSON.stringify(cleanFieldsForMetadata(input.fields)),
          JSON.stringify(cleanFieldsForMetadata(input.fieldStatus)),
          input.userId,
        ],
      );
      metadataId = metadataRows[0]?.id ?? null;
      primaryMetadataId = metadataId;
    }
    saved.push({
      attachment_id: attachment.id,
      original_filename: attachment.original_filename,
      mime_type: attachment.mime_type,
      file_size: Number(attachment.file_size ?? file.buffer.length),
      reused,
      metadata_id: metadataId,
      pdf_or_image: isPdf ? "pdf" : "image",
    });
  }

  if (primaryAttachment && primaryMetadataId && input.transactionId) {
    await query(
      "UPDATE public.title_scan_documents SET title_transaction_id = $2 WHERE id = $1 AND title_transaction_id IS NULL",
      [primaryMetadataId, input.transactionId],
    ).catch(() => undefined);
  }

  return {
    attachments: saved,
    metadata_id: primaryMetadataId,
    linked_transaction_id: input.transactionId,
    reused: saved.length > 0 && allReused,
  };
}

export async function getTitleScanMetadataForVehicle(vehicleId: string): Promise<Array<Record<string, unknown>>> {
  if (!isUuid(vehicleId)) return [];
  return query<Record<string, unknown>>(
    `SELECT d.id, d.attachment_id, d.vehicle_id, d.title_transaction_id, d.original_filename, d.mime_type,
            d.page_count, d.title_count, d.source_kind, d.confirmed_at, d.created_at,
            d.pages, d.extracted_fields, d.confirmed_fields, d.field_status,
            a.storage_path, a.uploaded_by
       FROM public.title_scan_documents d
       JOIN public.attachments a ON a.id = d.attachment_id AND a.deleted_at IS NULL
      WHERE d.vehicle_id = $1
      ORDER BY d.created_at DESC`,
    [vehicleId],
  );
}
