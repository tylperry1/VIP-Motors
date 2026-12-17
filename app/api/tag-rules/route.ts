import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { createTagRule, listTagRules } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("titles:view");
    await requireUser();
    const url = new URL(request.url);
    const includeInactive = url.searchParams.get("includeInactive") !== "0";
    const rules = await listTagRules({ includeInactive });
    return Response.json({ rules });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireAdmin();
    const body = await readJson(request);
    const rule = await createTagRule(body, user.id);
    return Response.json({ rule }, { status: 201 });
  });
}

export async function PATCH() {
  throw new ApiError(405, "Use /api/tag-rules/[id] to update a rule.");
}
