import { apiHandler } from "@/lib/api";
import { deleteAttachment } from "@/lib/attachments";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    await deleteAttachment(id, user.id);
    return Response.json({ ok: true });
  });
}
