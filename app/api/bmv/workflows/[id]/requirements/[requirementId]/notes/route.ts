import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addBmvRequirementNote } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; requirementId: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:edit");
    const user = await requireUser();
    const { id, requirementId } = await params;
    const { scope } = await resolveLocationFilter();
    const body = await readJson(request);
    if (typeof body.note !== "string") throw new ApiError(400, "Enter a document note.", { note: "Note is required." });
    const note = await addBmvRequirementNote(id, requirementId, body.note, user, scope);
    return Response.json({ note }, { status: 201 });
  });
}
