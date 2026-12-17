import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDeadlineRecord, recordDeadlinePayment } from "@/lib/title-deadlines";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    await recordDeadlinePayment(id, body, user.id);
    const record = await getDeadlineRecord(id);
    return Response.json({ ok: true, record });
  });
}
