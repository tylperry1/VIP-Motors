import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { clockIn, clockOut, getActiveEntry } from "@/lib/timesheet";
import { optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const user = await requireUser();
    const activeEntry = await getActiveEntry(user.id);
    return Response.json({ activeEntry });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "in") {
      const entry = await clockIn(user.id, optionalText(body.notes), body.location_id);
      return Response.json({ entry });
    }
    if (action === "out") {
      const entry = await clockOut(user.id, { break_minutes: body.break_minutes, notes: body.notes });
      return Response.json({ entry });
    }
    throw new ApiError(400, "Choose clock in or clock out.");
  });
}
