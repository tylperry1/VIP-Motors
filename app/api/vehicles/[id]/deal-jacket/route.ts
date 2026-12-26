import { ApiError, apiHandler, readJson } from "@/lib/api";
import { accessHasAny, requireAccess } from "@/lib/access";
import { applyDealJacketOverrides, buildDealJacketData, dealJacketFilename, type DealJacketOverrides } from "@/lib/deal-jacket";
import { renderDealJacketPdf } from "@/lib/deal-jacket-pdf";
import { requireVehicleInScope } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";
import { vehicleQrScanUrl } from "@/lib/vehicle-qr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccess("vehicles:view", "You do not have permission to view deal jackets.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id);
    const url = new URL(request.url);
    const dealId = url.searchParams.get("dealId");
    const result = await buildDealJacketData({
      vehicleId: id,
      dealId,
      canViewCustomerInfo: accessHasAny(access, ["customers:view", "customers:edit"]),
    });
    return Response.json({
      ...result,
      permissions: {
        canViewCustomerInfo: accessHasAny(access, ["customers:view", "customers:edit"]),
        canSave: accessHasAny(access, ["documents:create"]),
      },
    });
  }, { request, module: "vehicles_titles" });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccess("vehicles:view", "You do not have permission to generate deal jackets.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id);
    const body = await readJson(request);
    const dealId = typeof body.dealId === "string" ? body.dealId : null;
    const result = await buildDealJacketData({
      vehicleId: id,
      dealId,
      canViewCustomerInfo: accessHasAny(access, ["customers:view", "customers:edit"]),
      requireDealSelection: true,
    });
    const data = applyDealJacketOverrides(result.data, body as DealJacketOverrides);
    const pdf = renderDealJacketPdf(data, { qrUrl: vehicleQrScanUrl(request, id) });
    const filename = dealJacketFilename(data);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(pdf.length),
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }, { request, module: "vehicles_titles" });
}
