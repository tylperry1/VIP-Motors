import { timingSafeEqual } from "node:crypto";
import { apiHandler } from "@/lib/api";
import { runScheduledEmailJobs } from "@/lib/email/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(request: Request): "ok" | "unconfigured" | "denied" {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return "unconfigured";
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return "denied";
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "denied";
}

async function handle(request: Request): Promise<Response> {
  return apiHandler(async () => {
    const auth = isAuthorized(request);
    if (auth === "unconfigured") {
      return Response.json({ error: "Scheduled email jobs are not configured. Set CRON_SECRET." }, { status: 503 });
    }
    if (auth === "denied") {
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    }
    const url = new URL(request.url);
    const rawJob = url.searchParams.get("job") ?? "daily";
    const job = ["all", "daily", "deadlines", "weekly"].includes(rawJob) ? (rawJob as "all" | "daily" | "deadlines" | "weekly") : "daily";
    const runHealthChecks = job === "daily" || job === "all" || url.searchParams.get("health") === "1";
    const weekStart = url.searchParams.get("weekStart") ?? undefined;
    const result = await runScheduledEmailJobs({ job, runHealthChecks, weekStart });
    return Response.json({ ok: result.errors.length === 0, job, ...result });
  }, { request, module: "email" });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
