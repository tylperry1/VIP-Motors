import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { emailProviderLabel, getEmailOverview, listEmailDeliveries, listTemplatesWithOverrides, processDueEmails } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:view");
    const url = new URL(request.url);
    if (url.searchParams.get("action") === "process") {
      await requireAccess("administration:manage");
      const result = await processDueEmails(20);
      return Response.json(result);
    }
    const [overview, templates, deliveries] = await Promise.all([
      getEmailOverview(),
      listTemplatesWithOverrides(),
      listEmailDeliveries({
        status: url.searchParams.get("status") ?? undefined,
        type: url.searchParams.get("type") ?? undefined,
        search: url.searchParams.get("search") ?? undefined,
      }),
    ]);
    return Response.json({ overview, templates, deliveries, providerLabel: emailProviderLabel(overview.config.provider) });
  });
}
