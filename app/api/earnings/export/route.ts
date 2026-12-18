import ExcelJS from "exceljs";
import { ApiError, apiHandler } from "@/lib/api";
import { canViewAllEarnings, canViewTitleCompensation, requireAccess } from "@/lib/access";
import { formatDate, formatMoney } from "@/lib/format";
import { getEarningsDashboard, paymentStatusLabel } from "@/lib/earnings";
import { accessLocationScope } from "@/lib/location-filter";
import { buildTablePdf, reportFilename } from "@/lib/report-export";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view", "You do not have permission to view earnings.");
    const url = new URL(request.url);
    const requested = url.searchParams.get("userId") ?? "";
    const canSeeOthers = canViewAllEarnings(access, "earnings");
    if (requested && requested !== user.id && !canSeeOthers) {
      throw new ApiError(403, "You can only view your own earnings.");
    }
    const format = (url.searchParams.get("format") ?? "xlsx").toLowerCase();
    if (format !== "pdf" && format !== "xlsx" && format !== "excel") {
      throw new ApiError(400, "Choose PDF or Excel export.");
    }
    const dashboard = await getEarningsDashboard({
      viewerId: user.id,
      viewerRole: access.role,
      userId: requested || null,
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      canViewAll: canSeeOthers,
      locationScope: accessLocationScope(access),
      transactionType: url.searchParams.get("transactionType") ?? url.searchParams.get("transaction_type"),
      dealershipId: url.searchParams.get("dealershipId") ?? url.searchParams.get("dealership_id"),
      paymentStatus: url.searchParams.get("paymentStatus") ?? url.searchParams.get("payment_status"),
      includeTitleCompensation: canViewTitleCompensation(access),
    });
    const selectedEmployee = dashboard.scope.userId
      ? dashboard.scope.users.find((employee) => employee.id === dashboard.scope.userId) ?? null
      : null;
    const scopeLabel = selectedEmployee ? selectedEmployee.name : canSeeOthers ? "All Employees" : user.name;
    const periodLabel = `${dashboard.scope.from} to ${dashboard.scope.to}`;
    const excel = format === "xlsx" || format === "excel";

    const canViewTitleComp = dashboard.canViewTitleCompensation;
    const weeklyRows = dashboard.weekly.map((week) =>
      canViewTitleComp
        ? [
            `${week.week_start} to ${week.week_end}`,
            Number(week.hours).toFixed(2),
            String(week.titles),
            formatMoney(week.expected),
            formatMoney(week.received),
            formatMoney(week.remaining),
            week.status_label || paymentStatusLabel(week.status),
          ]
        : [
            `${week.week_start} to ${week.week_end}`,
            Number(week.hours).toFixed(2),
            formatMoney(week.expected),
            formatMoney(week.received),
            formatMoney(week.remaining),
            week.status_label || paymentStatusLabel(week.status),
          ],
    );
    const paymentRows = dashboard.payments.map((payment) => [
      payment.payment_number,
      formatDate(payment.date_received),
      payment.user_name,
      formatMoney(payment.amount),
      payment.payment_method_label,
      payment.week_start ? `${payment.week_start} to ${payment.week_end}` : "",
      payment.reference_number ?? "",
      payment.voided_at ? "Voided" : "Active",
    ]);

    if (!excel) {
      const buffer = buildTablePdf({
        headerTitle: "EARNINGS REPORT",
        footerLabel: "earnings report",
        title: "Earnings & Payment Report",
        subtitle: `${scopeLabel} · ${periodLabel}`,
        columns: [
          { label: "Week", width: 148 },
          { label: "Hours", width: 48, align: "right" },
          ...(canViewTitleComp ? [{ label: "BMV Submissions", width: 72, align: "right" as const }] : []),
          { label: "Expected", width: 68, align: "right" },
          { label: "Received", width: 68, align: "right" },
          { label: "Remaining", width: 68, align: "right" },
          { label: "Status", width: 64 },
        ],
        rows: weeklyRows,
        summary: [
          `Period expected: ${formatMoney(dashboard.period.expected)} · Received: ${formatMoney(dashboard.period.received)} · Outstanding: ${formatMoney(dashboard.period.remaining)} · Hours: ${Number(dashboard.period.hours).toFixed(2)}${canViewTitleComp ? ` · BMV submissions: ${dashboard.period.titles}` : ""}`,
        ],
        sections: [
          {
            title: "Payment History",
            columns: [
              { label: "Payment #", width: 76 },
              { label: "Date", width: 58 },
              { label: "Employee", width: 88 },
              { label: "Amount", width: 62, align: "right" },
              { label: "Method", width: 74 },
              { label: "Week", width: 110 },
              { label: "Reference", width: 68 },
            ],
            rows: paymentRows.map((row) => row.slice(0, 7)),
            emptyMessage: "No payments recorded for this period.",
          },
        ],
      });
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${reportFilename("earnings", "pdf")}"`,
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "VIP Motors Title Tracker";
    const summarySheet = workbook.addWorksheet("Earnings Summary");
    summarySheet.columns = [
      { header: "Week", key: "week", width: 26 },
      { header: "Hours", key: "hours", width: 12 },
      ...(canViewTitleComp ? [{ header: "BMV Submissions", key: "titles", width: 18 }] : []),
      { header: "Expected", key: "expected", width: 14 },
      { header: "Received", key: "received", width: 14 },
      { header: "Remaining", key: "remaining", width: 14 },
      { header: "Status", key: "status", width: 18 },
    ];
    for (const week of dashboard.weekly) {
      summarySheet.addRow({
        week: `${week.week_start} to ${week.week_end}`,
        hours: Number(week.hours),
        ...(canViewTitleComp ? { titles: week.titles } : {}),
        expected: Number(week.expected),
        received: Number(week.received),
        remaining: Number(week.remaining),
        status: week.status_label || paymentStatusLabel(week.status),
      });
    }
    const totalRow = summarySheet.addRow({
      week: `TOTAL (${dashboard.weekly.length} weeks)`,
      hours: Number(dashboard.period.hours),
      ...(canViewTitleComp ? { titles: dashboard.period.titles } : {}),
      expected: Number(dashboard.period.expected),
      received: Number(dashboard.period.received),
      remaining: Number(dashboard.period.remaining),
      status: dashboard.period.status_label || paymentStatusLabel(dashboard.period.status),
    });
    totalRow.font = { bold: true };
    for (const key of ["expected", "received", "remaining"]) {
      summarySheet.getColumn(key).numFmt = '"$"#,##0.00';
    }
    summarySheet.getColumn("hours").numFmt = "0.00";
    summarySheet.getRow(1).font = { bold: true };
    summarySheet.views = [{ state: "frozen", ySplit: 1 }];

    const paymentsSheet = workbook.addWorksheet("Payments");
    paymentsSheet.columns = [
      { header: "Payment #", key: "payment_number", width: 16 },
      { header: "Date Received", key: "date_received", width: 15 },
      { header: "Employee", key: "employee", width: 24 },
      { header: "Amount", key: "amount", width: 13 },
      { header: "Method", key: "method", width: 18 },
      { header: "Work Week", key: "week", width: 26 },
      { header: "Reference", key: "reference", width: 20 },
      { header: "Status", key: "status", width: 12 },
    ];
    for (const payment of dashboard.payments) {
      paymentsSheet.addRow({
        payment_number: payment.payment_number,
        date_received: payment.date_received,
        employee: payment.user_name,
        amount: Number(payment.amount),
        method: payment.payment_method_label,
        week: payment.week_start ? `${payment.week_start} to ${payment.week_end}` : "",
        reference: payment.reference_number ?? "",
        status: payment.voided_at ? "Voided" : "Active",
      });
    }
    paymentsSheet.getColumn("amount").numFmt = '"$"#,##0.00';
    paymentsSheet.getRow(1).font = { bold: true };
    paymentsSheet.views = [{ state: "frozen", ySplit: 1 }];

    const infoSheet = workbook.addWorksheet("Report Info");
    infoSheet.columns = [
      { header: "Field", key: "field", width: 24 },
      { header: "Value", key: "value", width: 60 },
    ];
    infoSheet.addRow({ field: "Employee / scope", value: scopeLabel });
    infoSheet.addRow({ field: "Period", value: periodLabel });
    infoSheet.addRow({ field: "Current week expected", value: Number(dashboard.cards.currentWeekExpected) });
    infoSheet.addRow({ field: "Current outstanding balance", value: Number(dashboard.cards.currentOutstandingBalance) });
    infoSheet.addRow({ field: "Year to date earnings", value: Number(dashboard.cards.yearToDateEarnings) });
    infoSheet.getRow(1).font = { bold: true };

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${reportFilename("earnings", "xlsx")}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
