import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import {
  createCentralLocation,
  listCentralLocationDealers,
  listCentralLocationOptions,
  listCentralLocations,
} from "@/lib/central-locations";
import { isAdminRole } from "@/lib/roles";
import { text } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:view", "You do not have permission to view locations.");
    const url = new URL(request.url);
    if (url.searchParams.get("options") === "1") {
      return Response.json({ options: await listCentralLocationOptions() });
    }
    const filters = {
      search: url.searchParams.get("search") ?? "",
      category: url.searchParams.get("category") ?? "",
      state: url.searchParams.get("state") ?? "",
      dealer: url.searchParams.get("dealer") ?? "",
      organization: url.searchParams.get("organization") ?? "",
      active: url.searchParams.get("active") ?? "",
    };
    const result = await listCentralLocations(filters);
    const dealers = await listCentralLocationDealers();
    return Response.json({
      ...result,
      dealers,
      filters: {
        category: filters.category,
        state: filters.state.toUpperCase(),
        dealer: filters.dealer,
        organization: filters.organization,
        active: filters.active || "all",
        search: filters.search,
      },
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit", "You do not have permission to manage locations.");
    const user = await requireUser();
    const body = await readJson(request);
    const source = text(body.source) === "bmv" ? "bmv" : "location";
    if (source === "location" && !isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can manage dealership and central locations.");
    }
    const result = await createCentralLocation(source, body, user.id);
    return Response.json({ ok: true, ...result, location: result.record }, { status: result.created ? 201 : 200 });
  });
}
