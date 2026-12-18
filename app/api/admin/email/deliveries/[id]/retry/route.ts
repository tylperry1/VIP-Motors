import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { retryEmailDelivery } from "@/lib/email";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can retry email.");
    const { id } = await params;
    const result = await retryEmailDelivery(id, user, true);
    return Response.json(result);
  }, { request, module: "email" });
}
