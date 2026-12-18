import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { sendAdministrativeAnnouncementEmail } from "@/lib/email/jobs";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can publish announcements.");
    const body = await readJson(request);
    const result = await sendAdministrativeAnnouncementEmail(user, {
      subject: String(body.subject ?? ""),
      message: String(body.message ?? ""),
    });
    return Response.json(result, { status: 201 });
  }, { request, module: "email" });
}
