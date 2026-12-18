import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { listTitleOperationsSearch } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

function truthy(value: string | null): boolean {
  return value === "1" || value === "true" || value === "yes";
}

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to search titles.");
    const url = new URL(request.url);
    const data = await listTitleOperationsSearch(
      {
        search: url.searchParams.get("search") ?? url.searchParams.get("q") ?? "",
        processingStatus: url.searchParams.get("processingStatus") ?? "",
        transactionType: url.searchParams.get("transactionType") ?? "",
        physicalLocation: url.searchParams.get("physicalLocation") ?? "",
        assignedEmployeeId: url.searchParams.get("assignedEmployeeId") ?? "",
        dealershipId: url.searchParams.get("dealershipId") ?? "",
        aging: url.searchParams.get("aging") ?? "",
        exception: url.searchParams.get("exception") ?? "",
        from: url.searchParams.get("from") ?? "",
        to: url.searchParams.get("to") ?? "",
        missingDocuments: truthy(url.searchParams.get("missingDocuments")),
        missingEarnings: truthy(url.searchParams.get("missingEarnings")),
        unverifiedLocation: truthy(url.searchParams.get("unverifiedLocation")),
        bmvRejected: truthy(url.searchParams.get("bmvRejected")),
        newTitles: truthy(url.searchParams.get("newTitles")),
        overdueFollowUps: truthy(url.searchParams.get("overdueFollowUps")),
        waitingOn: url.searchParams.get("waitingOn") ?? "",
      },
      accessLocationScope(access),
    );
    return Response.json(data);
  });
}
