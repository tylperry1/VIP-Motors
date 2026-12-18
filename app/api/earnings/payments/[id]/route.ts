import { ApiError, apiHandler, readJson } from "@/lib/api";
import { canViewAllEarnings, requireAccess } from "@/lib/access";
import { correctPayment, getPaymentById, sanitizePaymentForTitleComp, voidPayment } from "@/lib/earnings";
import { canAccessTitleCompensation } from "@/lib/roles";
import { text } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("payments:view");
    const { id } = await params;
    const payment = await getPaymentById(id);
    if (!payment) throw new ApiError(404, "Payment not found.");
    if (payment.user_id !== user.id && !canViewAllEarnings(access, "payments")) {
      throw new ApiError(403, "You cannot view this payment record.");
    }
    const canSeeTitleComp = access.master || canAccessTitleCompensation(access.role);
    return Response.json({ payment: canSeeTitleComp ? payment : sanitizePaymentForTitleComp(payment) });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("payments:edit");
    const { id } = await params;
    const body = await readJson(request);
    const action = text(body.action);
    if (action === "void") {
      await requireAccess("payments:approve", "Only managers and administrators can void payments.");
    }
    const payment = action === "void" ? await voidPayment(user, id, body) : await correctPayment(user, id, body);
    const canSeeTitleComp = access.master || canAccessTitleCompensation(access.role);
    return Response.json({ payment: canSeeTitleComp ? payment : sanitizePaymentForTitleComp(payment) });
  });
}
