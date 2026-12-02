import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteManualEvent, getEvent, updateManualEvent } from "@/lib/registration/data";
import { validateManualEvent } from "@/lib/registration/validate";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Record not found.");

    const existing = await getEvent(id);
    if (!existing) throw new ApiError(404, "Record not found.");
    if (existing.source_type !== "manual") {
      throw new ApiError(403, "Only manually entered records can be edited. Provider records are preserved as retrieved.");
    }

    const body = await readJson(request);
    const values = validateManualEvent(body);
    const updated = await updateManualEvent(id, values);
    if (!updated) throw new ApiError(404, "Record not found.");

    return Response.json({ event: await getEvent(id) });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Record not found.");

    const existing = await getEvent(id);
    if (!existing) throw new ApiError(404, "Record not found.");
    if (existing.source_type !== "manual") {
      throw new ApiError(403, "Only manually entered records can be deleted.");
    }

    const removed = await deleteManualEvent(id);
    if (!removed) throw new ApiError(404, "Record not found.");
    return Response.json({ ok: true });
  });
}
