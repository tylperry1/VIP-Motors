import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { listCompensationRates, setCompensationRate } from "@/lib/earnings";
import { query } from "@/lib/db";
import { isAdminRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can view compensation rate history.");
    }
    const url = new URL(request.url);
    const userId = url.searchParams.get("userId") ?? "";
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
    const user = await requireAdmin();
    const body = await readJson(request);
    const result = await setCompensationRate(user, body);
    return Response.json({ rate: result.rate, flaggedReports: result.flaggedReports }, { status: 201 });
  });
}
