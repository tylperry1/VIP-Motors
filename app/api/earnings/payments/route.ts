import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { listPayments, recordPayment, sanitizePaymentForTitleComp } from "@/lib/earnings";
import { canAccessTitleCompensation } from "@/lib/roles";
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
    const rawPayments = await listPayments({
      userId,
      weekStart: url.searchParams.get("weekStart") ?? undefined,
      weekFrom: url.searchParams.get("from") ?? undefined,
      weekTo: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit")) || 500,
    });
    const canSeeTitleComp = access.master || canAccessTitleCompensation(access.role);
    const payments = canSeeTitleComp ? rawPayments : rawPayments.map(sanitizePaymentForTitleComp);
    return Response.json({ payments });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("payments:create");
    const body = await readJson(request);
    const payment = await recordPayment(user, body);
    const canSeeTitleComp = access.master || canAccessTitleCompensation(access.role);
    return Response.json(
      { payment: canSeeTitleComp ? payment : sanitizePaymentForTitleComp(payment) },
      { status: 201 },
    );
  });
}
