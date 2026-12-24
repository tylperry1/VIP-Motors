import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { dealerFormFields, getDealer, updateDealer, validateDealerInput } from "@/lib/dealers";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("dealers:view");
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Dealer not found.");
    const dealer = await getDealer(id);
    if (!dealer) throw new ApiError(404, "Dealer not found.");
    return Response.json({ dealer, form_fields: dealerFormFields(dealer) });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("dealers:edit");
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Dealer not found.");
    const body = await readJson(request);
    const result = validateDealerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const dealer = await updateDealer(id, result.values);
    return Response.json({ dealer });
  });
}
