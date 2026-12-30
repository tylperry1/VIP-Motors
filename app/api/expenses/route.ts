import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import {
  canSuperviseExpenses,
  createExpense,
  getExpenseTotals,
  listExpenses,
  validateExpenseInput,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import { notifyExpenseReviewRequired } from "@/lib/email-notifications";
import { resolveLocationFilter } from "@/lib/location-filter";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:view");
    const actor: ExpenseAccessActor = {
      id: user.id,
      role: user.role,
      permissions: access.permissions,
      master: access.master,
      allLocations: access.allLocations,
      locationIds: access.locationIds,
    };
    const supervisor = canSuperviseExpenses(actor);
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const mineOnly = url.searchParams.get("mine") === "1";
    const requestedEmployee = url.searchParams.get("employeeId") ?? url.searchParams.get("employee_id") ?? "";
    const employeeId = supervisor ? (mineOnly ? "" : requestedEmployee) : user.id;
    const status = url.searchParams.get("status") ?? "";
    const result = await listExpenses({
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
      category: url.searchParams.get("category") ?? "",
      search: url.searchParams.get("search") ?? "",
      vehicleId: url.searchParams.get("vehicleId") ?? "",
      view: url.searchParams.get("view") ?? "",
      paymentMethod: url.searchParams.get("payment_method") ?? url.searchParams.get("paymentMethod") ?? "",
      location: url.searchParams.get("location") ?? "",
      locationScope: scope,
      vin: url.searchParams.get("vin") ?? "",
      customerId: url.searchParams.get("customerId") ?? "",
      employeeId: isUuid(employeeId) ? employeeId : undefined,
      status,
      employeeOnly: mineOnly ? false : supervisor ? url.searchParams.get("employees") === "1" : true,
      mineUserId: mineOnly && supervisor ? user.id : undefined,
      page: Number(url.searchParams.get("page") ?? "1") || 1,
      pageSize: Number(url.searchParams.get("pageSize") ?? "25") || 25,
    });
    const totals = await getExpenseTotals(scope, isUuid(employeeId) ? employeeId : supervisor ? null : user.id);
    return Response.json({ ...result, totals });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:create");
    const actor: ExpenseAccessActor = {
      id: user.id,
      role: user.role,
      permissions: access.permissions,
      master: access.master,
      allLocations: access.allLocations,
      locationIds: access.locationIds,
    };
    const supervisor = canSuperviseExpenses(actor);
    const body = (await readJson(request)) as Record<string, unknown>;
    const result = validateExpenseInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    if (!supervisor) {
      // Non-supervisory employees create their own expense submissions.
      // The employee form requires a business purpose. API submissions that omit
      // it fall back to the description so older clients and integrations keep
      // working and every submitted expense still has a documented purpose.
      const businessPurpose = optionalText(result.values.business_purpose) || result.values.description;
      let dealershipLocationId = result.values.dealership_location_id;
      if (!dealershipLocationId) {
        const defaults = await query<{ id: string }>(
          `SELECT l.id
             FROM user_locations ul
             JOIN locations l ON l.id = ul.location_id
            WHERE ul.user_id = $1::uuid AND l.active = true
            ORDER BY l.is_dealership DESC, l.name ASC
            LIMIT 1`,
          [user.id],
        );
        dealershipLocationId = defaults[0]?.id ?? null;
      }
      if (!dealershipLocationId) {
        throw new ApiError(400, "Select the associated dealership.", {
          dealership_location_id: "Select the associated dealership.",
        });
      }
      if (!access.allLocations && !access.locationIds.includes(dealershipLocationId)) {
        throw new ApiError(403, "You can only submit expenses for dealerships assigned to you.");
      }
      const actionRaw = optionalText(body.submission_action ?? body.submissionAction) ?? "submit";
      if (!["draft", "submit"].includes(actionRaw)) {
        throw new ApiError(400, "Invalid submission action.");
      }
      const asDraft = actionRaw === "draft";
      const id = await createExpense(
        { ...result.values, business_purpose: businessPurpose, dealership_location_id: dealershipLocationId },
        user.id,
        {
          employeeId: user.id,
          status: asDraft ? "draft" : "submitted",
          submittedAt: !asDraft,
        },
      );
      if (!asDraft) {
        await notifyExpenseReviewRequired(id, user.id).catch(() => undefined);
      }
      return Response.json({ expense: { id, status: asDraft ? "draft" : "submitted" } }, { status: 201 });
    }

    const id = await createExpense(result.values, user.id);
    return Response.json({ expense: { id, status: "approved" } }, { status: 201 });
  });
}
