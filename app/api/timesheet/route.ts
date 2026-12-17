import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise } from "@/lib/roles";
import { createManualEntry, getTimesheetSummary, listEntries } from "@/lib/timesheet";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const url = new URL(request.url);
    const requestedUser = url.searchParams.get("userId") ?? "";
    const userId = requestedUser && requestedUser !== user.id ? requestedUser : user.id;
    if (userId !== user.id && !canSupervise(user.role)) {
      throw new ApiError(403, "You can only view your own timesheet.");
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
    const user = await requireUser();
    const body = await readJson(request);
    const targetUserId =
      typeof body.user_id === "string" && body.user_id && body.user_id !== user.id ? body.user_id : undefined;
    if (targetUserId && !canSupervise(user.role)) {
      throw new ApiError(403, "You can only add time entries for yourself.");
    }
    const id = await createManualEntry(body, user, targetUserId);
    return Response.json({ entry: { id } }, { status: 201 });
  });
}
