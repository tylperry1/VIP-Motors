import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { searchDeals } from "@/lib/deals";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
    await requireUser();
    const url = new URL(request.url);
    const deals = await searchDeals({
      search: url.searchParams.get("search") ?? "",
      customerId: url.searchParams.get("customerId") ?? "",
      limit: Number(url.searchParams.get("limit") ?? "50") || 50,
    });
    return Response.json({ deals });
  });
}
