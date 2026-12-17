import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDeadlineDetail } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("titles:view");
    await requireUser();
    const { id } = await params;
    const detail = await getDeadlineDetail(id);
    if (!detail) throw new ApiError(404, "Customer title deadline record not found.");
    return Response.json(detail);
  });
}
