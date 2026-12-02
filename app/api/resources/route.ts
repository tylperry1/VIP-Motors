import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { STATE_CODES } from "@/lib/constants";
import { displayFilename } from "@/lib/document-paths";
import {
  ALLOWED_RESOURCE_TYPES,
  MAX_RESOURCE_BYTES,
  RESOURCE_CATEGORIES,
  RESOURCE_DOCUMENT_TYPES,
  createResource,
  listResources,
  type ResourceCategory,
  type ResourceDocumentType,
  type ResourceReviewStatus,
} from "@/lib/resources";
import { isResourcePath } from "@/lib/resource-storage";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const resources = await listResources({
      q: url.searchParams.get("q") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      state: url.searchParams.get("state") ?? undefined,
      documentType: url.searchParams.get("documentType") ?? undefined,
      fillable: url.searchParams.get("fillable") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });
    return Response.json({ resources });
  });
}

function optionalText(value: unknown, max: number, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ApiError(400, `${field} must be ${max} characters or fewer.`);
  return trimmed || null;
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireAdmin();
    const body = await readJson(request);

    const title = optionalText(body.title, 200, "Title");
    if (!title) throw new ApiError(400, "Title is required.");

    const category = body.category;
    if (!RESOURCE_CATEGORIES.includes(category as ResourceCategory)) {
      throw new ApiError(400, "Select a resource category.");
    }
    const documentType = body.document_type;
    if (!RESOURCE_DOCUMENT_TYPES.includes(documentType as ResourceDocumentType)) {
      throw new ApiError(400, "Select a document type.");
    }

    const stateCode = optionalText(body.state_code, 2, "State");
    const normalizedState = stateCode ? stateCode.toUpperCase() : null;
    if (normalizedState && !STATE_CODES.includes(normalizedState as (typeof STATE_CODES)[number])) {
      throw new ApiError(400, "Select a valid state.");
    }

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

    const reviewStatus: ResourceReviewStatus =
      body.review_status === "verified" ? "verified" : "needs_review";

    let lastReviewedAt: string | null = null;
    if (typeof body.last_reviewed_at === "string" && body.last_reviewed_at.trim()) {
      const parsed = new Date(`${body.last_reviewed_at.trim()}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime())) throw new ApiError(400, "Enter a valid review date.");
      lastReviewedAt = parsed.toISOString();
    }

    const resource = await createResource({
      title,
      description: optionalText(body.description, 2000, "Description"),
      original_filename: originalFilename,
      storage_path: pathname,
      mime_type: mimeType,
      file_size: Math.round(fileSize),
      category: category as ResourceCategory,
      state_code: normalizedState,
      document_type: documentType as ResourceDocumentType,
      is_fillable: body.is_fillable === true,
      review_status: reviewStatus,
      provenance_note: optionalText(body.provenance_note, 500, "Source note"),
      last_reviewed_at: lastReviewedAt,
      uploaded_by: user.id,
    });

    return Response.json({ resource }, { status: 201 });
  });
}
