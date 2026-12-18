import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { listCompensationRates, setCompensationRate } from "@/lib/earnings";
import { query } from "@/lib/db";
import { canAccessTitleCompensation, canManageTitleCompensation } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view");
    if (!canAccessTitleCompensation(access.role) && !access.master) {
      throw new ApiError(403, "Title compensation is restricted to the Master Administrator and Title Processor.");
    }
    const url = new URL(request.url);
    const requested = url.searchParams.get("userId") ?? "";
    const isMaster = access.master || access.role === "master_admin";
    if (requested && requested !== user.id && !isMaster) {
      throw new ApiError(403, "You can only view your own compensation rate.");
    }
    const userId = requested || user.id;
    if (!isUuid(userId)) throw new ApiError(400, "Select a valid employee.");
    const employee = await query<{ id: string; name: string; email: string; role: string; is_active: boolean }>(
      "SELECT id, name, email, role, is_active FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    if (!employee[0]) throw new ApiError(404, "Employee not found.");
    const rates = await listCompensationRates({
      userId,
      includeSuperseded: url.searchParams.get("includeSuperseded") !== "false",
    });
    return Response.json({ rates, employee: employee[0] });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view");
    if (!canManageTitleCompensation(access.role) && !access.master) {
      throw new ApiError(403, "Only the Master Administrator can configure compensation rates.");
    }
    const body = await readJson(request);
    const result = await setCompensationRate(user, body);
    return Response.json({ rate: result.rate, flaggedReports: result.flaggedReports }, { status: 201 });
  });
}
