import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { createCustodyLocation, listCustodyLocations } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("titles:view", "You do not have permission to view title locations.");
    return Response.json({ locations: await listCustodyLocations() });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to add title locations.");
    const body = await readJson(request);
    const location = await createCustodyLocation(user, body);
    return Response.json({ ok: true, location }, { status: 201 });
  });
}
