import ExcelJS from "exceljs";
import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { getExpenseTotals, listExpensesForExport } from "@/lib/expenses";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";
import { canSuperviseExpenses, type ExpenseAccessActor } from "@/lib/expenses";
import { formatDate, formatMoney } from "@/lib/format";
import { buildTablePdf, reportFilename } from "@/lib/report-export";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:export");
    await requireUser();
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
    const employeeId = supervisor
      ? url.searchParams.get("employeeId") ?? ""
      : user.id;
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
      employeeId,
      status: url.searchParams.get("status") ?? "",
      employeeOnly: supervisor ? url.searchParams.get("employees") === "1" : true,
    };
    const [rows, totals] = await Promise.all([
      listExpensesForExport(filters),
      getExpenseTotals(scope, employeeId || null),
    ]);
    const format = (url.searchParams.get("format") ?? "xlsx").toLowerCase();
    const filteredTotal = rows.reduce((sum, row) => sum + Number(row.amount), 0);

    if (format === "pdf") {
      const buffer = buildTablePdf({
        headerTitle: "EXPENSE REPORT",
        footerLabel: "expense report",
        title: "Expense Report",
        subtitle: `Filtered expenses (${rows.length}) · Generated ${formatDate(new Date().toISOString().slice(0, 10))}`,
        columns: [
          { label: "Date", width: 58 },
          { label: "Description", width: 118 },
          { label: "Category", width: 62 },
          { label: "Amount", width: 56, align: "right" },
          { label: "Payment", width: 64 },
          { label: "VIN", width: 78 },
          { label: "Receipts", width: 40, align: "right" },
          { label: "Notes", width: 60 },
        ],
        rows: rows.map((row) => [
          formatDate(row.expense_date),
          row.description,
          EXPENSE_CATEGORIES.label(row.category),
          formatMoney(Number(row.amount)),
          row.payment_method ? PAYMENT_METHODS.label(row.payment_method) : "",
          row.vehicle_vin ?? row.vin_text ?? "",
          String(row.receipt_count),
          row.notes ?? "",
        ]),
        summary: [
          `Filtered total (${rows.length} expenses): ${formatMoney(filteredTotal)}`,
          `This month: ${formatMoney(totals.monthTotal)} · Year to date: ${formatMoney(totals.ytdTotal)}`,
        ],
      });
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${reportFilename("expenses", "pdf")}"`,
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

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
