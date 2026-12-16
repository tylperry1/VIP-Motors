import { apiHandler } from "@/lib/api";
import { getAttachment } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";
import { readStoredDocument } from "@/lib/blob";
import { fileRouteHeaders } from "@/lib/file-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const attachment = await getAttachment(id);
    if (!attachment) return new Response("Not found", { status: 404 });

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
