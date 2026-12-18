import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { getTitleOperationsPerformance } from "@/lib/title-operations-workflows";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to view title performance reports.");
    const url = new URL(request.url);
    const data = await getTitleOperationsPerformance(
      {
        employeeId: url.searchParams.get("employeeId") ?? undefined,
        dealershipId: url.searchParams.get("dealershipId") ?? undefined,
        transactionType: url.searchParams.get("transactionType") ?? undefined,
        state: url.searchParams.get("state") ?? undefined,
        processingStatus: url.searchParams.get("processingStatus") ?? undefined,
        from: url.searchParams.get("from") ?? undefined,
        to: url.searchParams.get("to") ?? undefined,
      },
      accessLocationScope(access),
    );
    return Response.json(data);
  });
}
