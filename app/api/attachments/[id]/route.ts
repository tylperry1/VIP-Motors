import { ApiError, apiHandler } from "@/lib/api";
import {
  assertAttachmentParentAccess,
  canDeleteAttachment,
  deleteAttachment,
  getAttachment,
  updateAttachment,
} from "@/lib/attachments";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:delete");
    const { id } = await params;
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
