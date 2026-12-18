import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { getTitleOperationsDashboard } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to view title operations.");
    const data = await getTitleOperationsDashboard(accessLocationScope(access));
    return Response.json(data);
  });
}
