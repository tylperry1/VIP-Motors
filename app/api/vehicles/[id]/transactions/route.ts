import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { requireVehicleInScope } from "@/lib/record-scope";
import { accessLocationScope } from "@/lib/location-filter";
import { createTitleTransaction, listTitleTransactions } from "@/lib/titles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:view");
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    // Title history follows the user's assigned locations, not the current
    // global view filter, so an existing transaction stays accessible.
    const transactions = await listTitleTransactions(id, accessLocationScope(access));
    return Response.json({ transactions });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to record title activity.");
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const body = await readJson(request);
    // Recording a BMV Submission requires the title edit permission and goes
    // through the dedicated earnings-aware path so it is saved only once.
    if (body.transaction_type === "bmv_submission") {
      throw new ApiError(400, "Use the BMV Submission action to record a BMV submission.");
    }
    const transaction = await createTitleTransaction(id, body, user.id);
    return Response.json({ transaction }, { status: 201 });
  });
}
