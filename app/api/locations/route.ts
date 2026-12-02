import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireUser();
    const locations = await listLocations();
    return Response.json({ locations });
  });
}
