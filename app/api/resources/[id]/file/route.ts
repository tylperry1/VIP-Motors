import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getResource, incrementResourceDownload, incrementResourceView } from "@/lib/resources";
import { openResourceObject } from "@/lib/resource-storage";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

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

    const resource = await getResource(id);
    if (!resource) return new Response("Not found", { status: 404 });
    if (!resource.storage_path) {
      return new Response("File unavailable", { status: 404 });
    }

    const download = new URL(request.url).searchParams.get("download") === "1";
    const stored = await openResourceObject(resource.storage_path).catch((error: unknown) => {
      console.error("[resources] storage read failed", resource.storage_path, error);
      return null;
    });
    if (!stored) {
      console.error("[resources] missing object", resource.storage_path);
      return new Response(
        "This document's stored file is missing from private storage. An administrator can restore it by re-running the resource import.",
        {
          status: 404,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store, max-age=0",
          },
        },
      );
    }

    if (download) await incrementResourceDownload(resource.id);
    else await incrementResourceView(resource.id);

    return new Response(stored.stream, {
      status: 200,
      headers: {
        "Content-Type": resource.mime_type,
        "Content-Length": String(stored.size),
        "Content-Disposition": contentDisposition(resource.original_filename, download),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; object-src 'none'; sandbox",
      },
    });
  });
}

