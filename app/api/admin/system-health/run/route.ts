import { apiHandler } from "@/lib/api";
import { requireHealthAccess } from "@/lib/system-health-access";
import { getHealthDashboard, runAllHealthChecks } from "@/lib/system-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireHealthAccess("manage");
    await runAllHealthChecks(user);
    return Response.json(await getHealthDashboard());
  }, { request, module: "application" });
}
