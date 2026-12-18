import { apiHandler, readJson } from "@/lib/api";
import { requireAccessAny } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { createInsuranceIntake, getInsuranceSummary, listInsuranceTransactions } from "@/lib/insurance";
import { listCustodyAndStages } from "@/lib/insurance-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccessAny(["titles:view", "vehicles:view"]);
    const url = new URL(request.url);
    const scope = accessLocationScope(access);
    const [transactions, summary, stages] = await Promise.all([
      listInsuranceTransactions({
        view: url.searchParams.get("view") ?? "all",
        search: url.searchParams.get("search") ?? "",
        assignedEmployeeId: url.searchParams.get("assigned_employee_id") ?? "",
        scope,
      }),
      getInsuranceSummary(scope),
      listCustodyAndStages(),
    ]);
    return Response.json({ transactions, summary, stages });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["titles:create", "titles:edit"]);
    const body = await readJson(request);
    const detail = await createInsuranceIntake(body, user, accessLocationScope(access));
    if (!detail) return Response.json({ error: "Could not create insurance transaction." }, { status: 500 });
    return Response.json({ transaction: detail }, { status: 201 });
  }, { request, module: "insurance" });
}

