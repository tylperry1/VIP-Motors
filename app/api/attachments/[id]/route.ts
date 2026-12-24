import { ApiError, apiHandler } from "@/lib/api";
import {
  assertAttachmentParentAccess,
  canDeleteAttachment,
  deleteAttachment,
  getAttachment,
  getAttachmentDetails,
  unlinkAttachmentFromTransaction,
  updateAttachment,
} from "@/lib/attachments";
import { accessHas, requireAccess, requireAccessAny } from "@/lib/access";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["documents:view", "expenses:view"]);
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Attachment not found.");
    if (attachment.entity_type === "payment") {
      const rows = await query<{ user_id: string }>("SELECT user_id FROM employee_payments WHERE id = $1 LIMIT 1", [attachment.entity_id]);
      if (!rows[0]) throw new ApiError(404, "Payment record not found.");
      if (rows[0].user_id !== user.id && !access.master && !accessHas(access, "payments:view_all") && !accessHas(access, "payments:manage")) {
        throw new ApiError(403, "You cannot view this payment proof.");
      }
    } else if (attachment.entity_type === "bmv_requirement" || attachment.entity_type === "bmv_library_form") {
      if (!accessHas(access, "bmv:view")) throw new ApiError(403, "You do not have permission to view BMV documents.");
    } else if (!accessHas(access, "documents:view") && attachment.entity_type !== "expense") {
      throw new ApiError(403, "You do not have permission to view this document.");
    } else {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access);
    }
    const details = await getAttachmentDetails(id);
    if (!details) throw new ApiError(404, "Attachment not found.");
    return Response.json(details);
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { id } = await params;
    const url = new URL(request.url);
    const transactionId = url.searchParams.get("transactionId");
    if (transactionId) {
      const { user, access } = await requireAccess("documents:create", "You do not have permission to unlink documents.");
      const attachment = await getAttachment(id);
      if (!attachment) throw new ApiError(404, "Attachment not found.");
      if (attachment.entity_type !== "payment") {
        await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
      }
      await assertAttachmentParentAccess("title_transaction", transactionId, access, { write: true });
      const result = await unlinkAttachmentFromTransaction(id, transactionId, user.id);
      return Response.json({ ok: true, ...result });
    }
    const { user, access } = await requireAccess("documents:delete");
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Attachment not found.");
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    if (!canDeleteAttachment(attachment, user, access)) {
      throw new ApiError(403, "You can only delete files you uploaded. Ask a manager or administrator to remove this file.");
    }
    await deleteAttachment(id, user.id);
    return Response.json({ ok: true });
  });
}


export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to update documents.");
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Attachment not found.");
    if (attachment.entity_type === "bmv_requirement" || attachment.entity_type === "bmv_library_form") {
      throw new ApiError(400, "BMV documents must be managed from the BMV Document Center.");
    }
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    if (!canDeleteAttachment(attachment, user, access)) {
      throw new ApiError(403, "You can only update files you uploaded. Ask a manager or administrator to change this file.");
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a document update form.");
    }
    const file = form.get("file");
    let data: Buffer | undefined;
    let size: number | undefined;
    let filename: string | undefined;
    let mimeType: string | undefined;
    if (file && typeof file !== "string" && file.size > 0) {
      data = Buffer.from(await file.arrayBuffer());
      size = data.length;
      filename = file.name;
      mimeType = file.type;
    }
    const updated = await updateAttachment(id, {
      category: form.get("category") ?? undefined,
      documentNotes: form.has("document_notes") ? form.get("document_notes") : undefined,
      filename,
      mimeType,
      data,
      size,
      userId: user.id,
    });
    return Response.json({ attachment: updated });
  }, { request, module: "documents" });
}
