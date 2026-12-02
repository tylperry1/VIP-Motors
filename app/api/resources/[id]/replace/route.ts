import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { displayFilename } from "@/lib/document-paths";
import {
  ALLOWED_RESOURCE_TYPES,
  MAX_RESOURCE_BYTES,
  replaceResourceFile,
} from "@/lib/resources";
import { isResourcePath } from "@/lib/resource-storage";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Resource not found.");

    const body = await readJson(request);
    const pathname = typeof body.pathname === "string" ? body.pathname : "";
    if (!isResourcePath(pathname)) throw new ApiError(400, "Invalid upload location.");

    const originalFilename = displayFilename(
      typeof body.original_filename === "string" ? body.original_filename : "",
    );
    if (!originalFilename) throw new ApiError(400, "Original filename is required.");

    const mimeType = typeof body.mime_type === "string" ? body.mime_type : "";
    if (!ALLOWED_RESOURCE_TYPES.includes(mimeType as (typeof ALLOWED_RESOURCE_TYPES)[number])) {
      throw new ApiError(400, "Unsupported file type.");
    }

    const fileSize = Number(body.file_size);
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_RESOURCE_BYTES) {
      throw new ApiError(400, "File size is out of range.");
    }

    const resource = await replaceResourceFile(
      id,
      { pathname, original_filename: originalFilename, mime_type: mimeType, file_size: Math.round(fileSize) },
      user.id,
    );
    return Response.json({ resource });
  });
}
