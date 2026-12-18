import { ApiError, apiHandler } from "@/lib/api";
import {
  assertAttachmentParentAccess,
  canDeleteAttachment,
  deleteAttachment,
  getAttachment,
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
