import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { recordPayment } from "@/lib/earnings";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("payments:view");
    const url = new URL(request.url);
    const requestedUserId = url.searchParams.get("userId") ?? "";
    const canSeeAll = access.master || access.permissions.has("*") || access.permissions.has("payments:view_all") || access.permissions.has("payments:manage");
    if (requestedUserId && requestedUserId !== user.id && !canSeeAll) {
      throw new ApiError(403, "You can only view your own payment history.");
    }
    // Never trust a browser-supplied employee id for another employee.
    const userId = canSeeAll
      ? requestedUserId && isUuid(requestedUserId)
        ? requestedUserId
        : undefined
      : user.id;
    const payments = await (await import("@/lib/earnings")).listPayments({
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
    const { user } = await requireAccess("payments:create");
    const body = await readJson(request);
    const payment = await recordPayment(user, body);
    return Response.json({ payment }, { status: 201 });
  });
}
