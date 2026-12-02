import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getEvent } from "@/lib/registration/data";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

/** Attaches (or clears) an existing vehicle document as the supporting report. */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Record not found.");

    const event = await getEvent(id);
    if (!event) throw new ApiError(404, "Record not found.");

    const body = await readJson(request);
    const documentId = typeof body.document_id === "string" && body.document_id ? body.document_id : null;
    if (documentId && !isUuid(documentId)) throw new ApiError(400, "Select a valid document.");

    if (documentId) {
      const owned = await query<{ id: string }>(
        "SELECT id FROM documents WHERE id = $1 AND vehicle_id = $2 LIMIT 1",
        [documentId, event.vehicle_id],
      );
      if (owned.length === 0) throw new ApiError(400, "That document does not belong to this vehicle.");
    }

    await query("UPDATE registration_events SET document_id = $2 WHERE id = $1", [id, documentId]);
    return Response.json({ event: await getEvent(id) });
  });
}
