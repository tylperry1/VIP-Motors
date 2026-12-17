import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listDeadlineRecords } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("titles:view");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const records = await listDeadlineRecords({
      search: url.searchParams.get("search") ?? "",
      priority: url.searchParams.get("priority") ?? "",
      state: url.searchParams.get("state") ?? "",
      employeeId: url.searchParams.get("employeeId") ?? "",
      dealershipLocationId: url.searchParams.get("dealershipLocationId") ?? "",
      dateFrom: url.searchParams.get("dateFrom") ?? "",
      dateTo: url.searchParams.get("dateTo") ?? "",
      locationScope: scope,
    });
    const summary = {
      total: records.length,
      onTrack: records.filter((record) => record.priority === "on_track").length,
      dueSoon: records.filter((record) => record.priority === "due_soon").length,
      urgent: records.filter((record) => record.priority === "urgent").length,
      overdue: records.filter((record) => record.priority === "overdue" || record.priority === "missing_tag").length,
      missingTag: records.filter((record) => record.priority === "missing_tag").length,
      waitingOnCustomer: records.filter((record) => record.isWaitingOnCustomer && !record.isCompleted).length,
      completed: records.filter((record) => record.priority === "completed").length,
    };
    return Response.json({ records, summary });
  });
}
