import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { listVehicleCandidates } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("vehicles:view");
    const url = new URL(request.url);
    const rawIds = url.searchParams.getAll("ids").flatMap((value) => value.split(","));
    const candidates = await listVehicleCandidates({
      search: url.searchParams.get("search") ?? "",
      ids: rawIds.filter(Boolean),
      access,
    });
    return Response.json({ candidates });
  });
}
