import { ApiError, apiHandler } from "@/lib/api";
import { assertAttachmentParentAccess, createAttachment, linkAttachmentToTransaction, listAttachments } from "@/lib/attachments";
import { query } from "@/lib/db";
import { confirmOriginalTitleReceipt, syncOriginalTitleAttachmentAfterUpload } from "@/lib/original-title-receipt";
import { isAttachmentEntityType } from "@/lib/document-paths";
import { isUuid } from "@/lib/validation";
import { accessHas, requireAccess, requireAccessAny } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType");
    const { user, access } =
      entityType === "expense"
        ? await requireAccessAny(["documents:view", "expenses:view"])
        : await requireAccess("documents:view");
    const entityId = url.searchParams.get("entityId") ?? "";
    if (!isAttachmentEntityType(entityType)) throw new ApiError(400, "Invalid attachment owner.");
    if (entityType === "payment") {
      if (!isUuid(entityId)) throw new ApiError(400, "Select a valid payment record.");
      const rows = await query<{ user_id: string }>(
        "SELECT user_id FROM employee_payments WHERE id = $1 LIMIT 1",
        [entityId],
      );
      if (!rows[0]) throw new ApiError(404, "Payment record not found.");
      if (rows[0].user_id !== user.id && !access.master && !access.permissions.has("payments:view_all") && !access.permissions.has("payments:manage")) {
        throw new ApiError(403, "You cannot view this payment proof.");
      }
    } else {
      await assertAttachmentParentAccess(entityType, entityId, access);
    }
    const attachments = await listAttachments(entityType, entityId);
    return Response.json({ attachments });
  }, { request, module: "documents" });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a file upload form.");
    }

    const entityType = form.get("entityType");
    const entityId = form.get("entityId");
    // Employees upload receipts to their own expenses through expense access;
    // attendance to the parent expense record is checked below.
    const { user, access } =
      entityType === "expense"
        ? await requireAccessAny(["documents:create", "expenses:create"])
        : await requireAccess("documents:create");
    if (entityType === "payment") {
      await requireAccess("payments:create", "Only authorized staff can upload payment proof.");
    } else if (isAttachmentEntityType(entityType)) {
      if (typeof entityId !== "string") throw new ApiError(400, "Select a record before uploading.");
      await assertAttachmentParentAccess(entityType, entityId, access, { write: true });
    }

    const file = form.get("file");
    if (!file || typeof file === "string") {
      throw new ApiError(400, "Choose a file to upload.");
    }

    const arrayBuffer = await file.arrayBuffer();
    const data = Buffer.from(arrayBuffer);
    const attachment = await createAttachment({
      entityType,
      entityId,
      category: form.get("category"),
      filename: file.name,
      mimeType: file.type,
      data,
      size: data.length,
      userId: user.id,
      actorRole: user.role,
      documentType: form.get("documentType") ?? form.get("category"),
      documentNotes: form.get("documentNotes"),
    });
    const transactionId = form.get("transactionId");
    if (attachment && typeof transactionId === "string" && transactionId && entityType !== "title_transaction") {
      await assertAttachmentParentAccess("title_transaction", transactionId, access, { write: true });
      await linkAttachmentToTransaction(attachment.id, transactionId, user.id);
    }
    if (attachment && attachment.category === "original_title" && attachment.vehicle_id) {
      const confirmValue = String(form.get("physicalReceiptConfirmed") ?? "").trim().toLowerCase();
      const confirmed = ["true", "1", "yes", "on"].includes(confirmValue);
      if (confirmed) {
        const receiptDate = form.get("physicalReceiptDate");
        await confirmOriginalTitleReceipt({
          vehicleId: attachment.vehicle_id,
          attachmentId: attachment.id,
          receiptDate: typeof receiptDate === "string" ? receiptDate : null,
          actor: { id: user.id, name: user.name, email: user.email },
          source: entityType === "title_transaction" ? "transaction_upload" : entityType === "vehicle" ? "vehicle_upload" : "document_upload",
        });
      } else {
        await syncOriginalTitleAttachmentAfterUpload({ vehicleId: attachment.vehicle_id, attachmentId: attachment.id });
      }
    }
    return Response.json({ attachment }, { status: 201 });
  }, { request, module: "documents" });
}
