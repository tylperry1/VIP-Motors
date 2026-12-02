import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { providerStatuses } from "@/lib/registration/data";

type Params = { params: Promise<{ code: string }> };

/**
 * Enables or disables a provider. Credentials live only in the deployment
 * environment; this endpoint never accepts, stores or returns them.
 */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { code } = await params;

    const existing = await query<{ code: string }>(
      "SELECT code FROM registration_providers WHERE code = $1 LIMIT 1",
      [code],
    );
    if (existing.length === 0) throw new ApiError(404, "Provider not found.");

    const body = await readJson(request);
    if (typeof body.enabled !== "boolean") {
      throw new ApiError(400, "Provide enabled: true or false.", { enabled: "Required." });
    }

    await query("UPDATE registration_providers SET is_enabled = $2 WHERE code = $1", [code, body.enabled]);
    const providers = await providerStatuses();
    return Response.json({ providers, provider: providers.find((provider) => provider.code === code) ?? null });
  });
}
