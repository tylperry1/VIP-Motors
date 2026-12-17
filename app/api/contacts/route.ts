import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listContacts } from "@/lib/contacts";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const contacts = await listContacts({
      search: url.searchParams.get("search") ?? "",
      role: url.searchParams.get("role") ?? "",
      state: url.searchParams.get("state") ?? "",
      location: url.searchParams.get("location") ?? "",
      active: url.searchParams.get("active") ?? "active",
      locationScope: scope,
      limit: Number(url.searchParams.get("limit") ?? "300") || 300,
    });
    return Response.json({ contacts });
  });
}
