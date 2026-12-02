import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { REFRESH_KINDS, RefreshBusyError, runRefresh, type RefreshKind } from "@/lib/platform/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = REFRESH_KINDS.map((entry) => entry.kind);

export async function POST(request: Request) {
  return apiHandler(async () => {
    const admin = await requireMasterAdmin();
    const body = await readJson(request);
    const kind = (typeof body.kind === "string" ? body.kind : "full") as RefreshKind;

    if (!KINDS.includes(kind)) throw new ApiError(400, "Unknown refresh type.");

    try {
      const refresh = await runRefresh(kind, { id: admin.id, email: admin.email }, clientIp(request));
      return Response.json({ refresh });
    } catch (error) {
      if (error instanceof RefreshBusyError) throw new ApiError(409, error.message);
      throw error;
    }
  });
}
