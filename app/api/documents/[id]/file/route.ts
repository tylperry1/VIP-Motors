import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { readStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

type Row = {
  original_filename: string;
  storage_path: string;
  mime_type: string;
};

function contentDisposition(filename: string, download: boolean): string {
  const fallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename);
  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) return new Response("Not found", { status: 404 });

    const rows = await query<Row>(
      "SELECT original_filename, storage_path, mime_type FROM documents WHERE id = $1 LIMIT 1",
      [id],
    );
    const document = rows[0];
    if (!document) return new Response("Not found", { status: 404 });

    const download = new URL(request.url).searchParams.get("download") === "1";
    const blob = await readStoredDocument(document.storage_path).catch((error: unknown) => {
      console.error("[documents] storage read failed", document.storage_path, error);
      return null;
    });
    if (!blob || blob.statusCode !== 200) {
      console.error("[documents] missing blob", document.storage_path);
      return new Response(
        "This document's stored file is missing from private storage. Re-upload it to restore the record.",
        {
          status: 404,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        },
      );
    }

    return new Response(blob.stream, {
      status: 200,
      headers: {
        "Content-Type": document.mime_type,
        "Content-Length": String(blob.blob.size ?? ""),
        "Content-Disposition": contentDisposition(document.original_filename, download),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; object-src 'none'; sandbox",
      },
    });
  });
}
