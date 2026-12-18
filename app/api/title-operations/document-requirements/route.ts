import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { createDocumentRequirement, listDocumentRequirements } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("titles:view", "You do not have permission to view document requirements.");
    return Response.json({ requirements: await listDocumentRequirements() });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to configure document requirements.");
    const body = await readJson(request);
    const requirement = await createDocumentRequirement(user, body);
    return Response.json({ ok: true, requirement }, { status: 201 });
  });
}
