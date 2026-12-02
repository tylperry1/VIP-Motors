import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listTitleSubmissions } from "@/lib/titles-out";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const result = await listTitleSubmissions({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "",
      bmvState: url.searchParams.get("bmvState") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
      pageSize: Number(url.searchParams.get("pageSize") ?? "") || undefined,
    });
    return Response.json(result);
  });
}
