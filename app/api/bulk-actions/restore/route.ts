import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { restoreBulkRecords } from "@/lib/bulk-actions";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = await restoreBulkRecords(user, body.recordType, body.ids);
    return Response.json(result);
  });
}
