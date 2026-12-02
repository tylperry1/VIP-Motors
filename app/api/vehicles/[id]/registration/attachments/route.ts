import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getVehicleDocuments } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

/** Documents already stored against the vehicle, offered as report attachments. */
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const documents = await getVehicleDocuments(id);
    return Response.json(
      {
        documents: documents.map((document) => ({
          id: document.id,
          original_filename: document.original_filename,
          document_category: document.document_category,
          created_at: document.created_at,
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
