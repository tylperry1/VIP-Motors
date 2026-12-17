import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { reverseSubmissionEarnings } from "@/lib/earnings";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Legacy endpoint kept for compatibility. Title completion no longer controls
 * per-title earnings; `id` is treated as a BMV submission id and the action
 * reverses its earnings through authorized review.
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("earnings:manage", "Only administrators can reverse a BMV submission.");
    const { id } = await params;
    const body = await readJson(request);
    if (body.action && body.action !== "exclude" && body.action !== "excluded" && body.action !== "reverse") {
      throw new (await import("@/lib/api")).ApiError(400, "Title completion no longer controls per-title earnings. Reverse the BMV submission instead.");
    }
    const result = await reverseSubmissionEarnings(user, id, body);
    return Response.json({ flaggedReports: result.flaggedReports, action: "reversed" });
  });
}
