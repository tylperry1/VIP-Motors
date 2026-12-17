import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { setBmvRequirementNotApplicable } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; requirementId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:edit");
    const user = await requireUser();
    const { id, requirementId } = await params;
    const { scope } = await resolveLocationFilter();
    const body = await readJson(request);
    if (typeof body.not_applicable !== "boolean") {
      throw new ApiError(400, "Not Applicable must be true or false.", {
        not_applicable: "Not Applicable must be true or false.",
      });
    }
    await setBmvRequirementNotApplicable(id, requirementId, body.not_applicable, body.reason, user, scope);
    return Response.json({ ok: true });
  });
}
