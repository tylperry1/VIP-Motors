import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { findDuplicateCustomers } from "@/lib/customers";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
    await requireUser();
    const url = new URL(request.url);
    const duplicates = await findDuplicateCustomers({
      phone: url.searchParams.get("phone") ?? "",
      email: url.searchParams.get("email") ?? "",
      first_name: url.searchParams.get("first_name") ?? "",
      last_name: url.searchParams.get("last_name") ?? "",
      name: url.searchParams.get("name") ?? "",
      business_name: url.searchParams.get("business_name") ?? "",
      excludeId: url.searchParams.get("excludeId") ?? "",
      excludeContactId: url.searchParams.get("excludeContactId") ?? "",
    });
    return Response.json({ duplicates });
  });
}
