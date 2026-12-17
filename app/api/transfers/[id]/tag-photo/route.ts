import { ApiError, apiHandler } from "@/lib/api";
import { createAttachment, resolveUploadMime } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";
import { linkTagPhotoToCurrentTagRecord } from "@/lib/title-deadlines";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("transfers:edit");
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Transfer not found.");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a file upload form.");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") {
      throw new ApiError(400, "Choose a photo of the temporary tag to upload.");
    }
    const arrayBuffer = await file.arrayBuffer();
    const data = Buffer.from(arrayBuffer);
    const mime = resolveUploadMime(file.name || "temp-tag.jpg", file.type || "");
    if (!mime.startsWith("image/")) {
      throw new ApiError(400, "Upload a photo of the temporary tag using JPG, PNG or HEIC.");
    }
    const attachment = await createAttachment({
      entityType: "customer_transfer",
      entityId: id,
      category: "temp_tag",
      filename: file.name || "temp-tag.jpg",
      mimeType: mime,
      data,
      size: data.length,
      userId: user.id,
      actorRole: user.role,
    });
    await linkTagPhotoToCurrentTagRecord(id, attachment.id, user.id);
    return Response.json({ attachment }, { status: 201 });
  });
}
