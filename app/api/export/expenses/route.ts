import ExcelJS from "exceljs";
import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listExpensesForExport } from "@/lib/expenses";
import {
  expenseCategoryLabel,
  paymentMethodLabel,
  reimbursementStatusLabel,
} from "@/lib/constants";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const rows = await listExpensesForExport({
      search: url.searchParams.get("search") ?? "",
      category: url.searchParams.get("category") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      reimbursementStatus: url.searchParams.get("reimbursement") ?? "",
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "VIP Motors Title Tracker";
    const sheet = workbook.addWorksheet("Expenses");
    sheet.columns = [
      { header: "Expense Date", key: "expense_date", width: 14 },
      { header: "Description", key: "description", width: 36 },
      { header: "Expense Category", key: "category", width: 24 },
      { header: "Amount", key: "amount", width: 12 },
      { header: "Payment Method", key: "payment_method", width: 18 },
      { header: "Associated Customer", key: "customer_name", width: 24 },
      { header: "Associated VIN", key: "vins", width: 40 },
      { header: "Dealership Location", key: "location_name", width: 20 },
      { header: "Reimbursement Status", key: "reimbursement_status", width: 20 },
      { header: "Reimbursement Date", key: "reimbursement_date", width: 16 },
      { header: "Notes", key: "notes", width: 36 },
      { header: "Receipt Attached", key: "receipt", width: 14 },
      { header: "Source Sheet", key: "source_sheet", width: 20 },
    ];
    for (const row of rows) {
      sheet.addRow({
        expense_date: row.expense_date,
        description: row.description,
        category: expenseCategoryLabel(row.category),
        amount: Number(row.amount),
        payment_method: paymentMethodLabel(row.payment_method),
        customer_name: row.customer_name ?? "",
        vins: row.vehicles.map((vehicle) => vehicle.vin).join(", ") || row.vin_text || "",
        location_name: row.location_name ?? "",
        reimbursement_status: reimbursementStatusLabel(row.reimbursement_status),
        reimbursement_date: row.reimbursement_date ?? "",
        notes: row.notes ?? "",
        receipt: row.receipt_count > 0 ? "Yes" : "No",
        source_sheet: row.source_sheet ?? "",
      });
    }
    sheet.getColumn("amount").numFmt = '"$"#,##0.00';
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const filename = `vip-motors-expenses-${new Date().toISOString().slice(0, 10)}.xlsx`;

    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
