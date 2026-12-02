import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ALLOWED_DOCUMENT_TYPES, DOCUMENT_CATEGORY_VALUES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { displayFilename, isVehicleDocumentPath } from "@/lib/document-paths";
import { statStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { getVehicle, type DocumentRecord } from "@/lib/vehicles";
import { isUuid, validateCategory } from "@/lib/validation";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);

    const vehicleId = typeof body.vehicleId === "string" ? body.vehicleId : "";
    const pathname = typeof body.pathname === "string" ? body.pathname : "";
    const originalFilename = displayFilename(typeof body.originalFilename === "string" ? body.originalFilename : "");
    const category = validateCategory(body.category, DOCUMENT_CATEGORY_VALUES);

    if (!isUuid(vehicleId)) throw new ApiError(400, "Select a vehicle before uploading.");
    if (!category) throw new ApiError(400, "Select a document category.");
    if (!isVehicleDocumentPath(vehicleId, pathname)) throw new ApiError(400, "Invalid document location.");

    const vehicle = await getVehicle(vehicleId);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const blob = await statStoredDocument(pathname).catch(() => null);
    if (!blob) throw new ApiError(404, "The uploaded file could not be verified.");

    if (!ALLOWED_DOCUMENT_TYPES.includes(blob.contentType as (typeof ALLOWED_DOCUMENT_TYPES)[number])) {
      throw new ApiError(400, "Unsupported file type.");
    }
    if (blob.size > MAX_DOCUMENT_BYTES) {
      throw new ApiError(400, "File exceeds the 25 MB limit.");
    }

    const inserted = await query<DocumentRecord>(
      `INSERT INTO documents
         (vehicle_id, original_filename, storage_path, document_category, mime_type, file_size, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (storage_path) DO NOTHING
       RETURNING *`,
      [vehicleId, originalFilename, pathname, category, blob.contentType, blob.size, user.id],
    );

    if (!inserted[0]) throw new ApiError(409, "This document has already been recorded.");
    return Response.json({ document: inserted[0] }, { status: 201 });
  });
}
