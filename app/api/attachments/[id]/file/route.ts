import { ApiError, apiHandler } from "@/lib/api";
import { assertAttachmentParentAccess, getAttachment } from "@/lib/attachments";
import { readStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { fileRouteHeaders } from "@/lib/file-response";
import { accessHas, requireAccessAny } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["documents:view", "expenses:view"]);
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) return new Response("Not found", { status: 404 });
    if (attachment.entity_type !== "expense" && !accessHas(access, "documents:view")) {
      throw new ApiError(403, "You do not have permission to view this document.");
    }

    if (attachment.entity_type === "payment") {
      const rows = await query<{ user_id: string }>(
        "SELECT user_id FROM employee_payments WHERE id = $1 LIMIT 1",
        [attachment.entity_id],
      );
      if (!rows[0]) return new Response("Not found", { status: 404 });
      if (rows[0].user_id !== user.id && !access.master && !access.permissions.has("payments:view_all") && !access.permissions.has("payments:manage")) {
        throw new ApiError(403, "You cannot view this payment proof.");
      }
    } else if (attachment.entity_type === "bmv_requirement" || attachment.entity_type === "bmv_library_form") {
      // BMV documents are shared reference/workflow files; viewing needs BMV access.
      if (!accessHas(access, "bmv:view")) {
        throw new ApiError(403, "You do not have permission to view BMV documents.");
      }
    } else {
      // Files inherit the dealership location of the record they belong to.
      await assertAttachmentParentAccess(attachment.entity_type, attachment.entity_id, access);
    }

    const download = new URL(request.url).searchParams.get("download") === "1";
    const blob = await readStoredDocument(attachment.storage_path).catch((error: unknown) => {
      console.error("[attachments] storage read failed", attachment.storage_path, error);
      return null;
    });
    if (!blob || blob.statusCode !== 200) {
      return new Response("This file is missing from private storage.", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store, max-age=0" },
      });
    }

    return new Response(blob.stream, {
      status: 200,
      headers: fileRouteHeaders({
        filename: attachment.original_filename,
        mimeType: attachment.mime_type,
        size: blob.blob.size,
        download,
      }),
    });
  });
}
