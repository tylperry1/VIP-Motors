import { apiHandler } from "@/lib/api";
import { requireHealthAccess } from "@/lib/system-health-access";
import { getHealthHistory } from "@/lib/system-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireHealthAccess("view");
    const url = new URL(request.url);
    const history = await getHealthHistory({
      service: url.searchParams.get("service") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 100),
    });
    return Response.json({ history });
  });
}
