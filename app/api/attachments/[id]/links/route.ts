import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  assertAttachmentParentAccess,
  getAttachment,
  linkAttachmentToTransaction,
} from "@/lib/attachments";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to link documents.");
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Document not found.");
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    const body = await readJson(request);
    const titleTransactionId = typeof body.titleTransactionId === "string" ? body.titleTransactionId : "";
    if (!isUuid(titleTransactionId)) throw new ApiError(400, "Select a title transaction.");
    await assertAttachmentParentAccess("title_transaction", titleTransactionId, access, { write: true });
    const result = await linkAttachmentToTransaction(id, titleTransactionId, user.id);
    return Response.json({ ok: true, ...result });
  }, { request, module: "documents" });
}
