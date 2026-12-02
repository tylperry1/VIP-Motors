import { apiHandler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { lookupStats, providerStatuses, recentLookups } from "@/lib/registration/data";

/** Provider configuration status and the search audit trail. Secrets are never returned. */
export async function GET() {
  return apiHandler(async () => {
    await requireAdmin();
    const [providers, stats, lookups] = await Promise.all([
      providerStatuses(),
      lookupStats(),
      recentLookups(50),
    ]);
    return Response.json(
      { providers, stats, lookups },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  });
}
