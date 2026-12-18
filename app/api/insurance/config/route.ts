import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { listInsuranceStateRules, updateInsuranceStateRule, updateInsuranceWorkflowStage } from "@/lib/insurance";
import { listCustodyAndStages } from "@/lib/insurance-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("administration:view");
    const [stateRules, stages] = await Promise.all([listInsuranceStateRules(), listCustodyAndStages()]);
    return Response.json({ state_rules: stateRules, stages: stages.stages });
  });
}

/** Configure workflow stages and state-specific branding/document rules. */
export async function PUT(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("administration:manage", "Only authorized administrators can configure insurance workflow rules.");
    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "stage") {
      const stage = await updateInsuranceWorkflowStage(body, user);
      return Response.json({ stage });
    }
    if (action === "state_rule") {
      const rule = await updateInsuranceStateRule(body, user);
      return Response.json({ state_rule: rule });
    }
    throw new ApiError(400, "Choose a valid configuration action.");
  }, { request, module: "insurance" });
}
