import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getEarningsDashboard } from "@/lib/earnings";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const url = new URL(request.url);
    const dashboard = await getEarningsDashboard({
      viewerId: user.id,
      viewerRole: user.role,
      userId: url.searchParams.get("userId"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    });
    return Response.json(dashboard);
  });
}
