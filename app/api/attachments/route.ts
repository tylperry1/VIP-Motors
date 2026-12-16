import { ApiError, apiHandler } from "@/lib/api";
import { createAttachment, listAttachments } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";
import { isAttachmentEntityType } from "@/lib/document-paths";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType");
    const entityId = url.searchParams.get("entityId") ?? "";
    if (!isAttachmentEntityType(entityType)) throw new ApiError(400, "Invalid attachment owner.");
    const attachments = await listAttachments(entityType, entityId);
    return Response.json({ attachments });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a file upload form.");
    }

    const file = form.get("file");
    if (!file || typeof file === "string") {
      throw new ApiError(400, "Choose a file to upload.");
    }

    const arrayBuffer = await file.arrayBuffer();
    const data = Buffer.from(arrayBuffer);
    const attachment = await createAttachment({
      entityType: form.get("entityType"),
      entityId: form.get("entityId"),
      category: form.get("category"),
      filename: file.name,
      mimeType: file.type,
      data,
      size: data.length,
      userId: user.id,
    });
    return Response.json({ attachment }, { status: 201 });
  });
}
