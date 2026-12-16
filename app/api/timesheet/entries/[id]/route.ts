import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteEntry, updateEntry } from "@/lib/timesheet";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const entry = await updateEntry(id, body, user);
    return Response.json({ entry });
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = body && typeof body === "object" ? (body as Record<string, unknown>).reason : undefined;
    await deleteEntry(id, { reason }, user);
    return Response.json({ ok: true });
  });
}
