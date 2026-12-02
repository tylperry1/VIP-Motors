import { apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { getRefresh, type RefreshRun } from "@/lib/platform/refresh";
import { isUuid } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireMasterAdmin();
    const { id } = await params;

    if (id === "latest") {
      const rows = await query<RefreshRun>(
        `SELECT id, kind, status, steps, error, duration_ms, started_at, finished_at
         FROM platform_refreshes ORDER BY started_at DESC LIMIT 1`,
      );
      return Response.json({ refresh: rows[0] ?? null });
    }

    if (!isUuid(id)) return Response.json({ refresh: null }, { status: 404 });
    const refresh = await getRefresh(id);
    if (!refresh) return Response.json({ refresh: null }, { status: 404 });
    return Response.json({ refresh });
  });
}
