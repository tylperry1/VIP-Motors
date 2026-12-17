import { apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { correctCompensationRate } from "@/lib/earnings";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireAdmin();
    const { id } = await params;
    const body = await readJson(request);
    const result = await correctCompensationRate(user, id, body);
    return Response.json(result);
  });
}
