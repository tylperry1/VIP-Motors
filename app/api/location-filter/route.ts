import { cookies } from "next/headers";
import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  LOCATION_FILTER_COOKIE,
  listDealershipLocations,
  parseGlobalLocationSelection,
} from "@/lib/location-filter";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const body = await readJson(request);
    const raw = typeof body.value === "string" ? body.value.trim() : "";
    const locations = await listDealershipLocations();
    const selection = parseGlobalLocationSelection(raw, locations);
    if (raw && raw !== "all" && raw !== "unassigned" && selection.kind !== "location") {
      throw new ApiError(400, "Select an active dealership location from the Location Directory.");
    }
    const store = await cookies();
    store.set(LOCATION_FILTER_COOKIE, selection.value, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return Response.json({ ok: true, selection });
  });
}
