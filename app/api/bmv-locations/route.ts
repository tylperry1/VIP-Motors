import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createBmvLocation, listBmvLocations, validateBmvLocationInput } from "@/lib/bmv-locations";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const url = new URL(request.url);
    const includeInactive = ["1", "true"].includes(url.searchParams.get("includeInactive") ?? "");
    const locations = await listBmvLocations({
      search: url.searchParams.get("search") ?? "",
      state: url.searchParams.get("state") ?? "",
      includeInactive,
    });
    return Response.json({ locations });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateBmvLocationInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const { location, created } = await createBmvLocation(result.values, user.id);
    return Response.json({ location, created }, { status: created ? 201 : 200 });
  });
}
