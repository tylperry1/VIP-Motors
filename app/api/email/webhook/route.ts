import { apiHandler, jsonError } from "@/lib/api";
import { processEmailWebhook } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Secure Brevo/Resend webhook receiver. Unauthenticated requests are rejected. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const rawBody = await request.text();
    if (rawBody.length > 200_000) return jsonError(413, "Webhook body is too large.");
    const result = await processEmailWebhook(rawBody, request.headers, new URL(request.url));
    if (!result.ok) return jsonError(401, result.error ?? "Invalid webhook.");
    return Response.json({ ok: true, duplicate: Boolean(result.duplicate) });
  });
}
