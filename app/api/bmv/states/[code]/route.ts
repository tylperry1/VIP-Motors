import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { setBmvStateActive } from "@/lib/bmv-documents";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ code: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireAdmin();
    const { code } = await params;
    const body = await readJson(request);
    if (typeof body.active !== "boolean") {
      throw new ApiError(400, "Active must be true or false.", { active: "Active must be true or false." });
    }
    const state = await setBmvStateActive(code, body.active, user);
    return Response.json({ state });
  });
}
