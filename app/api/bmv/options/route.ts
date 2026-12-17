import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getBmvOptions } from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const options = await getBmvOptions();
    return Response.json(options);
  });
}
