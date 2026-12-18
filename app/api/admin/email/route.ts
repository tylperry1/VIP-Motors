import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { emailProviderLabel, getEmailOverview, listEmailDeliveries, listTemplatesWithOverrides, processDueEmails } from "@/lib/email";
import { sendAdminEmailAction } from "@/lib/email/admin-actions";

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
    if (url.searchParams.get("action") === "deadline-reminders") {
      await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can send deadline reminders.");
      const result = await sendAdminEmailAction("deadline-reminders");
      return Response.json(result);
    }
    if (url.searchParams.get("action") === "missing-documents") {
      await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can send document reminders.");
      const result = await sendAdminEmailAction("missing-documents");
      return Response.json(result);
    }
    if (url.searchParams.get("action") === "weekly-summaries") {
      await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can send weekly summaries.");
      const result = await sendAdminEmailAction("weekly-summaries");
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
