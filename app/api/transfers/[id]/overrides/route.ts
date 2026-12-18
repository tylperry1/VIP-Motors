import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { canSupervise } from "@/lib/roles";
import { applyDeadlineOverride, getDeadlineRecord } from "@/lib/title-deadlines";
import { accessHas, loadAccessContext } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const access = await loadAccessContext(user);
    if (!canSupervise(user.role) && !accessHas(access, "transfers:approve")) {
      throw new ApiError(403, "Only managers and administrators can override customer title deadlines.");
    }
    const { id } = await params;
    const { assertRecordLocation } = await import("@/lib/record-scope");
    await assertRecordLocation(id, "transfer");
    const body = await readJson(request);
    await applyDeadlineOverride(id, body, user);
    const record = await getDeadlineRecord(id);
    return Response.json({ ok: true, record });
  });
}
