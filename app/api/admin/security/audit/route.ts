import { apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { query } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireMasterAdmin();

    const url = new URL(request.url);
    const type = (url.searchParams.get("type") ?? "").trim();
    const requested = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 200) : 50;

    const events = type
      ? await query(
          `SELECT id, event_type, actor_email, target_email, details, ip, created_at
           FROM audit_log WHERE event_type = $1 ORDER BY created_at DESC LIMIT $2`,
          [type, limit],
        )
      : await query(
          `SELECT id, event_type, actor_email, target_email, details, ip, created_at
           FROM audit_log ORDER BY created_at DESC LIMIT $1`,
          [limit],
        );

    return Response.json({ events });
  });
}
