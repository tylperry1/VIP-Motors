import ExcelJS from "exceljs";
import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { getExpenseTotals, listExpensesForExport } from "@/lib/expenses";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("expenses:export");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const filters = {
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
    };
    const [rows, totals] = await Promise.all([listExpensesForExport(filters), getExpenseTotals(scope)]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "VIP Motors Title Tracker";
    const sheet = workbook.addWorksheet("Expenses");
    sheet.columns = [
      { header: "Expense Date", key: "expense_date", width: 14 },
      { header: "Description", key: "description", width: 36 },
      { header: "Category", key: "category", width: 18 },
      { header: "Amount", key: "amount", width: 12 },
      { header: "Payment Method", key: "payment_method", width: 18 },
      { header: "Related VIN", key: "vin", width: 22 },
      { header: "Related Vehicle", key: "vehicle", width: 24 },
      { header: "Related Dealer", key: "dealer", width: 24 },
      { header: "Receipts", key: "receipts", width: 10 },
      { header: "Notes", key: "notes", width: 36 },
    ];
    for (const row of rows) {
      sheet.addRow({
        expense_date: row.expense_date,
        description: row.description,
        category: EXPENSE_CATEGORIES.label(row.category),
        amount: Number(row.amount),
        payment_method: PAYMENT_METHODS.label(row.payment_method),
        vin: row.vehicle_vin ?? row.vin_text ?? "",
        vehicle: row.vehicle_label ?? "",
        dealer: row.dealer_name ?? "",
        receipts: row.receipt_count,
        notes: row.notes ?? "",
      });
    }
    const totalRow = sheet.addRow({
      expense_date: "",
      description: `Filtered total (${rows.length} expenses)`,
      category: "",
      amount: rows.reduce((sum, row) => sum + Number(row.amount), 0),
      payment_method: "",
      vin: "",
      vehicle: "",
      dealer: "",
      receipts: "",
      notes: `This month: $${totals.monthTotal.toFixed(2)} · Year to date: $${totals.ytdTotal.toFixed(2)}`,
    });
    totalRow.font = { bold: true };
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
