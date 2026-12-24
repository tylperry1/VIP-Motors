import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { addContactAffiliation } from "@/lib/directory";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit");
    const { id } = await params;
    const body = await readJson(request);
    const affiliation = await addContactAffiliation(id, body, user.id);
    return Response.json({ affiliation }, { status: 201 });
  });
}
