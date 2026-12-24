import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { resolveLocationFilter } from "@/lib/location-filter";
import {
  createVehicle,
  listVehicles,
  searchVehicleOptions,
  validateVehicleInput,
} from "@/lib/vehicles";
import { requireAccess } from "@/lib/access";
import { canCreateDuplicateVinException } from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";

async function findLocationIdByName(name: string | null): Promise<string | null> {
  const value = (name ?? "").trim();
  if (!value) return null;
  const rows = await query<{ id: string }>(
    "SELECT id FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [value],
  );
  return rows[0]?.id ?? null;
}

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("vehicles:view");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    if (url.searchParams.get("options") === "1") {
      const options = await searchVehicleOptions(
        url.searchParams.get("search") ?? "",
        url.searchParams.get("customerId") ?? "",
        scope,
      );
      return Response.json({ options });
    }
    const result = await listVehicles({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "",
      holder: url.searchParams.get("holder") ?? "",
      titleStatus: url.searchParams.get("titleStatus") ?? "",
      location: url.searchParams.get("location") ?? "",
      vehicleLocation: url.searchParams.get("vehicleLocation") ?? "",
      titleLocation: url.searchParams.get("titleLocation") ?? "",
      locationScope: scope,
      page: Number(url.searchParams.get("page") ?? "1") || 1,
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("vehicles:create");
    const body = await readJson(request);
    const result = validateVehicleInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    if (!access.allLocations) {
      const locationId = await findLocationIdByName(result.values.dealership_location);
      if (!locationId || !access.locationIds.includes(locationId)) {
        throw new ApiError(403, "You can only use dealership locations assigned to you.", {
          dealership_location: "Select a dealership location assigned to you.",
        });
      }
    }
    let duplicateExceptionReason: string | null = null;
    if (body.duplicate_exception === true || body.duplicate_exception === "true") {
      if (!canCreateDuplicateVinException(user.role)) {
        throw new ApiError(403, "Only managers and administrators can approve a duplicate VIN exception.");
      }
      const reason = typeof body.duplicate_exception_reason === "string" ? body.duplicate_exception_reason.trim() : "";
      if (reason.length < 8) {
        throw new ApiError(400, "Enter a documented reason for the duplicate VIN exception.", {
          duplicate_exception_reason: "Enter at least 8 characters.",
        });
      }
      duplicateExceptionReason = reason;
    }
    const id = await createVehicle(result.values, user.id, { duplicateExceptionReason });
    return Response.json({ vehicle: { id } }, { status: 201 });
  });
}
