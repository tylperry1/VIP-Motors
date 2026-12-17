import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mergeContacts } from "@/lib/contacts";
import { isAdminRole } from "@/lib/roles";
import { optionalText } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:edit");
    const user = await requireUser();
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can merge duplicate contacts.");
    }
    const { id } = await params;
    const body = await readJson(request);
    const sourceContactId = typeof body.source_contact_id === "string" ? body.source_contact_id : "";
    if (!sourceContactId) throw new ApiError(400, "Choose the duplicate contact to merge into this contact.");
    const reason = optionalText(body.reason);
    const contact = await mergeContacts(id, sourceContactId, user, reason);
    return Response.json({ contact });
  });
}
