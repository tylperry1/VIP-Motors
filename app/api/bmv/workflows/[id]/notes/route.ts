import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addBmvWorkflowNote } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:edit");
    const user = await requireUser();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    { const { assertRecordLocation } = await import("@/lib/record-scope"); await assertRecordLocation(id, "bmv_workflow"); }
    const body = await readJson(request);
    if (typeof body.note !== "string") throw new ApiError(400, "Enter a workflow note.", { note: "Note is required." });
    const note = await addBmvWorkflowNote(id, body.note, user, scope);
    return Response.json({ note }, { status: 201 });
  });
}
