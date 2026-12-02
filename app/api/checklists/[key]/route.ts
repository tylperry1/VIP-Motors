import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getChecklist, updateTemplate, type ChecklistReviewStatus } from "@/lib/checklists";

type Params = { params: Promise<{ key: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { key } = await params;
    const checklist = await getChecklist(key);
    if (!checklist) throw new ApiError(404, "Checklist not found.");
    return Response.json({ checklist });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { key } = await params;
    const body = await readJson(request);

    const patch: Parameters<typeof updateTemplate>[1] = {};

    if ("title" in body) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) throw new ApiError(400, "A title is required.", { title: "A title is required." });
      if (title.length > 160) throw new ApiError(400, "Title is too long.", { title: "Keep the title under 160 characters." });
      patch.title = title;
    }

    if ("description" in body) {
      patch.description = optionalText(body.description, 2000, "Description");
    }
    if ("instructions" in body) {
      patch.instructions = optionalText(body.instructions, 20000, "Instructions");
    }
    if ("disclaimer" in body) {
      patch.disclaimer = optionalText(body.disclaimer, 2000, "Disclaimer");
    }
    if ("review_status" in body) {
      const value = String(body.review_status);
      if (value !== "verified" && value !== "needs_review") {
        throw new ApiError(400, "Unknown review status.");
      }
      patch.review_status = value as ChecklistReviewStatus;
    }
    if ("last_reviewed_at" in body) {
      patch.last_reviewed_at = optionalDate(body.last_reviewed_at, "Last reviewed");
    }
    if ("is_active" in body) {
      if (typeof body.is_active !== "boolean") throw new ApiError(400, "Invalid active flag.");
      patch.is_active = body.is_active;
    }

    if (Object.keys(patch).length === 0) throw new ApiError(400, "Nothing to update.");

    const updated = await updateTemplate(key, patch);
    if (!updated) throw new ApiError(404, "Checklist not found.");
    return Response.json({ checklist: updated });
  });
}

function optionalText(value: unknown, max: number, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, `${label} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ApiError(400, `${label} is too long.`);
  return trimmed || null;
}

function optionalDate(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, `${label} must be a date.`);
  }
  return value;
}
