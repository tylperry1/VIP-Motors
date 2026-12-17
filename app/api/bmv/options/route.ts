import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getBmvOptions } from "@/lib/bmv-documents";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireUser();
    const options = await getBmvOptions();
    return Response.json(options);
  });
}
