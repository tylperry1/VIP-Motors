import { apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { listEmailTemplates } from "@/lib/email/service";

export const dynamic = "force-dynamic";

/** Master Admin: list the centralized email template library. */
export async function GET() {
  return apiHandler(async () => {
    await requireMasterAdmin();
    const templates = await listEmailTemplates();
    return Response.json({ templates });
  });
}
