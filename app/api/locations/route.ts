import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createLocation, listLocations, validateLocationInput } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:view");
    await requireUser();
    const url = new URL(request.url);
    const includeInactive = ["1", "true"].includes(url.searchParams.get("includeInactive") ?? "");
    const locations = await listLocations({
      search: url.searchParams.get("search") ?? "",
      includeInactive,
    });
    return Response.json({ locations });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    if (!isAdminRole(user.role)) throw new ApiError(403, "Only administrators can manage dealership locations.");
    const body = await readJson(request);
    const result = validateLocationInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const { location, created } = await createLocation(result.values, user.id);
    return Response.json({ location }, { status: created ? 201 : 200 });
  });
}
