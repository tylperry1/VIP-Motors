import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { createTransfer, listTransfers, validateTransferInput } from "@/lib/transfers";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("transfers:view");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const transfers = await listTransfers({
      status: url.searchParams.get("status") ?? "",
      outstanding: url.searchParams.get("outstanding") === "1",
      search: url.searchParams.get("search") ?? "",
      locationScope: scope,
    });
    return Response.json({ transfers });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("transfers:create");
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateTransferInput(body, { requireDeadlineFields: true });
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const id = await createTransfer(result.values, user.id);
    return Response.json({ transfer: { id } }, { status: 201 });
  });
}
