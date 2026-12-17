import { ApiError, apiHandler } from "@/lib/api";
import { listAttachments, createAttachment } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { isAttachmentEntityType } from "@/lib/document-paths";
import { canSupervise } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType");
    const entityId = url.searchParams.get("entityId") ?? "";
    if (!isAttachmentEntityType(entityType)) throw new ApiError(400, "Invalid attachment owner.");
    if (entityType === "payment") {
      if (!isUuid(entityId)) throw new ApiError(400, "Select a valid payment record.");
      const rows = await query<{ user_id: string }>(
        "SELECT user_id FROM employee_payments WHERE id = $1 LIMIT 1",
        [entityId],
      );
      if (!rows[0]) throw new ApiError(404, "Payment record not found.");
      if (rows[0].user_id !== user.id && !canSupervise(user.role)) {
        throw new ApiError(403, "You cannot view this payment proof.");
      }
    }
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

    const entityType = form.get("entityType");
    if (entityType === "payment" && !canSupervise(user.role)) {
      throw new ApiError(403, "Only managers and administrators can upload payment proof.");
    }

    const file = form.get("file");
    if (!file || typeof file === "string") {
      throw new ApiError(400, "Choose a file to upload.");
    }

    const arrayBuffer = await file.arrayBuffer();
    const data = Buffer.from(arrayBuffer);
    const attachment = await createAttachment({
      entityType,
      entityId: form.get("entityId"),
      category: form.get("category"),
      filename: file.name,
      mimeType: file.type,
      data,
      size: data.length,
      userId: user.id,
      actorRole: user.role,
    });
    return Response.json({ attachment }, { status: 201 });
  });
}
