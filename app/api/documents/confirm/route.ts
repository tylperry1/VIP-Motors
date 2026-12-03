import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ALLOWED_DOCUMENT_TYPES, DOCUMENT_CATEGORY_VALUES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { displayFilename, isDocumentOwnerType, isDocumentPath } from "@/lib/document-paths";
import { statStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { getVehicle, type DocumentRecord } from "@/lib/vehicles";
import { getExpense } from "@/lib/expenses";
import { getSubmission } from "@/lib/titles-out";
import { getTotalLossCase } from "@/lib/total-loss";
import { getCustomer } from "@/lib/customers";
import { getDeal } from "@/lib/deals";
import { isUuid, validateCategory } from "@/lib/validation";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);

    if (!isDocumentOwnerType(body.ownerType)) throw new ApiError(400, "Invalid document owner.");
    const type = body.ownerType;
    const ownerId = typeof body.ownerId === "string" ? body.ownerId : "";
    const pathname = typeof body.pathname === "string" ? body.pathname : "";
    const originalFilename = displayFilename(typeof body.originalFilename === "string" ? body.originalFilename : "");
    const category = validateCategory(body.category, DOCUMENT_CATEGORY_VALUES);

    if (!isUuid(ownerId)) throw new ApiError(400, "Select a record before uploading.");
    if (!category) throw new ApiError(400, "Select a document category.");
    if (!isDocumentPath(type, ownerId, pathname)) throw new ApiError(400, "Invalid document location.");

    let customerId: string | null = null;
    let dealId: string | null = null;
    let vehicleId: string | null = null;
    let expenseId: string | null = null;
    let submissionId: string | null = null;
    let totalLossId: string | null = null;

    if (type === "vehicle") {
      const vehicle = await getVehicle(ownerId);
      if (!vehicle) throw new ApiError(404, "Vehicle not found.");
      vehicleId = ownerId;
      customerId = vehicle.customer_id;
      dealId = vehicle.deal_id;
    } else if (type === "expense") {
      const expense = await getExpense(ownerId);
      if (!expense) throw new ApiError(404, "Expense not found.");
      expenseId = ownerId;
      customerId = expense.customer_id;
      dealId = expense.deal_id;
    } else if (type === "submission") {
      const submission = await getSubmission(ownerId);
      if (!submission) throw new ApiError(404, "Title submission not found.");
      submissionId = ownerId;
      if (submission.vehicle_id) {
        const vehicle = await getVehicle(submission.vehicle_id);
        customerId = vehicle?.customer_id ?? null;
        dealId = vehicle?.deal_id ?? null;
      }
    } else if (type === "total_loss") {
      const totalLossCase = await getTotalLossCase(ownerId);
      if (!totalLossCase) throw new ApiError(404, "Total-loss case not found.");
      totalLossId = ownerId;
      customerId = totalLossCase.customer_id;
      dealId = totalLossCase.deal_id;
    } else if (type === "customer") {
      const customer = await getCustomer(ownerId);
      if (!customer) throw new ApiError(404, "Customer not found.");
      customerId = ownerId;
    } else {
      const deal = await getDeal(ownerId);
      if (!deal) throw new ApiError(404, "Deal not found.");
      dealId = ownerId;
      customerId = deal.customer_id;
    }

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
         (customer_id, vehicle_id, deal_id, expense_id, title_submission_id, total_loss_id,
          original_filename, storage_path, document_category, mime_type, file_size, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (storage_path) DO NOTHING
       RETURNING *`,
      [
        customerId,
        vehicleId,
        dealId,
        expenseId,
        submissionId,
        totalLossId,
        originalFilename,
        pathname,
        category,
        blob.contentType,
        blob.size,
        user.id,
      ],
    );

    if (!inserted[0]) throw new ApiError(409, "This document has already been recorded.");
    return Response.json({ document: inserted[0] }, { status: 201 });
  });
}
