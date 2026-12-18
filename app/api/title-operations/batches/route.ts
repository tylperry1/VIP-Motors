import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { createSubmissionBatch, listSubmissionBatches } from "@/lib/title-operations-workflows";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to view BMV submission batches.");
    return Response.json({ batches: await listSubmissionBatches(accessLocationScope(access)) });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to create BMV submission batches.");
    const body = await readJson(request);
    const batch = await createSubmissionBatch(user, body, accessLocationScope(access));
    return Response.json({ ok: true, batch }, { status: 201 });
  });
}
