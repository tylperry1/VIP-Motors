import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { permanentDeleteBulkRecords } from "@/lib/bulk-actions";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    const body = await readJson(request);
    const result = await permanentDeleteBulkRecords(user, body.recordType, body.ids, {
      confirm: body.confirm === true,
      deletedOnly: body.deletedOnly === true,
    });
    return Response.json(result);
  });
}
