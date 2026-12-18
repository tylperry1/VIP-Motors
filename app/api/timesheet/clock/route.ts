import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { clockIn, clockOut, endBreak, getActiveEntry, startBreak } from "@/lib/timesheet";
import { query } from "@/lib/db";
import { optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:view");
    const activeEntry = await getActiveEntry(user.id);
    return Response.json({ activeEntry });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("timesheets:create");
    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "in") {
      // Clock-in is limited to the employee's assigned dealership locations.
      const rawLocation = optionalText(body.location_id);
      if (!rawLocation) {
        throw new ApiError(400, "Select a dealership location before clocking in.", {
          location_id: "Select a dealership location before clocking in.",
        });
      }
      if (!access.allLocations) {
        const rows = await query<{ location_id: string }>(
          "SELECT location_id FROM user_locations WHERE user_id = $1 AND location_id = $2::uuid LIMIT 1",
          [user.id, rawLocation],
        );
        if (!rows[0]) {
          throw new ApiError(403, "You can only clock in at a dealership location assigned to you.");
        }
      }
      const entry = await clockIn(user.id, optionalText(body.notes), rawLocation);
      return Response.json({ entry });
    }
    if (action === "out") {
      const entry = await clockOut(user.id, { break_minutes: body.break_minutes, notes: body.notes });
      return Response.json({ entry });
    }
    if (action === "break_start") {
      const entry = await startBreak(user.id);
      return Response.json({ entry });
    }
    if (action === "break_end") {
      const entry = await endBreak(user.id);
      return Response.json({ entry });
    }
    throw new ApiError(400, "Choose clock in, clock out, start break or end break.");
  });
}
