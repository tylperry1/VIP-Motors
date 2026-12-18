import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { clientIp } from "@/lib/audit";
import { completePasswordReset } from "@/lib/password-reset";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await checkRateLimit(clientKey(request, "reset-password"), 10, 15 * 60 * 1000);
    const body = await readJson(request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[a-f0-9]{64}$/.test(token)) {
      throw new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
    }
    const result = await completePasswordReset(token, password, { ip: clientIp(request) });
    return Response.json({ ok: true, userId: result.userId });
  }, { request, module: "authentication" });
}
