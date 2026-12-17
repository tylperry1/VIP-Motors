import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { archiveBmvWorkflow } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:delete");
    const user = await requireAdmin();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    { const { assertRecordLocation } = await import("@/lib/record-scope"); await assertRecordLocation(id, "bmv_workflow"); }
    const body = await readJson(request);
    if (typeof body.archived !== "boolean") {
      throw new ApiError(400, "Archived must be true or false.", { archived: "Archived must be true or false." });
    }
    await archiveBmvWorkflow(id, body.archived, user, scope);
    return Response.json({ ok: true, archived: body.archived });
  });
}
