import { createHash } from "node:crypto";
import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { appOrigin } from "@/lib/app-origin";
import { clientIp } from "@/lib/audit";
import { logPasswordResetEvent, requestPasswordReset } from "@/lib/password-reset";

export const runtime = "nodejs";

const GENERIC_MESSAGE = "If an active VIP Motors account matches that email address, a password reset link has been queued. Check your inbox. The link expires in 60 minutes.";

/** Generic self-service password reset request. Never reveals whether an account exists. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 320) : "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(400, "Enter a valid email address.", { email: "Enter a valid email address." });
    }

    // Limit both per-address and per-client volume without revealing account state.
    const emailKey = createHash("sha256").update(email).digest("hex").slice(0, 24);
    let allowed = true;
    try {
      await checkRateLimit(`forgot-password:email:${emailKey}`, 4, 15 * 60 * 1000);
      await checkRateLimit(clientKey(request, "forgot-password"), 12, 15 * 60 * 1000);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        await logPasswordResetEvent("rate_limited");
        allowed = false;
      } else {
        throw error;
      }
    }
    if (allowed) {
      await requestPasswordReset(email, appOrigin(request), clientIp(request));
    }
    // Always the same response body and status for known, unknown, and rate-limited addresses.
    return Response.json({ ok: true, message: GENERIC_MESSAGE });
  }, { request, module: "authentication" });
}
