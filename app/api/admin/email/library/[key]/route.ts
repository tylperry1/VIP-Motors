import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { getEmailTemplateDetail, updateEmailTemplate } from "@/lib/email/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ key: string }> };

/** Master Admin: template detail, preview and version history. */
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireMasterAdmin();
    const { key } = await params;
    const detail = await getEmailTemplateDetail(key);
    return Response.json(detail);
  });
}

/** Master Admin: update appropriate wording, activation and version history. */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireMasterAdmin();
    const { key } = await params;
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError(400, "Enter valid template details.");
    }
    const template = await updateEmailTemplate(actor, key, body as Record<string, unknown>);
    return Response.json({ template });
  });
}
