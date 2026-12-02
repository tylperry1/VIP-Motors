import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ALLOWED_DOCUMENT_TYPES, DOCUMENT_CATEGORY_VALUES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { displayFilename, isDocumentPath, type DocumentOwnerType } from "@/lib/document-paths";
import { statStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { getVehicle, type DocumentRecord } from "@/lib/vehicles";
import { getExpense } from "@/lib/expenses";
import { getSubmission } from "@/lib/titles-out";
import { isUuid, validateCategory } from "@/lib/validation";

function resolveOwnerType(value: unknown): DocumentOwnerType {
  if (value === "expense" || value === "submission") return value;
  return "vehicle";
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);

    const type = resolveOwnerType(body.ownerType);
    const ownerId =
      typeof body.ownerId === "string"
        ? body.ownerId
        : type === "expense"
          ? typeof body.expenseId === "string"
            ? body.expenseId
            : ""
          : type === "submission"
            ? typeof body.submissionId === "string"
              ? body.submissionId
              : ""
            : typeof body.vehicleId === "string"
              ? body.vehicleId
              : "";

    const pathname = typeof body.pathname === "string" ? body.pathname : "";
    const originalFilename = displayFilename(typeof body.originalFilename === "string" ? body.originalFilename : "");
    const category = validateCategory(body.category, DOCUMENT_CATEGORY_VALUES);

    if (!isUuid(ownerId)) throw new ApiError(400, "Select a record before uploading.");
    if (!category) throw new ApiError(400, "Select a document category.");
    if (!isDocumentPath(type, ownerId, pathname)) throw new ApiError(400, "Invalid document location.");

    if (type === "vehicle") {
      const vehicle = await getVehicle(ownerId);
      if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    } else if (type === "expense") {
      const expense = await getExpense(ownerId);
      if (!expense) throw new ApiError(404, "Expense not found.");
    } else {
      const submission = await getSubmission(ownerId);
      if (!submission) throw new ApiError(404, "Title submission not found.");
    }

    const blob = await statStoredDocument(pathname).catch(() => null);
    if (!blob) throw new ApiError(404, "The uploaded file could not be verified.");

    if (!ALLOWED_DOCUMENT_TYPES.includes(blob.contentType as (typeof ALLOWED_DOCUMENT_TYPES)[number])) {
      throw new ApiError(400, "Unsupported file type.");
    }
    if (blob.size > MAX_DOCUMENT_BYTES) {
      throw new ApiError(400, "File exceeds the 25 MB limit.");
    }

    const vehicleId = type === "vehicle" ? ownerId : null;
    const expenseId = type === "expense" ? ownerId : null;
    const submissionId = type === "submission" ? ownerId : null;

    const inserted = await query<DocumentRecord>(
      `INSERT INTO documents
         (vehicle_id, expense_id, title_submission_id, original_filename, storage_path,
          document_category, mime_type, file_size, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (storage_path) DO NOTHING
       RETURNING *`,
      [vehicleId, expenseId, submissionId, originalFilename, pathname, category, blob.contentType, blob.size, user.id],
    );

    if (!inserted[0]) throw new ApiError(409, "This document has already been recorded.");

    // A receipt upload never changes reimbursement status by itself.
    return Response.json({ document: inserted[0] }, { status: 201 });
  });
}
