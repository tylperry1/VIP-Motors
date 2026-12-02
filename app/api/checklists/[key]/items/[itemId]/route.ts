import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { deactivateItem, setItemNote, toggleItem, updateItem } from "@/lib/checklists";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ key: string; itemId: string }> };

/**
 * Staff can tick items and leave notes. Renaming or hiding an item is an
 * administrator action, so each field is authorized separately.
 */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { key, itemId } = await params;
    if (!isUuid(itemId)) throw new ApiError(404, "Checklist item not found.");
    const body = await readJson(request);

    const wantsAdminEdit = ["label", "detail", "source_note", "is_active"].some((field) => field in body);

    if (wantsAdminEdit) {
      await requireAdmin();
      const patch: Parameters<typeof updateItem>[2] = {};
      if ("label" in body) {
        const label = typeof body.label === "string" ? body.label.trim() : "";
        if (!label) throw new ApiError(400, "A label is required.", { label: "A label is required." });
        if (label.length > 300) throw new ApiError(400, "Label is too long.");
        patch.label = label;
      }
      if ("detail" in body) {
        patch.detail = typeof body.detail === "string" && body.detail.trim() ? body.detail.trim() : null;
      }
      if ("source_note" in body) {
        patch.source_note =
          typeof body.source_note === "string" && body.source_note.trim() ? body.source_note.trim() : null;
      }
      if ("is_active" in body) {
        if (typeof body.is_active !== "boolean") throw new ApiError(400, "Invalid active flag.");
        patch.is_active = body.is_active;
      }
      const item = await updateItem(key, itemId, patch);
      return Response.json({ item });
    }

    const user = await requireUser();

    if ("is_complete" in body) {
      if (typeof body.is_complete !== "boolean") throw new ApiError(400, "Invalid completion flag.");
      const item = await toggleItem(key, itemId, user.id, body.is_complete);
      return Response.json({ item });
    }

    if ("note" in body) {
      const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
      if (note && note.length > 2000) throw new ApiError(400, "Note is too long.");
      const item = await setItemNote(key, itemId, note);
      return Response.json({ item });
    }

    throw new ApiError(400, "Nothing to update.");
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { key, itemId } = await params;
    if (!isUuid(itemId)) throw new ApiError(404, "Checklist item not found.");
    await deactivateItem(key, itemId);
    return Response.json({ ok: true });
  });
}
