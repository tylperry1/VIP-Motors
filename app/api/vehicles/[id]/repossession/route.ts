import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { requireVehicleInScope } from "@/lib/record-scope";
import { recordVehicleRepossession } from "@/lib/repossessions";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Records a repossession as a vehicle lifecycle event. It keeps the previous
 * customer association, optionally updates vehicle status and vehicle location,
 * and creates a new title transaction only after the user confirms the action.
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess(
      "titles:edit",
      "You do not have permission to record a repossession.",
    );
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const body = (await readJson(request)) as Record<string, unknown>;
    const { transaction } = await recordVehicleRepossession(id, user, body, {
      scope: accessLocationScope(access).mode,
    });
    return Response.json({ transaction }, { status: 201 });
  }, { request, module: "vehicles" });
}
