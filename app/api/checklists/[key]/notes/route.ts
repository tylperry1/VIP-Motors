import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getChecklist, saveNotes } from "@/lib/checklists";

type Params = { params: Promise<{ key: string }> };

export async function PUT(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { key } = await params;
    const body = await readJson(request);

    if (!("notes" in body)) throw new ApiError(400, "Nothing to update.");
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;
    if (notes && notes.length > 20000) throw new ApiError(400, "Notes are too long.");

    const existing = await getChecklist(key);
    if (!existing) throw new ApiError(404, "Checklist not found.");

    await saveNotes(key, notes, user.id);
    return Response.json({ ok: true, notes });
  });
}
