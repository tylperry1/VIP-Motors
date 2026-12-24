import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { createCustomerNote, listCustomerNotes } from "@/lib/customer-notes";
import { assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:view", "You do not have permission to view customers.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const notes = await listCustomerNotes(id);
    return Response.json({ notes });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const note = await createCustomerNote(id, body.body, user);
    return Response.json({ note }, { status: 201 });
  });
}
