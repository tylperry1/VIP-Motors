import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { removeContactAffiliation } from "@/lib/directory";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit");
    const { id } = await params;
    await removeContactAffiliation(id, user.id);
    return Response.json({ ok: true });
  });
}
