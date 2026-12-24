import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { findVehicleDuplicates, scanDuplicateCandidates } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("vehicles:view");
    const url = new URL(request.url);
    if (url.searchParams.get("scan") === "1") {
      const candidates = await scanDuplicateCandidates(access);
      return Response.json({ candidates });
    }
    const result = await findVehicleDuplicates(
      {
        vin: url.searchParams.get("vin") ?? "",
        year: url.searchParams.get("year") ?? "",
        make: url.searchParams.get("make") ?? "",
        model: url.searchParams.get("model") ?? "",
        dealershipLocation: url.searchParams.get("dealershipLocation") ?? "",
        excludeId: url.searchParams.get("excludeId") ?? "",
      },
      access,
    );
    return Response.json(result);
  });
}
