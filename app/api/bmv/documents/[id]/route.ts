import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteBmvRequirementDocument } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("documents:delete");
    const user = await requireUser();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    await deleteBmvRequirementDocument(id, user, scope);
    return Response.json({ ok: true });
  });
}
