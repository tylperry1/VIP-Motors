import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listVehicleMerges } from "@/lib/vehicle-management";
import { canReviewVehicleMergeHistory } from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const user = await requireUser();
    if (!canReviewVehicleMergeHistory(user.role)) {
      throw new ApiError(403, "Merge history review is restricted to Master Admin.");
    }
    const merges = await listVehicleMerges();
    return Response.json({ merges });
  });
}
