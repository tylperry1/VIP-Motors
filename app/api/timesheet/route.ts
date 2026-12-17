import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { resolveLocationFilter } from "@/lib/location-filter";
import { canWorkWithEmployeeTimesheet, createManualEntry, getTimesheetSummary, listEntries } from "@/lib/timesheet";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:view", "You do not have permission to view timesheets.");
    const url = new URL(request.url);
    const requestedUser = url.searchParams.get("userId") ?? "";
    const userId = requestedUser && requestedUser !== user.id ? requestedUser : user.id;
    let viewingOther = userId !== user.id;
    if (viewingOther && !(await canWorkWithEmployeeTimesheet(user, userId, "view"))) {
      // A supervisor may also review entries that physically sit at their assigned location.
      const { loadAccessContext, accessHas } = await import("@/lib/access");
      const access = await loadAccessContext(user);
      const canSeeLocationEntries =
        access.master ||
        ((accessHas(access, "timesheets:approve") || accessHas(access, "timesheets:manage")) &&
          (access.allLocations || access.locationIds.length > 0));
      if (!canSeeLocationEntries) throw new ApiError(403, "You can only view your own timesheet.");
      viewingOther = true;
      void viewingOther;
    }
    if (!isUuid(userId)) throw new ApiError(400, "Invalid user.");

    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const [entries, summary] = await Promise.all([
      listEntries({ userId, from, to, locationScope: scope }),
      getTimesheetSummary({ userId, from, to, locationScope: scope }),
    ]);
    return Response.json({ entries, summary, userId });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:create", "You do not have permission to add time entries.");
    const body = await readJson(request);
    const targetUserId =
      typeof body.user_id === "string" && body.user_id && body.user_id !== user.id ? body.user_id : undefined;
    if (targetUserId && !(await canWorkWithEmployeeTimesheet(user, targetUserId, "edit"))) {
      throw new ApiError(403, "You can only add time entries for yourself.");
    }
    const id = await createManualEntry(body, user, targetUserId);
    return Response.json({ entry: { id } }, { status: 201 });
  });
}
