import ExcelJS from "exceljs";
import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listVehiclesForExport } from "@/lib/vehicles";
import { statusLabel } from "@/lib/constants";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const rows = await listVehiclesForExport({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "",
      state: url.searchParams.get("state") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      saleStatus: url.searchParams.get("saleStatus") ?? "",
      bmvState: url.searchParams.get("bmvState") ?? "",
      purchaseFrom: url.searchParams.get("purchaseFrom") ?? "",
      purchaseTo: url.searchParams.get("purchaseTo") ?? "",
      sort: url.searchParams.get("sort") ?? "",
      dir: url.searchParams.get("dir") ?? "",
      titleQueue: url.searchParams.get("view") === "title" || url.searchParams.get("titleQueue") === "1",
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "VIP Motors Title Tracker";
    const sheet = workbook.addWorksheet("Titles");
    sheet.columns = [
      { header: "Deal Number", key: "deal_number", width: 16 },
      { header: "Customer Name", key: "customer_name", width: 26 },
      { header: "Phone Number", key: "customer_phone", width: 18 },
      { header: "Vehicle Year", key: "year", width: 12 },
      { header: "Vehicle Make", key: "make", width: 16 },
      { header: "Vehicle Model", key: "model", width: 18 },
      { header: "VIN", key: "vin", width: 22 },
      { header: "Customer State", key: "state", width: 14 },
      { header: "Dealership Location", key: "location_name", width: 20 },
      { header: "Title Status", key: "status", width: 18 },
      { header: "BMV State", key: "bmv_state", width: 12 },
      { header: "Paid Via", key: "paid_via", width: 16 },
      { header: "Notes", key: "notes", width: 40 },
      { header: "Purchase Date", key: "purchase_date", width: 14 },
      { header: "Complete By", key: "complete_by", width: 14 },
      { header: "Contact Date", key: "contact_date", width: 14 },
      { header: "Sale Status", key: "sale_status", width: 14 },
      { header: "Source Sheet", key: "source_sheet", width: 18 },
      { header: "Needs Review", key: "needs_review", width: 12 },
    ];
    for (const row of rows) {
      sheet.addRow({
        deal_number: row.deal_number ?? "",
        customer_name: row.customer_name ?? "",
        customer_phone: row.customer_phone ?? "",
        year: row.year,
        make: row.make,
        model: row.model,
        vin: row.vin,
        state: row.state,
        location_name: row.location_name,
        status: statusLabel(row.status),
        bmv_state: row.bmv_state ?? "",
        paid_via: row.paid_via ?? "",
        notes: row.notes ?? "",
        purchase_date: row.purchase_date ?? "",
        complete_by: row.complete_by ?? "",
        contact_date: row.contact_date ?? "",
        sale_status: row.sale_status === "sold" ? "Sold" : "In Inventory",
        source_sheet: row.source_sheet ?? "",
        needs_review: row.needs_review ? "Yes" : "",
      });
    }
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const filename = `vip-motors-titles-${new Date().toISOString().slice(0, 10)}.xlsx`;

    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
