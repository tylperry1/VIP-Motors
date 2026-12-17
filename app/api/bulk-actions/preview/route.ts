import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { previewBulkAction } from "@/lib/bulk-actions";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    const body = await readJson(request);
    const preview = await previewBulkAction(user, body.recordType, body.ids, {
      includeDeleted: body.includeDeleted === true,
    });
    return Response.json({ preview });
  });
}
