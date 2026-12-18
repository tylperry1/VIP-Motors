import { ApiError, apiHandler, checkRateLimit, clientKey } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { appOrigin } from "@/lib/app-origin";
import { isEmailTemplateKey } from "@/lib/email/templates";
import { sendTestEmail } from "@/lib/email/service";

export const runtime = "nodejs";

type Params = { params: Promise<{ key: string }> };

/** Master Admin: send a clearly marked test email to the signed-in administrator only. */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireMasterAdmin();
    const { key } = await params;
    if (!isEmailTemplateKey(key)) throw new ApiError(404, "Email template not found.");
    await checkRateLimit(clientKey(request, `email:test:${actor.id}`), 20, 15 * 60 * 1000);
    const { result, recipient } = await sendTestEmail(actor, key, appOrigin(request));
    await recordAuditEvent({
      event_type: "email_template.test_sent",
      actorId: actor.id,
      actorEmail: actor.email,
      ip: clientIp(request),
      details: { templateKey: key, ok: result.ok, status: result.status },
    });
    if (!result.ok) {
      return Response.json(
        { ok: false, recipient, error: result.error ?? "The test email could not be sent." },
        { status: 502 },
      );
    }
    return Response.json({ ok: true, recipient, message: `Test email sent to ${recipient}.` });
  });
}
