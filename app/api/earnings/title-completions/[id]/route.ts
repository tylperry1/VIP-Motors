import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { reverseSubmissionEarnings } from "@/lib/earnings";
import { canManageTitleCompensation } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view");
    if (!canManageTitleCompensation(access.role) && !access.master) {
      throw new ApiError(403, "Only the Master Administrator can reverse a BMV submission.");
    }
    const { id } = await params;
    const body = await readJson(request);
    if (body.action && body.action !== "exclude" && body.action !== "excluded" && body.action !== "reverse") {
      throw new ApiError(400, "Title completion no longer controls per-title earnings. Reverse the BMV submission instead.");
    }
    const result = await reverseSubmissionEarnings(user, id, body);
    return Response.json({ ok: true, ...result });
  });
}
