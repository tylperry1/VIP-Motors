import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { findDuplicateCustomers } from "@/lib/customers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const duplicates = await findDuplicateCustomers({
      phone: url.searchParams.get("phone") ?? "",
      email: url.searchParams.get("email") ?? "",
      excludeId: url.searchParams.get("excludeId") ?? "",
    });
    return Response.json({ duplicates });
  });
}
