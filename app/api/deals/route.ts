import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { searchDeals } from "@/lib/deals";
import { isUuid } from "@/lib/validation";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const params = new URL(request.url).searchParams;
    const search = params.get("search") ?? "";
    const customerId = params.get("customerId") ?? "";
    return Response.json({ deals: await searchDeals(search, 12, isUuid(customerId) ? customerId : "") });
  });
}
