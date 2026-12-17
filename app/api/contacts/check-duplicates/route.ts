import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { checkContactDuplicates } from "@/lib/contacts";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
    await requireUser();
    const url = new URL(request.url);
    const duplicates = await checkContactDuplicates({
      first_name: url.searchParams.get("first_name"),
      last_name: url.searchParams.get("last_name"),
      name: url.searchParams.get("name"),
      business_name: url.searchParams.get("business_name"),
      phone: url.searchParams.get("phone"),
      email: url.searchParams.get("email"),
      excludeContactId: url.searchParams.get("excludeContactId"),
      excludeCustomerId: url.searchParams.get("excludeCustomerId"),
      excludeDealerId: url.searchParams.get("excludeDealerId"),
      role: url.searchParams.get("role"),
    });
    return Response.json({ duplicates });
  });
}
