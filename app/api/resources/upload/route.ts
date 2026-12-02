import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { ApiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { ALLOWED_RESOURCE_TYPES, MAX_RESOURCE_BYTES } from "@/lib/resources";
import { hasBlobStorage, isResourcePath } from "@/lib/resource-storage";

/**
 * Issues a short-lived token so administrators can upload forms straight into
 * the private store. Files are never written to a public URL.
 */
export async function POST(request: Request): Promise<Response> {
  if (!hasBlobStorage()) {
    return Response.json(
      { error: "Private storage is not configured in this environment." },
      { status: 503 },
    );
  }

  const body = (await request.json()) as HandleUploadBody;

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        await requireAdmin();
        if (!isResourcePath(pathname)) {
          throw new ApiError(400, "Invalid upload destination.");
        }
        return {
          allowedContentTypes: [...ALLOWED_RESOURCE_TYPES],
          maximumSizeInBytes: MAX_RESOURCE_BYTES,
          access: "private",
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {},
    });

    return Response.json(jsonResponse);
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("[resources] upload token error", error);
    return Response.json({ error: "Upload could not be authorized." }, { status: 400 });
  }
}
