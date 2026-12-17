import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { replaceBmvRequirementDocument } from "@/lib/bmv-documents";
import { readBmvUpload } from "@/lib/bmv-upload";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("documents:edit");
    const user = await requireUser();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    const file = await readBmvUpload(request);
    const attachment = await replaceBmvRequirementDocument(id, file, user, scope);
    return Response.json({ attachment }, { status: 201 });
  });
}
