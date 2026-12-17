import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDeadlineRecord } from "@/lib/title-deadlines";
import { getTransfer, updateTransfer, validateTransferInput } from "@/lib/transfers";
import { requireAccess } from "@/lib/access";
import { assertRecordLocation } from "@/lib/record-scope";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("transfers:view");
    await requireUser();
    const { id } = await params;
    await assertRecordLocation(id, "transfer");
    const transfer = await getTransfer(id);
    if (!transfer) throw new ApiError(404, "Transfer not found.");
    const deadline = await getDeadlineRecord(id);
    return Response.json({ transfer: { ...transfer, deadline } });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("transfers:edit");
    const user = await requireUser();
    const { id } = await params;
    await assertRecordLocation(id, "transfer");
    const body = await readJson(request);
    const result = validateTransferInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    await updateTransfer(id, result.values, user.id);
    const deadline = await getDeadlineRecord(id);
    return Response.json({ ok: true, deadline });
  });
}
