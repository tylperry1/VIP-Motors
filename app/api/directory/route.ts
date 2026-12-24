import { ApiError, apiHandler } from "@/lib/api";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { listDirectoryRecords, type DirectoryRecordType } from "@/lib/directory";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const access = await loadAccessContext(user);
    const allowedTypes: DirectoryRecordType[] = [];
    if (accessHas(access, "customers:view")) {
      allowedTypes.push("customer", "contact");
    }
    if (accessHas(access, "dealers:view")) allowedTypes.push("dealer");
    if (accessHas(access, "bmv:view")) allowedTypes.push("bmv_office");
    if (accessHas(access, "administration:view") || accessHas(access, "administration:manage")) {
      allowedTypes.push("location");
    }
    if (allowedTypes.length === 0) throw new ApiError(403, "You do not have permission to view the directory.");

    const url = new URL(request.url);
    const location = await resolveLocationFilter(url.searchParams.getAll("locations"), access);
    const result = await listDirectoryRecords(
      {
        search: url.searchParams.get("search") ?? "",
        type: url.searchParams.get("type") ?? "",
        state: url.searchParams.get("state") ?? "",
        dealership: url.searchParams.get("dealership") ?? "",
        active: url.searchParams.get("active") ?? "active",
        sort: url.searchParams.get("sort") ?? "",
        dir: url.searchParams.get("dir") ?? "",
        page: Number(url.searchParams.get("page") ?? "1") || 1,
        pageSize: Number(url.searchParams.get("pageSize") ?? "25") || 25,
      },
      { allowedTypes, locationScope: location.scope },
    );
    return Response.json({ ...result, allowedTypes });
  });
}
