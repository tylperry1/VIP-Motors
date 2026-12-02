import { apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { getPlatformStatus } from "@/lib/platform/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireMasterAdmin();
    const status = await getPlatformStatus();
    return Response.json(status);
  });
}
