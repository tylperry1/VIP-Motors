import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { createItem } from "@/lib/checklists";

type Params = { params: Promise<{ key: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { key } = await params;
    const body = await readJson(request);

    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label) throw new ApiError(400, "A label is required.", { label: "A label is required." });
    if (label.length > 300) throw new ApiError(400, "Label is too long.", { label: "Keep the label under 300 characters." });

    const detail = typeof body.detail === "string" && body.detail.trim() ? body.detail.trim() : null;
    if (detail && detail.length > 2000) throw new ApiError(400, "Detail is too long.");

    const sourceNote =
      typeof body.source_note === "string" && body.source_note.trim() ? body.source_note.trim() : null;
    if (sourceNote && sourceNote.length > 2000) throw new ApiError(400, "Source note is too long.");

    const item = await createItem(key, { label, detail, source_note: sourceNote });
    return Response.json({ item }, { status: 201 });
  });
}
