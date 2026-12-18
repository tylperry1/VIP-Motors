import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { sendProviderTestEmail } from "@/lib/email";
import {
  disconnectBrevoProvider,
  getEmailProviderAdminData,
  saveBrevoConfiguration,
  testBrevoConnection,
} from "@/lib/email-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Email provider configuration is restricted to Master Admin on the server. */
export async function GET() {
  return apiHandler(async () => {
    await requireMasterAdmin();
    return Response.json({ provider: await getEmailProviderAdminData() });
  }, { module: "email" });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireMasterAdmin();
    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action : "";
    const ip = clientIp(request);
    const actor = { id: user.id, name: user.name, email: user.email };

    if (action === "save" || action === "update_key") {
      const provider = await saveBrevoConfiguration(body, actor, {
        requireKey: action === "update_key",
        ip,
      });
      return Response.json({ provider });
    }
    if (action === "test_connection") {
      const result = await testBrevoConnection(actor, ip);
      return Response.json({ result, provider: await getEmailProviderAdminData() });
    }
    if (action === "test_email") {
      const to = typeof body.to === "string" ? body.to.trim() : "";
      const result = await sendProviderTestEmail({ to, actorName: user.name }, actor, ip);
      return Response.json({ result, provider: await getEmailProviderAdminData() }, { status: 201 });
    }
    if (action === "disconnect") {
      const provider = await disconnectBrevoProvider(actor, ip);
      return Response.json({ provider });
    }
    throw new ApiError(400, "Choose a valid action.");
  }, { request, module: "email" });
}
