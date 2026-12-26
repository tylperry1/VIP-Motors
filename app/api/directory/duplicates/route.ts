import { ApiError, apiHandler } from "@/lib/api";
import { accessHas, requireAccess } from "@/lib/access";
import { isAdminRole } from "@/lib/roles";
import { listDirectoryDuplicateGroups, listDirectoryMergeLogs } from "@/lib/directory";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("customers:view");
    if (!isAdminRole(user.role) && !accessHas(access, "administration:manage")) {
      throw new ApiError(403, "Only administrators can review possible duplicate records.");
    }
    const [groups, mergeLog] = await Promise.all([listDirectoryDuplicateGroups(), listDirectoryMergeLogs(100)]);
    return Response.json({ groups, mergeLog });
  });
}
