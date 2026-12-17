import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listPayments, recordPayment } from "@/lib/earnings";
import { canSupervise } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const url = new URL(request.url);
    const requestedUserId = url.searchParams.get("userId") ?? "";
    if (requestedUserId && requestedUserId !== user.id && !canSupervise(user.role)) {
      throw new ApiError(403, "You can only view your own payment history.");
    }
    const userId = requestedUserId && isUuid(requestedUserId) ? requestedUserId : canSupervise(user.role) && !requestedUserId ? undefined : user.id;
    const payments = await listPayments({
      userId,
      weekStart: url.searchParams.get("weekStart") ?? undefined,
      weekFrom: url.searchParams.get("from") ?? undefined,
      weekTo: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit")) || 500,
    });
    return Response.json({ payments });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const payment = await recordPayment(user, body);
    return Response.json({ payment }, { status: 201 });
  });
}
