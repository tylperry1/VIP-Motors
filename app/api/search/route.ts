import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { globalSearch } from "@/lib/search";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return Response.json(await globalSearch(query));
  });
}
