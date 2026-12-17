import { apiHandler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { duplicateBmvTemplate } from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireAdmin();
    const { id } = await params;
    const template = await duplicateBmvTemplate(id, user);
    return Response.json({ template }, { status: 201 });
  });
}
