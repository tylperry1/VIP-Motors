import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { canSupervise } from "@/lib/roles";
import { applyDeadlineOverride, getDeadlineRecord } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("transfers:approve", "Only managers and administrators can override customer title deadlines.");
    const user = await requireUser();
    const { id } = await params;
    const { assertRecordLocation } = await import("@/lib/record-scope");
    await assertRecordLocation(id, "transfer");
    const body = await readJson(request);
    await applyDeadlineOverride(id, body, user);
    const record = await getDeadlineRecord(id);
    return Response.json({ ok: true, record });
  });
}
