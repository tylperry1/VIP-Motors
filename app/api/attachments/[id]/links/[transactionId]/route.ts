import { apiHandler, ApiError } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  assertAttachmentParentAccess,
  getAttachment,
  unlinkAttachmentFromTransaction,
} from "@/lib/attachments";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; transactionId: string }> };

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to unlink documents.");
    const { id, transactionId } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Document not found.");
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    await assertAttachmentParentAccess("title_transaction", transactionId, access, { write: true });
    const result = await unlinkAttachmentFromTransaction(id, transactionId, user.id);
    return Response.json({ ok: true, ...result });
  }, { request, module: "documents" });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to unlink documents.");
    const { id, transactionId } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Document not found.");
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    await assertAttachmentParentAccess("title_transaction", transactionId, access, { write: true });
    const result = await unlinkAttachmentFromTransaction(id, transactionId, user.id);
    return Response.json({ ok: true, ...result });
  }, { request, module: "documents" });
}
