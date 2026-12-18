import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import { getEmailConfig, renderPreview, sendTestEmail } from "@/lib/email";
import { emailTemplateDefinition } from "@/lib/email-templates";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const body = await readJson(request);
    if (body.preview_only === true) {
      await requireAccess("administration:view");
      const type = typeof body.type === "string" && emailTemplateDefinition(body.type) ? body.type : "password_reset";
      const preview = await renderPreview(type, body.variables && typeof body.variables === "object" ? (body.variables as Record<string, unknown>) : undefined);
      return Response.json({ preview });
    }
    const { user } = await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can send test email.");
    const to = (typeof body.to === "string" && body.to.trim() ? body.to.trim() : user.email).toLowerCase();
    // Test messages may go only to the requesting administrator or another active
    // account that explicitly holds email/administration access. Never customers.
    if (to !== user.email.toLowerCase()) {
      const allowed = await query<{ allowed: boolean }>(
        `SELECT (u.role = 'master_admin' OR COALESCE(u.role_key, u.role) = 'master_admin' OR EXISTS (
           SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
            JOIN roles r ON r.id = rp.role_id
            WHERE r.key = COALESCE(u.role_key, u.role) AND p.module = 'administration' AND p.action IN ('view','manage')
         )) AS allowed
           FROM users u WHERE lower(u.email) = $1 AND u.is_active = true LIMIT 1`,
        [to],
      );
      if (!allowed[0]?.allowed) return Response.json({ error: "Test emails can be sent only to an authorized administrator address." }, { status: 403 });
    }
    const result = await sendTestEmail({ to, actorName: user.name });
    const config = await getEmailConfig();
    return Response.json({ result, config: { provider: config.provider, providerConfigured: config.providerConfigured } }, { status: 201 });
  }, { request, module: "email" });
}
