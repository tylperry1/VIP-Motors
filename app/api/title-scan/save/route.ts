import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { assertAttachmentParentAccess } from "@/lib/attachments";
import { ALLOWED_DOCUMENT_TYPES, US_STATES } from "@/lib/constants";
import { resolveUploadMime } from "@/lib/attachments";
import { sanitizeScanFields, type TitleScanPage } from "@/lib/title-scan";
import { saveTitleScanDocument, type SaveTitleScanFile } from "@/lib/title-scan-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function parseJsonField<T>(form: FormData, name: string, fallback: T): T {
  const raw = form.get(name);
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ApiError(400, `The ${name.replace(/_/g, " ")} value is not valid JSON.`);
  }
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to scan titles.");
    if (!access.permissions.has("*") && !access.permissions.has("documents:create")) {
      throw new ApiError(403, "You do not have permission to save title documents.");
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Save the original file and confirmed fields using multipart form data.");
    }

    const confirmed = String(form.get("confirmed") ?? "").toLowerCase() === "true";
    if (!confirmed) {
      throw new ApiError(400, "Review and confirm the extracted title information before saving.");
    }

    const entityTypeRaw = String(form.get("entityType") ?? "");
    if (entityTypeRaw !== "vehicle" && entityTypeRaw !== "title_record") {
      throw new ApiError(400, "Choose an existing vehicle or title record to save this scan to.");
    }
    const entityType = entityTypeRaw;
    const entityId = String(form.get("entityId") ?? "");
    const vehicleId = String(form.get("vehicleId") ?? "");
    const transactionIdRaw = String(form.get("transactionId") ?? "").trim();
    const transactionId = transactionIdRaw || null;

    await assertAttachmentParentAccess(entityType, entityId, access, { write: true });
    if (entityType === "vehicle") {
      await assertAttachmentParentAccess("vehicle", vehicleId || entityId, access, { write: true });
    }
    if (transactionId) {
      await assertAttachmentParentAccess("title_transaction", transactionId, access, { write: true });
    }

    const entries = [...form.getAll("files"), ...form.getAll("file")].filter((entry): entry is File => typeof entry !== "string");
    const unique = entries.filter((file, index) => entries.indexOf(file) === index);
    if (unique.length === 0) throw new ApiError(400, "The original title file is missing. Scan the file again.");
    const files: SaveTitleScanFile[] = [];
    for (const file of unique) {
      const name = (file.name || "title-scan").slice(0, 200);
      const rawMime = (file.type || "").toLowerCase();
      const mimeType = resolveUploadMime(name, rawMime);
      const allowed = (ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(mimeType);
      if (!allowed) {
        throw new ApiError(400, `Unsupported file type for ${name}. Save supports PDF, JPG, PNG and HEIC files.`);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.length <= 0) throw new ApiError(400, `${name} is empty.`);
      files.push({ name, mimeType, buffer });
    }

    const rawFields = parseJsonField<Record<string, unknown>>(form, "fields", {});
    const fields = sanitizeScanFields(rawFields);
    const originalFields = sanitizeScanFields(parseJsonField<Record<string, unknown>>(form, "original_fields", rawFields));
    const fieldStatus = parseJsonField<Record<string, unknown>>(form, "field_status", {});
    const pages = parseJsonField<TitleScanPage[]>(form, "pages", []);
    const pageCount = Math.max(1, Number(form.get("page_count") ?? pages.length) || 1);
    const titleCount = Math.max(1, Number(form.get("title_count") ?? 1) || 1);
    const selectedTitleIndex = Math.max(1, Number(form.get("selected_title_index") ?? 1) || 1);
    const sourceKindRaw = String(form.get("source_kind") ?? "image");
    const sourceKind = sourceKindRaw === "pdf" || sourceKindRaw === "mixed" ? sourceKindRaw : "image";

    // Sanity check the issuing state again. Unknown values are rejected instead of overwriting anything.
    if (fields.issuing_state && !US_STATES.some((state) => state.code === fields.issuing_state)) {
      throw new ApiError(400, "The issuing state is not a valid US state.");
    }

    const result = await saveTitleScanDocument({
      files,
      entityType,
      entityId,
      vehicleId,
      transactionId,
      confirmed,
      fields: fields as unknown as Record<string, unknown>,
      originalFields: originalFields as unknown as Record<string, unknown>,
      fieldStatus,
      pages: Array.isArray(pages) ? pages : [],
      pageCount,
      titleCount,
      selectedTitleIndex,
      sourceKind,
      userId: user.id,
      actorRole: user.role,
    });
    return Response.json({ ok: true, ...result }, { status: result.reused ? 200 : 201 });
  }, { request, module: "documents" });
}
