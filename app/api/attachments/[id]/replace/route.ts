import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  assertAttachmentParentAccess,
  canDeleteAttachment,
  getAttachment,
  replaceAttachmentVersion,
} from "@/lib/attachments";
import { confirmOriginalTitleReceipt, syncOriginalTitleAttachmentAfterUpload } from "@/lib/original-title-receipt";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to replace documents.");
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) throw new ApiError(404, "Attachment not found.");
    if (attachment.entity_type !== "payment") {
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access, { write: true });
    }
    if (!canDeleteAttachment(attachment, user, access)) {
      throw new ApiError(403, "You can only replace files you uploaded. Ask a manager or administrator to replace this file.");
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a document replacement form.");
    }
    const file = form.get("file");
    if (!file || typeof file === "string" || file.size === 0) {
      throw new ApiError(400, "Choose a replacement file.");
    }
    const data = Buffer.from(await file.arrayBuffer());
    const replaced = await replaceAttachmentVersion(id, {
      data,
      size: data.length,
      filename: file.name,
      mimeType: file.type,
      category: form.get("category") ?? undefined,
      documentNotes: form.has("document_notes") ? form.get("document_notes") : undefined,
      userId: user.id,
    });
    if (replaced.category === "original_title" && replaced.vehicle_id) {
      const confirmValue = String(form.get("physicalReceiptConfirmed") ?? "").trim().toLowerCase();
      const confirmed = ["true", "1", "yes", "on"].includes(confirmValue);
      if (confirmed) {
        const receiptDate = form.get("physicalReceiptDate");
        await confirmOriginalTitleReceipt({
          vehicleId: replaced.vehicle_id,
          attachmentId: replaced.id,
          receiptDate: typeof receiptDate === "string" ? receiptDate : null,
          actor: { id: user.id, name: user.name, email: user.email },
          source: "replacement_upload",
        });
      } else {
        await syncOriginalTitleAttachmentAfterUpload({ vehicleId: replaced.vehicle_id, attachmentId: replaced.id });
      }
    }
    return Response.json({ attachment: replaced }, { status: 201 });
  }, { request, module: "documents" });
}
