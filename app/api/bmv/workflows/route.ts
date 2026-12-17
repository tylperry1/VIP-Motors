import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createBmvWorkflow,
  listBmvWorkflows,
  validateBmvWorkflowInput,
} from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const result = await listBmvWorkflows({
      state: url.searchParams.get("state") ?? "",
      transactionType: url.searchParams.get("transactionType") ?? "",
      status: url.searchParams.get("status") ?? "",
      dealershipLocationId: url.searchParams.get("dealershipLocationId") ?? "",
      bmvLocationId: url.searchParams.get("bmvLocationId") ?? "",
      customer: url.searchParams.get("customer") ?? "",
      vin: url.searchParams.get("vin") ?? "",
      dealNumber: url.searchParams.get("dealNumber") ?? "",
      assignedUserId: url.searchParams.get("assignedUserId") ?? "",
      dateFrom: url.searchParams.get("dateFrom") ?? "",
      dateTo: url.searchParams.get("dateTo") ?? "",
      activeOnly: ["1", "true"].includes(url.searchParams.get("activeOnly") ?? ""),
      includeArchived: ["1", "true"].includes(url.searchParams.get("includeArchived") ?? ""),
      locationScope: scope,
      page: Number(url.searchParams.get("page") ?? "1") || 1,
      pageSize: Number(url.searchParams.get("pageSize") ?? "25") || 25,
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:create");
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateBmvWorkflowInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const { scope } = await resolveLocationFilter();
    const workflow = await createBmvWorkflow(result.values, user, scope);
    return Response.json({ workflow }, { status: 201 });
  });
}
