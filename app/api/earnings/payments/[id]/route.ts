import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  canViewPayment,
  correctPayment,
  getPaymentById,
  voidPayment,
} from "@/lib/earnings";
import { text } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const payment = await getPaymentById(id);
    if (!payment) throw new ApiError(404, "Payment not found.");
    if (!canViewPayment(user, payment)) throw new ApiError(403, "You cannot view this payment record.");
    return Response.json({ payment });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const action = text(body.action);
    const payment = action === "void" ? await voidPayment(user, id, body) : await correctPayment(user, id, body);
    return Response.json({ payment });
  });
}
