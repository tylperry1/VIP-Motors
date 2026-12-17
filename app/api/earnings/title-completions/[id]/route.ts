import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { correctTitleCompletion } from "@/lib/earnings";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const result = await correctTitleCompletion(user, id, body);
    return Response.json(result);
  });
}
