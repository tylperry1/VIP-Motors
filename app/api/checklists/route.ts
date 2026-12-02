import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listChecklists } from "@/lib/checklists";

export async function GET() {
  return apiHandler(async () => {
    await requireUser();
    return Response.json({ checklists: await listChecklists() });
  });
}
