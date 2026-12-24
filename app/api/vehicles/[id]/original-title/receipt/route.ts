import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { confirmOriginalTitleReceipt, getOriginalTitleReceiptState, syncOriginalTitleAttachmentAfterUpload } from "@/lib/original-title-receipt";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("documents:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ original_title_receipt: await getOriginalTitleReceiptState(id) });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to confirm original title receipt.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    const body = (await request.json().catch(() => ({}))) as {
      attachmentId?: string | null;
      receiptDate?: string | null;
      action?: string;
    };
    if (body.action === "scan_uploaded") {
      if (!body.attachmentId || !isUuid(body.attachmentId)) throw new ApiError(400, "Original title document not found.");
      await syncOriginalTitleAttachmentAfterUpload({ vehicleId: id, attachmentId: body.attachmentId });
      return Response.json({ original_title_receipt: await getOriginalTitleReceiptState(id) });
    }
    const state = await confirmOriginalTitleReceipt({
      vehicleId: id,
      attachmentId: body.attachmentId ?? null,
      receiptDate: body.receiptDate ?? null,
      actor: { id: user.id, name: user.name, email: user.email },
      source: "manual_confirmation",
    });
    return Response.json({ original_title_receipt: state });
  }, { request, module: "titles" });
}
