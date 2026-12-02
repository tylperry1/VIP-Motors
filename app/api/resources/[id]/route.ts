import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { STATE_CODES } from "@/lib/constants";
import {
  RESOURCE_CATEGORIES,
  RESOURCE_DOCUMENT_TYPES,
  deleteResource,
  getResource,
  getResourceVersions,
  updateResource,
  type ResourceCategory,
  type ResourceDocumentType,
  type ResourcePatch,
} from "@/lib/resources";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Resource not found.");

    const resource = await getResource(id);
    if (!resource) throw new ApiError(404, "Resource not found.");

    const versions = await getResourceVersions(id);
    return Response.json({ resource, versions });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Resource not found.");

    const body = await readJson(request);
    const patch: ResourcePatch = {};

    if (body.title !== undefined) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) throw new ApiError(400, "Title is required.");
      if (title.length > 200) throw new ApiError(400, "Title must be 200 characters or fewer.");
      patch.title = title;
    }

    if (body.description !== undefined) {
      const description = typeof body.description === "string" ? body.description.trim() : "";
      if (description.length > 2000) {
        throw new ApiError(400, "Description must be 2000 characters or fewer.");
      }
      patch.description = description || null;
    }

    if (body.provenance_note !== undefined) {
      const note = typeof body.provenance_note === "string" ? body.provenance_note.trim() : "";
      if (note.length > 500) throw new ApiError(400, "Source note must be 500 characters or fewer.");
      patch.provenance_note = note || null;
    }

    if (body.category !== undefined) {
      if (!RESOURCE_CATEGORIES.includes(body.category as ResourceCategory)) {
        throw new ApiError(400, "Select a resource category.");
      }
      patch.category = body.category as ResourceCategory;
    }

    if (body.document_type !== undefined) {
      if (!RESOURCE_DOCUMENT_TYPES.includes(body.document_type as ResourceDocumentType)) {
        throw new ApiError(400, "Select a document type.");
      }
      patch.document_type = body.document_type as ResourceDocumentType;
    }

    if (body.state_code !== undefined) {
      const raw = typeof body.state_code === "string" ? body.state_code.trim().toUpperCase() : "";
      if (raw && !STATE_CODES.includes(raw as (typeof STATE_CODES)[number])) {
        throw new ApiError(400, "Select a valid state.");
      }
      patch.state_code = raw || null;
    }

    if (body.review_status !== undefined) {
      if (body.review_status !== "verified" && body.review_status !== "needs_review") {
        throw new ApiError(400, "Select a review status.");
      }
      patch.review_status = body.review_status;
    }

    if (body.status !== undefined) {
      if (body.status !== "active" && body.status !== "archived") {
        throw new ApiError(400, "Select a status.");
      }
      patch.status = body.status;
    }

    if (body.last_reviewed_at !== undefined) {
      const raw = typeof body.last_reviewed_at === "string" ? body.last_reviewed_at.trim() : "";
      if (!raw) {
        patch.last_reviewed_at = null;
      } else {
        const parsed = new Date(`${raw}T00:00:00Z`);
        if (Number.isNaN(parsed.getTime())) throw new ApiError(400, "Enter a valid review date.");
        patch.last_reviewed_at = parsed.toISOString();
      }
    }

    const resource = await updateResource(id, patch);
    if (!resource) throw new ApiError(404, "Resource not found.");
    return Response.json({ resource });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Resource not found.");

    const removed = await deleteResource(id);
    if (!removed) throw new ApiError(404, "Resource not found.");
    return Response.json({ ok: true });
  });
}
