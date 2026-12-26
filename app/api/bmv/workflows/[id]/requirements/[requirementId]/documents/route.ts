import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { uploadBmvRequirementDocument } from "@/lib/bmv-documents";
import { readBmvFormData } from "@/lib/bmv-upload";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";
import { confirmOriginalTitleReceipt, syncOriginalTitleAttachmentAfterUpload } from "@/lib/original-title-receipt";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; requirementId: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("documents:create");
    const user = await requireUser();
    const { id, requirementId } = await params;
    const { scope } = await resolveLocationFilter();
    const { form, file } = await readBmvFormData(request);
    const attachment = await uploadBmvRequirementDocument(id, requirementId, file, user, scope);
    if (attachment.category === "original_title" && attachment.vehicle_id) {
      const confirmValue = String(form.get("physicalReceiptConfirmed") ?? "").trim().toLowerCase();
      const confirmed = ["true", "1", "yes", "on"].includes(confirmValue);
      if (confirmed) {
        const receiptDate = form.get("physicalReceiptDate");
        await confirmOriginalTitleReceipt({
          vehicleId: attachment.vehicle_id,
          attachmentId: attachment.id,
          receiptDate: typeof receiptDate === "string" ? receiptDate : null,
          actor: { id: user.id, name: user.name, email: user.email },
          source: "bmv_workflow_upload",
        });
      } else {
        await syncOriginalTitleAttachmentAfterUpload({ vehicleId: attachment.vehicle_id, attachmentId: attachment.id });
      }
    }
    return Response.json({ attachment }, { status: 201 });
  });
}
