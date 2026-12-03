import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createTotalLossCase,
  getTotalLossCase,
  listTotalLossCases,
  validateTotalLoss,
} from "@/lib/total-loss";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const params = new URL(request.url).searchParams;
    const result = await listTotalLossCases({
      status: params.get("status") ?? "",
      locationId: params.get("location") ?? "",
      insurance: params.get("insurance") ?? "",
      customer: params.get("customer") ?? "",
      vin: params.get("vin") ?? "",
      page: Number(params.get("page") ?? 1),
      pageSize: 25,
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateTotalLoss(body, { requireVehicle: true });
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const id = await createTotalLossCase(result.values, user.id);
    const totalLossCase = await getTotalLossCase(id);
    return Response.json({ case: totalLossCase }, { status: 201 });
  });
}
