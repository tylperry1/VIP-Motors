import { apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { reverseVehicleMerge } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireMasterAdmin();
    const { id } = await params;
    const body = await readJson(request);
    const result = await reverseVehicleMerge(user, id, {
      reason: body.reason,
      confirm: body.confirm,
      confirmText: body.confirmText,
    });
    return Response.json(result);
  });
}
