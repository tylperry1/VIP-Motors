import ExcelJS from "exceljs";
import { zipSync, strToU8 } from "fflate";
import { getAttachment } from "./attachments";
import { formatDateTimeInZone, formatTimeInZone } from "./timezone";
import { formatDate, formatLongDate, formatMoney } from "./format";
import { PDF_COLORS, PdfDoc } from "./pdf";
import type { WeeklyReportData, WeeklySubmissionMeta } from "./weekly-summary";

export type ExportSubmissionMeta = WeeklySubmissionMeta | null;

const M = 38;
const CONTENT_WIDTH = 612 - M * 2;
const COLORS = PDF_COLORS;

function table(
  doc: PdfDoc,
  columns: Array<{ label: string; width: number; align?: "left" | "right" }>,
  rows: string[][],
  emptyMessage: string,
) {
  const drawHeader = () => {
    doc.ensureSpace(28);
    doc.fillRect(M, doc.top, CONTENT_WIDTH, 17, COLORS.BLACK);
    let x = M + 4;
    for (const column of columns) {
      doc.drawText(column.label, x, doc.top + 12, {
        size: 7.5,
        bold: true,
        color: COLORS.WHITE,
        maxWidth: column.width - 8,
        align: column.align === "right" ? "right" : "left",
      });
      x += column.width;
    }
    doc.top += 17;
  };

  drawHeader();
  if (rows.length === 0) {
    doc.ensureSpace(18);
    doc.fillRect(M, doc.top, CONTENT_WIDTH, 18, COLORS.LIGHT);
    doc.drawText(emptyMessage, M + 4, doc.top + 12, { size: 8.5, color: COLORS.MUTED });
    doc.top += 18;
    return;
  }

  rows.forEach((row, rowIndex) => {
    if (doc.top + 16 > doc.pageHeight - 46) {
      doc.newPage(true);
      drawHeader();
    }
    if (rowIndex % 2 === 1) doc.fillRect(M, doc.top, CONTENT_WIDTH, 16, COLORS.LIGHT);
    let x = M + 4;
    columns.forEach((column, index) => {
      const value = row[index] ?? "";
      doc.drawText(value, column.align === "right" ? x + column.width - 8 : x, doc.top + 11, {
        size: 8,
        bold: rowIndex === rows.length - 1 && value.startsWith("TOTAL") ? true : false,
        color: COLORS.BLACK,
        maxWidth: column.width - 8,
      });
      x += column.width;
    });
    doc.top += 16;
  });
}

function summaryCards(doc: PdfDoc, items: Array<{ label: string; value: string }>) {
  const gap = 10;
  const width = (CONTENT_WIDTH - gap * (items.length - 1)) / items.length;
  doc.ensureSpace(64);
  items.forEach((item, index) => {
    const x = M + index * (width + gap);
    doc.fillRect(x, doc.top, width, 52, COLORS.LIGHT);
    doc.strokeRect(x, doc.top, width, 52, COLORS.LINE);
    doc.fillRect(x, doc.top, width, 3, COLORS.GOLD);
    doc.drawText(item.label.toUpperCase(), x + 8, doc.top + 18, {
      size: 7,
      bold: true,
      color: COLORS.MUTED,
      maxWidth: width - 16,
    });
    doc.drawText(item.value, x + 8, doc.top + 39, {
      size: 13,
      bold: true,
      color: COLORS.BLACK,
      maxWidth: width - 16,
    });
  });
  doc.top += 58;
}

export function buildWeeklyReportPdf(data: WeeklyReportData, submission: ExportSubmissionMeta): Buffer {
  const doc = new PdfDoc("WEEKLY WORK SUMMARY");
  doc.top = 84;

  doc.drawText("Weekly Work Summary", M, doc.top + 8, { size: 21, bold: true, color: COLORS.BLACK });
  doc.top += 28;
  const range = `${formatLongDate(data.week.start)} - ${formatLongDate(data.week.end)}`;
  doc.drawText(`${data.employee.name} · ${range}`, M, doc.top + 4, { size: 10, color: COLORS.MUTED });
  doc.top += 20;

  let metaLine = "Status: Draft (not yet submitted)";
  if (submission) {
    metaLine = `Status: ${submission.status_label} · Submitted ${formatDateTimeInZone(submission.submitted_at)}`;
    if (submission.submitted_by_name) metaLine += ` by ${submission.submitted_by_name}`;
  }
  doc.drawText(metaLine, M, doc.top + 4, { size: 8.5, color: COLORS.MUTED });
  doc.top += 14;
  if (submission?.correction_reason) {
    doc.top = doc.wrapText(`Correction reason: ${submission.correction_reason}`, M, doc.top + 8, CONTENT_WIDTH, {
      size: 8,
      color: COLORS.MUTED,
    });
  }
  doc.top += 8;

  summaryCards(doc, [
    { label: "Titles Processed", value: String(data.titles.processed) },
    { label: "Total Hours", value: data.timesheet.total_hours.toFixed(2) },
    { label: "Total Expenses", value: formatMoney(data.expenses.total) },
    { label: "Days Worked", value: String(data.timesheet.days_worked) },
  ]);

  if (data.earnings) {
    const earnings = data.earnings;
    const showTitleComp = earnings.title_compensation_visible !== false;
    doc.sectionTitle("Earnings & Pay");
    table(
      doc,
      [
        { label: "Category", width: 296 },
        { label: "Amount", width: 240, align: "right" },
      ],
      [
        ["Hourly Earnings", formatMoney(earnings.hourly_earnings)],
        ...(showTitleComp ? [["Title Earnings", formatMoney(earnings.title_earnings)]] : []),
        ["TOTAL EXPECTED", formatMoney(earnings.total_expected)],
        ["Payments Received", formatMoney(earnings.payments_received)],
        ["Remaining Balance", formatMoney(earnings.remaining_unpaid)],
      ],
      "No earnings data recorded for this week.",
    );
    doc.top += 4;
    doc.top = doc.wrapText(
      `Total hours: ${earnings.total_hours.toFixed(2)}   ·   ${
        showTitleComp ? `BMV submissions: ${earnings.completed_titles}   ·   ` : ""
      }Hourly wage: ${
        earnings.has_multiple_rates ? "Multiple rates" : formatMoney(earnings.hourly_wage)
      }${
        showTitleComp
          ? `   ·   Pay per title: ${earnings.has_multiple_rates ? "Multiple rates" : formatMoney(earnings.pay_per_title)}`
          : ""
      }   ·   Payment status: ${earnings.payment_status_label}   ·   Outstanding balance: ${formatMoney(earnings.remaining_unpaid)}`,
      M,
      doc.top + 8,
      CONTENT_WIDTH,
      { size: 8, color: COLORS.BLACK, lineHeight: 11 },
    );
    doc.top += 4;

    doc.sectionTitle(showTitleComp ? "Compensation Rates Used" : "Hourly Rates Used");
    table(
      doc,
      showTitleComp
        ? [
            { label: "Effective Period", width: 102 },
            { label: "Applied Dates", width: 96 },
            { label: "Hourly / Title Rate", width: 132 },
            { label: "Hours", width: 48, align: "right" },
            { label: "Titles", width: 44, align: "right" },
            { label: "Earnings", width: 114, align: "right" },
          ]
        : [
            { label: "Effective Period", width: 140 },
            { label: "Applied Dates", width: 130 },
            { label: "Hourly Rate", width: 110 },
            { label: "Hours", width: 60, align: "right" },
            { label: "Earnings", width: 96, align: "right" },
          ],
      earnings.rates_used.map((usage) =>
        usage.rate_id
          ? showTitleComp
            ? [
                `${formatDate(usage.effective_start_date)} - ${usage.effective_end_date ? formatDate(usage.effective_end_date) : "Present"}`,
                `${usage.work_start_date ? formatDate(usage.work_start_date) : "-"}${
                  usage.work_end_date && usage.work_end_date !== usage.work_start_date
                    ? ` - ${formatDate(usage.work_end_date)}`
                    : ""
                }`,
                `${formatMoney(usage.hourly_wage)}/hr - ${formatMoney(usage.pay_per_title)}/title`,
                usage.hours.toFixed(2),
                String(usage.completed_titles),
                formatMoney(usage.hourly_earnings + usage.title_earnings),
              ]
            : [
                `${formatDate(usage.effective_start_date)} - ${usage.effective_end_date ? formatDate(usage.effective_end_date) : "Present"}`,
                `${usage.work_start_date ? formatDate(usage.work_start_date) : "-"}${
                  usage.work_end_date && usage.work_end_date !== usage.work_start_date
                    ? ` - ${formatDate(usage.work_end_date)}`
                    : ""
                }`,
                `${formatMoney(usage.hourly_wage)}/hr`,
                usage.hours.toFixed(2),
                formatMoney(usage.hourly_earnings),
              ]
          : showTitleComp
            ? [
                "No rate configured",
                usage.work_start_date ? formatDate(usage.work_start_date) : "-",
                "-",
                usage.hours.toFixed(2),
                String(usage.completed_titles),
                "$0.00",
              ]
            : [
                "No rate configured",
                usage.work_start_date ? formatDate(usage.work_start_date) : "-",
                "-",
                usage.hours.toFixed(2),
                "$0.00",
              ],
      ),
      "No compensation rate applied to this week.",
    );
    doc.top += 4;

    doc.sectionTitle("Payments Received");
    table(
      doc,
      [
        { label: "Date Received", width: 74 },
        { label: "Amount", width: 68, align: "right" },
        { label: "Method", width: 72 },
        { label: "Reference", width: 78 },
        { label: "Recorded By", width: 82 },
        { label: "Status / Notes", width: 162 },
      ],
      earnings.payments.map((payment) => [
        formatDate(payment.date_received),
        formatMoney(payment.amount),
        payment.payment_method_label,
        payment.reference_number ?? "-",
        payment.recorded_by_name ?? "-",
        `${payment.voided_at ? "VOIDED - " : ""}${payment.notes ?? "-"}`,
      ]),
      "No payments recorded for this work week.",
    );
    doc.top += 4;
    doc.top = doc.wrapText(
      `Payments received: ${formatMoney(earnings.payments_received)}   ·   Outstanding balance: ${formatMoney(earnings.remaining_unpaid)}`,
      M,
      doc.top + 8,
      CONTENT_WIDTH,
      { size: 8, bold: true, color: COLORS.BLACK },
    );
    doc.top += 4;
  }

  if (data.validation.errors.length > 0 || data.validation.warnings.length > 0) {
    doc.ensureSpace(20 + (data.validation.errors.length + data.validation.warnings.length) * 12);
    data.validation.errors.forEach((message) => {
      doc.top = doc.wrapText(`Validation: ${message}`, M, doc.top + 9, CONTENT_WIDTH, {
        size: 8,
        bold: true,
        color: [0.7, 0.12, 0.12],
      });
    });
    data.validation.warnings.forEach((message) => {
      doc.top = doc.wrapText(`Note: ${message}`, M, doc.top + 9, CONTENT_WIDTH, {
        size: 8,
        color: COLORS.MUTED,
      });
    });
    doc.top += 4;
  }

  doc.sectionTitle("Title Processing");
  doc.top = doc.wrapText(
    `Unique vehicles completed: ${data.titles.counts.completed}   ·   Titles received: ${data.titles.counts.titles_received}   ·   Dealer handoffs: ${data.titles.counts.dealer_handoffs}   ·   BMV submissions: ${data.titles.counts.bmv_submissions}   ·   BMV returns: ${data.titles.counts.bmv_returns}   ·   Customer transfers: ${data.titles.counts.customer_transfers}   ·   Other: ${data.titles.counts.other}`,
    M,
    doc.top + 8,
    CONTENT_WIDTH,
    { size: 8, color: COLORS.BLACK, lineHeight: 12 },
  );
  doc.top += 4;
  table(
    doc,
    [
      { label: "Date", width: 52 },
      { label: "VIN", width: 86 },
      { label: "Year / Make / Model", width: 92 },
      { label: "Activity", width: 74 },
      { label: "BMV Office", width: 92 },
      { label: "Customer / Dealer", width: 76 },
      { label: "Current Status", width: 64 },
    ],
    data.titles.activities.map((activity) => [
      formatDate(activity.transaction_date),
      activity.vin,
      activity.vehicle_label,
      activity.activity_label,
      activity.bmv_location_name
        ? [
            activity.bmv_location_name,
            [activity.bmv_location_city, activity.bmv_location_state].filter(Boolean).join(", "),
          ]
            .filter(Boolean)
            .join(" — ")
        : "-",
      activity.party_name ?? "-",
      activity.current_status_label,
    ]),
    "No title activity recorded for this week.",
  );

  doc.sectionTitle("Weekly Timesheet (Monday - Sunday)");
  const timeRows: string[][] = [];
  for (const day of data.timesheet.days) {
    if (day.entries.length === 0) {
      timeRows.push([`${day.short_label} ${formatDate(day.date)}`, "-", "-", "-", "0.00", "No time recorded", ""]);
      continue;
    }
    day.entries.forEach((entry) => {
      const label = `${day.short_label} ${formatDate(day.date)}`;
      const statusNote = entry.is_duplicate
        ? "Duplicate - not counted"
        : entry.is_incomplete
          ? "Incomplete - missing clock-out"
          : "";
      const note = [entry.notes, statusNote].filter(Boolean).join(" · ");
      timeRows.push([
        label,
        formatTimeInZone(entry.clock_in),
        entry.clock_out ? formatTimeInZone(entry.clock_out) : "MISSING",
        `${entry.break_minutes} min`,
        entry.counted ? (entry.hours ?? 0).toFixed(2) : "Not counted",
        note || "-",
        "",
      ]);
    });
  }
  // Collapse the unused trailing column by giving notes the remaining width.
  table(
    doc,
    [
      { label: "Date", width: 76 },
      { label: "Clock In", width: 54 },
      { label: "Clock Out", width: 56 },
      { label: "Break", width: 42 },
      { label: "Total Hours", width: 52 },
      { label: "Notes", width: 256 },
    ],
    timeRows.map((row) => row.slice(0, 6)),
    "No time entries recorded for this week.",
  );
  doc.ensureSpace(18);
  doc.top += 4;
  doc.drawText(
    `Weekly total: ${data.timesheet.total_hours.toFixed(2)} hours · Days worked: ${data.timesheet.days_worked} · Incomplete entries: ${data.timesheet.incomplete_count} · Duplicates ignored: ${data.timesheet.duplicate_count}`,
    M,
    doc.top + 10,
    { size: 8.5, bold: true, color: COLORS.BLACK },
  );
  doc.top += 16;

  doc.sectionTitle("Weekly Expenses");
  table(
    doc,
    [
      { label: "Date", width: 55 },
      { label: "Description", width: 150 },
      { label: "Category", width: 72 },
      { label: "Amount", width: 55, align: "right" },
      { label: "Payment", width: 65 },
      { label: "Related VIN", width: 80 },
      { label: "Receipt", width: 59 },
    ],
    data.expenses.items.map((expense) => [
      formatDate(expense.expense_date),
      expense.description,
      expense.category_label,
      formatMoney(expense.amount),
      expense.payment_method_label,
      expense.vin ?? "-",
      expense.receipt_available ? `Yes (${expense.receipts.length})` : "No",
    ]),
    "No expenses recorded for this week.",
  );
  doc.ensureSpace(24);
  doc.top += 4;
  doc.fillRect(M, doc.top, CONTENT_WIDTH, 20, COLORS.LIGHT);
  doc.drawText(`TOTAL EXPENSES (${data.expenses.count} records)`, M + 4, doc.top + 13, {
    size: 8.5,
    bold: true,
    color: COLORS.BLACK,
  });
  doc.drawText(formatMoney(data.expenses.total), M + CONTENT_WIDTH - 6, doc.top + 13, {
    size: 9.5,
    bold: true,
    color: COLORS.BLACK,
    align: "right",
  });
  doc.top += 26;

  const receiptLines = data.expenses.items.flatMap((expense) =>
    expense.receipts.map(
      (receipt) =>
        `${expense.expense_date} · ${expense.description.slice(0, 48)} · ${receipt.original_filename} (${receipt.mime_type})`,
    ),
  );
  if (receiptLines.length > 0) {
    doc.ensureSpace(30);
    doc.sectionTitle("Receipt Manifest");
    doc.top = doc.wrapText(
      "Original receipts remain in secure private storage and are available in the separate receipt package or from the weekly report page after sign-in.",
      M,
      doc.top + 8,
      CONTENT_WIDTH,
      { size: 8, color: COLORS.MUTED },
    );
    for (const line of receiptLines) {
      doc.ensureSpace(12);
      doc.top = doc.wrapText(`- ${line}`, M, doc.top + 6, CONTENT_WIDTH, { size: 7.5, color: COLORS.BLACK });
      doc.top += 5;
    }
    doc.top += 4;
  }

  doc.sectionTitle("Report Totals");
  const totals: Array<[string, string]> = [
    ["Employee", data.employee.name],
    ["Week", `${formatLongDate(data.week.start)} - ${formatLongDate(data.week.end)}`],
    ["Titles Processed", String(data.titles.processed)],
    ["Hours Worked", data.timesheet.total_hours.toFixed(2)],
    ["Total Expenses", formatMoney(data.expenses.total)],
    ["Days Worked", String(data.timesheet.days_worked)],
    ["Status", submission?.status_label ?? "Draft"],
  ];
  if (submission) {
    totals.push(["Submitted By", submission.submitted_by_name ?? "-"]);
    totals.push(["Submitted At", formatDateTimeInZone(submission.submitted_at)]);
  }
  totals.forEach(([label, value]) => {
    doc.ensureSpace(16);
    doc.drawText(label, M, doc.top + 11, { size: 8.5, bold: true, color: COLORS.MUTED });
    doc.drawText(value, M + CONTENT_WIDTH, doc.top + 11, {
      size: 8.5,
      color: COLORS.BLACK,
      align: "right",
    });
    doc.line(M, doc.top + 15, M + CONTENT_WIDTH, doc.top + 15, COLORS.LINE);
    doc.top += 16;
  });

  return doc.finalize();
}

export async function buildWeeklyReportExcel(
  data: WeeklyReportData,
  submission: ExportSubmissionMeta,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "VIP Motors Title Tracker";
  workbook.created = new Date();

  const summary = workbook.addWorksheet("Summary");
  summary.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value", key: "value", width: 42 },
  ];
  const titleRow = summary.addRow({ field: "VIP MOTORS - WEEKLY WORK SUMMARY", value: "" });
  titleRow.font = { bold: true, size: 14, color: { argb: "FF101010" } };
  summary.addRow({ field: "Employee", value: data.employee.name });
  summary.addRow({
    field: "Week Beginning",
    value: data.week.start,
  });
  summary.addRow({ field: "Week Ending", value: data.week.end });
  summary.addRow({ field: "Timezone", value: data.timezone });
  summary.addRow({
    field: "Submission Status",
    value: submission ? submission.status_label : "Draft (not submitted)",
  });
  if (submission) {
    summary.addRow({ field: "Submitted By", value: submission.submitted_by_name ?? "" });
    summary.addRow({
      field: "Submitted At",
      value: formatDateTimeInZone(submission.submitted_at),
    });
    if (submission.correction_reason) {
      summary.addRow({ field: "Correction Reason", value: submission.correction_reason });
    }
  }
  summary.addRow({});
  const totalsHeader = summary.addRow({ field: "Weekly Totals", value: "" });
  totalsHeader.font = { bold: true };
  summary.addRow({ field: "Titles Processed (unique vehicles completed)", value: data.titles.processed });
  summary.addRow({ field: "Total Hours", value: data.timesheet.total_hours });
  summary.addRow({ field: "Total Expenses", value: data.expenses.total });
  summary.addRow({ field: "Days Worked", value: data.timesheet.days_worked });
  summary.addRow({ field: "Incomplete Time Entries", value: data.timesheet.incomplete_count });
  summary.addRow({ field: "Duplicate Entries (not counted)", value: data.timesheet.duplicate_count });
  if (data.earnings) {
    const showTitleComp = data.earnings.title_compensation_visible !== false;
    summary.addRow({});
    const earningsHeader = summary.addRow({ field: "Earnings & Pay", value: "" });
    earningsHeader.font = { bold: true };
    summary.addRow({ field: "Total Hours", value: data.earnings.total_hours });
    summary.addRow({ field: "Hourly Wage", value: data.earnings.has_multiple_rates ? "Multiple rates" : data.earnings.hourly_wage });
    summary.addRow({ field: "Hourly Earnings", value: data.earnings.hourly_earnings });
    if (showTitleComp) {
      summary.addRow({ field: "BMV Submissions", value: data.earnings.completed_titles });
      summary.addRow({ field: "Pay Per Title", value: data.earnings.has_multiple_rates ? "Multiple rates" : data.earnings.pay_per_title });
      summary.addRow({ field: "Title Earnings", value: data.earnings.title_earnings });
    }
    summary.addRow({ field: "Total Expected", value: data.earnings.total_expected });
    summary.addRow({ field: "Payments Received", value: data.earnings.payments_received });
    summary.addRow({ field: "Remaining Balance", value: data.earnings.remaining_unpaid });
    summary.addRow({ field: "Payment Status", value: data.earnings.payment_status_label });
  }
  summary.addRow({});
  const breakdownHeader = summary.addRow({ field: "Title Activity Breakdown", value: "Count" });
  breakdownHeader.font = { bold: true };
  summary.addRow({ field: "Titles received", value: data.titles.counts.titles_received });
  summary.addRow({ field: "Dealer handoffs", value: data.titles.counts.dealer_handoffs });
  summary.addRow({ field: "BMV submissions", value: data.titles.counts.bmv_submissions });
  summary.addRow({ field: "BMV returns", value: data.titles.counts.bmv_returns });
  summary.addRow({ field: "Customer transfers", value: data.titles.counts.customer_transfers });
  summary.addRow({ field: "Other title activities", value: data.titles.counts.other });
  summary.addRow({ field: "Total title activities", value: data.titles.counts.total });
  if (data.validation.errors.length > 0) {
    summary.addRow({});
    const errHeader = summary.addRow({ field: "Validation Errors", value: "" });
    errHeader.font = { bold: true, color: { argb: "FFB91C1C" } };
    data.validation.errors.forEach((error) => summary.addRow({ field: "Error", value: error }));
  }
  if (data.validation.warnings.length > 0) {
    summary.addRow({});
    const warnHeader = summary.addRow({ field: "Notes", value: "" });
    warnHeader.font = { bold: true };
    data.validation.warnings.forEach((warning) => summary.addRow({ field: "Note", value: warning }));
  }
  summary.getColumn("value").numFmt = "General";
  summary.getRow(2).font = { bold: true };

  const titlesSheet = workbook.addWorksheet("Title Activity");
  titlesSheet.columns = [
    { header: "Date", key: "date", width: 12 },
    { header: "VIN", key: "vin", width: 21 },
    { header: "Year / Make / Model", key: "vehicle", width: 25 },
    { header: "Activity Type", key: "activity", width: 24 },
    { header: "BMV Office", key: "bmvOffice", width: 32 },
    { header: "BMV Office Address", key: "bmvAddress", width: 38 },
    { header: "Customer / Dealer", key: "party", width: 26 },
    { header: "Current Status", key: "status", width: 20 },
  ];
  data.titles.activities.forEach((activity) => {
    titlesSheet.addRow({
      date: activity.transaction_date,
      vin: activity.vin,
      vehicle: activity.vehicle_label,
      activity: activity.activity_label,
      bmvOffice: activity.bmv_location_name
        ? [
            activity.bmv_location_name,
            [activity.bmv_location_city, activity.bmv_location_state].filter(Boolean).join(", "),
          ]
            .filter(Boolean)
            .join(" — ")
        : "",
      bmvAddress: activity.bmv_location_street_address || activity.bmv_location_zip
        ? [activity.bmv_location_street_address, activity.bmv_location_city, activity.bmv_location_state, activity.bmv_location_zip]
            .filter(Boolean)
            .join(", ")
        : "",
      party: activity.party_name ?? "",
      status: activity.current_status_label,
    });
  });
  titlesSheet.getRow(1).font = { bold: true };
  titlesSheet.views = [{ state: "frozen", ySplit: 1 }];

  const timeSheet = workbook.addWorksheet("Timesheet");
  timeSheet.columns = [
    { header: "Date", key: "date", width: 12 },
    { header: "Day", key: "day", width: 10 },
    { header: "Clock In", key: "clock_in", width: 12 },
    { header: "Clock Out", key: "clock_out", width: 12 },
    { header: "Break (min)", key: "break_minutes", width: 11 },
    { header: "Total Hours", key: "total_hours", width: 12 },
    { header: "Notes", key: "notes", width: 40 },
    { header: "Flags", key: "flags", width: 28 },
  ];
  for (const day of data.timesheet.days) {
    if (day.entries.length === 0) {
      timeSheet.addRow({
        date: day.date,
        day: day.weekday,
        total_hours: 0,
        notes: "No time recorded",
      });
      continue;
    }
    for (const entry of day.entries) {
      timeSheet.addRow({
        date: day.date,
        day: day.weekday,
        clock_in: formatTimeInZone(entry.clock_in),
        clock_out: entry.clock_out ? formatTimeInZone(entry.clock_out) : "MISSING",
        break_minutes: entry.break_minutes,
        total_hours: entry.counted ? entry.hours ?? 0 : 0,
        notes: entry.notes ?? "",
        flags: entry.is_duplicate
          ? "Duplicate - not counted"
          : entry.is_incomplete
            ? "Incomplete - missing clock-out"
            : "",
      });
    }
  }
  const timeTotal = timeSheet.addRow({
    day: "TOTAL",
    total_hours: data.timesheet.total_hours,
    notes: `${data.timesheet.days_worked} day(s) worked`,
  });
  timeTotal.font = { bold: true };
  timeSheet.getColumn("total_hours").numFmt = "0.00";
  timeSheet.getRow(1).font = { bold: true };
  timeSheet.views = [{ state: "frozen", ySplit: 1 }];

  const expensesSheet = workbook.addWorksheet("Expenses");
  expensesSheet.columns = [
    { header: "Expense Date", key: "expense_date", width: 13 },
    { header: "Description", key: "description", width: 34 },
    { header: "Category", key: "category", width: 16 },
    { header: "Amount", key: "amount", width: 12 },
    { header: "Payment Method", key: "payment_method", width: 18 },
    { header: "Related VIN", key: "vin", width: 21 },
    { header: "Vehicle", key: "vehicle", width: 22 },
    { header: "Receipt Availability", key: "receipts", width: 18 },
    { header: "Receipt Files", key: "receipt_files", width: 36 },
    { header: "Notes", key: "notes", width: 32 },
  ];
  data.expenses.items.forEach((expense) => {
    expensesSheet.addRow({
      expense_date: expense.expense_date,
      description: expense.description,
      category: expense.category_label,
      amount: expense.amount,
      payment_method: expense.payment_method_label,
      vin: expense.vin ?? "",
      vehicle: expense.vehicle_label ?? "",
      receipts: expense.receipt_available ? `Yes (${expense.receipts.length})` : "No",
      receipt_files: expense.receipts.map((receipt) => receipt.original_filename).join(", "),
      notes: expense.notes ?? "",
    });
  });
  const expenseTotal = expensesSheet.addRow({
    description: `TOTAL (${data.expenses.count} expenses)`,
    amount: data.expenses.total,
  });
  expenseTotal.font = { bold: true };
  expensesSheet.getColumn("amount").numFmt = '"$"#,##0.00';
  expensesSheet.getRow(1).font = { bold: true };
  expensesSheet.views = [{ state: "frozen", ySplit: 1 }];

  const receiptsSheet = workbook.addWorksheet("Receipts");
  receiptsSheet.columns = [
    { header: "Expense Date", key: "expense_date", width: 13 },
    { header: "Description", key: "description", width: 32 },
    { header: "Amount", key: "amount", width: 12 },
    { header: "Receipt Filename", key: "filename", width: 32 },
    { header: "File Type", key: "mime_type", width: 16 },
    { header: "File Size (bytes)", key: "file_size", width: 16 },
    { header: "Uploaded At", key: "created_at", width: 20 },
    { header: "Uploaded By", key: "uploaded_by", width: 20 },
  ];
  data.expenses.items.forEach((expense) => {
    expense.receipts.forEach((receipt) => {
      receiptsSheet.addRow({
        expense_date: expense.expense_date,
        description: expense.description,
        amount: expense.amount,
        filename: receipt.original_filename,
        mime_type: receipt.mime_type,
        file_size: receipt.file_size,
        created_at: formatDateTimeInZone(receipt.created_at),
        uploaded_by: receipt.uploaded_by_name ?? "",
      });
    });
  });
  receiptsSheet.getColumn("amount").numFmt = '"$"#,##0.00';
  receiptsSheet.getRow(1).font = { bold: true };
  receiptsSheet.views = [{ state: "frozen", ySplit: 1 }];

  if (data.earnings) {
    const earnings = data.earnings;
    const showTitleComp = earnings.title_compensation_visible !== false;
    const earningsSheet = workbook.addWorksheet("Earnings");
    earningsSheet.columns = [
      { header: "Category / Detail", key: "category", width: 34 },
      { header: "Hours", key: "hours", width: 10 },
      { header: "Titles", key: "titles", width: 10 },
      { header: "Hourly Rate", key: "hourly_rate", width: 13 },
      { header: "Per-Title Rate", key: "title_rate", width: 14 },
      { header: "Amount", key: "amount", width: 14 },
    ];
    earningsSheet.addRow({ category: "Hourly Earnings", hours: earnings.total_hours, hourly_rate: earnings.has_multiple_rates ? "Multiple" : earnings.hourly_wage, amount: earnings.hourly_earnings });
    if (showTitleComp) {
      earningsSheet.addRow({ category: "Title Earnings", titles: earnings.completed_titles, title_rate: earnings.has_multiple_rates ? "Multiple" : earnings.pay_per_title, amount: earnings.title_earnings });
    }
    const expectedRow = earningsSheet.addRow({ category: "Total Expected", amount: earnings.total_expected });
    expectedRow.font = { bold: true };
    earningsSheet.addRow({ category: "Payments Received", amount: earnings.payments_received });
    earningsSheet.addRow({ category: "Remaining Balance", amount: earnings.remaining_unpaid });
    const totalRow = earningsSheet.addRow({ category: "TOTAL EXPECTED", amount: earnings.total_expected });
    totalRow.font = { bold: true };
    earningsSheet.addRow({ category: "Payment Status", amount: earnings.payment_status_label });
    earningsSheet.getColumn("amount").numFmt = '"$"#,##0.00';
    earningsSheet.getColumn("hourly_rate").numFmt = '"$"#,##0.00';
    earningsSheet.getColumn("title_rate").numFmt = '"$"#,##0.00';
    earningsSheet.getRow(1).font = { bold: true };

    const ratesSheet = workbook.addWorksheet("Rates Used");
    ratesSheet.columns = showTitleComp
      ? [
          { header: "Effective Start", key: "effective_start", width: 14 },
          { header: "Effective End", key: "effective_end", width: 14 },
          { header: "Applied Start", key: "applied_start", width: 13 },
          { header: "Applied End", key: "applied_end", width: 13 },
          { header: "Hourly Wage", key: "hourly_wage", width: 12 },
          { header: "Pay Per Title", key: "pay_per_title", width: 12 },
          { header: "Hours", key: "hours", width: 10 },
          { header: "Hourly Earnings", key: "hourly_earnings", width: 14 },
          { header: "BMV Submissions", key: "completed_titles", width: 14 },
          { header: "Title Earnings", key: "title_earnings", width: 13 },
          { header: "Total Earnings", key: "total_earnings", width: 13 },
        ]
      : [
          { header: "Effective Start", key: "effective_start", width: 14 },
          { header: "Effective End", key: "effective_end", width: 14 },
          { header: "Applied Start", key: "applied_start", width: 13 },
          { header: "Applied End", key: "applied_end", width: 13 },
          { header: "Hourly Wage", key: "hourly_wage", width: 12 },
          { header: "Hours", key: "hours", width: 10 },
          { header: "Hourly Earnings", key: "hourly_earnings", width: 14 },
        ];
    if (earnings.rates_used.length === 0) {
      ratesSheet.addRow({ applied_start: "No compensation rate applied" });
    } else {
      earnings.rates_used.forEach((usage) => {
        ratesSheet.addRow(
          showTitleComp
            ? {
                effective_start: usage.effective_start_date ?? "No rate configured",
                effective_end: usage.effective_end_date ?? (usage.rate_id ? "Present" : ""),
                applied_start: usage.work_start_date ?? "",
                applied_end: usage.work_end_date ?? "",
                hourly_wage: usage.hourly_wage ?? "",
                pay_per_title: usage.pay_per_title ?? "",
                hours: usage.hours,
                hourly_earnings: usage.hourly_earnings,
                completed_titles: usage.completed_titles,
                title_earnings: usage.title_earnings,
                total_earnings: Math.round((usage.hourly_earnings + usage.title_earnings) * 100) / 100,
              }
            : {
                effective_start: usage.effective_start_date ?? "No rate configured",
                effective_end: usage.effective_end_date ?? (usage.rate_id ? "Present" : ""),
                applied_start: usage.work_start_date ?? "",
                applied_end: usage.work_end_date ?? "",
                hourly_wage: usage.hourly_wage ?? "",
                hours: usage.hours,
                hourly_earnings: usage.hourly_earnings,
              },
        );
      });
    }
    (showTitleComp
      ? ["hourly_wage", "pay_per_title", "hourly_earnings", "title_earnings", "total_earnings"]
      : ["hourly_wage", "hourly_earnings"]
    ).forEach((key) => {
      ratesSheet.getColumn(key).numFmt = '"$"#,##0.00';
    });
    ratesSheet.getRow(1).font = { bold: true };
    ratesSheet.views = [{ state: "frozen", ySplit: 1 }];

    const paymentsSheet = workbook.addWorksheet("Payments");
    paymentsSheet.columns = [
      { header: "Payment Number", key: "payment_number", width: 16 },
      { header: "Date Received", key: "date_received", width: 13 },
      { header: "Amount", key: "amount", width: 12 },
      { header: "Method", key: "payment_method", width: 15 },
      { header: "Work Week Start", key: "week_start", width: 14 },
      { header: "Work Week End", key: "week_end", width: 14 },
      { header: "Reference / Check #", key: "reference", width: 18 },
      { header: "Notes", key: "notes", width: 34 },
      { header: "Recorded By", key: "recorded_by", width: 20 },
      { header: "Recorded At", key: "recorded_at", width: 20 },
      { header: "Status", key: "status", width: 12 },
    ];
    if (earnings.payments.length === 0) {
      paymentsSheet.addRow({ notes: "No payments recorded for this work week." });
    } else {
      earnings.payments.forEach((payment) => {
        paymentsSheet.addRow({
          payment_number: payment.payment_number,
          date_received: payment.date_received,
          amount: payment.amount,
          payment_method: payment.payment_method_label,
          week_start: payment.week_start,
          week_end: payment.week_end,
          reference: payment.reference_number ?? "",
          notes: payment.notes ?? "",
          recorded_by: payment.recorded_by_name ?? "",
          recorded_at: formatDateTimeInZone(payment.created_at),
          status: payment.voided_at ? "Voided" : "Active",
        });
      });
    }
    paymentsSheet.getColumn("amount").numFmt = '"$"#,##0.00';
    paymentsSheet.getRow(1).font = { bold: true };
    paymentsSheet.views = [{ state: "frozen", ySplit: 1 }];
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildWeeklyReceiptZip(data: WeeklyReportData): Promise<Buffer> {
  const entries: Record<string, Uint8Array> = {};
  const manifest: string[] = [
    `VIP Motors receipt package`,
    `Employee: ${data.employee.name}`,
    `Week: ${data.week.start} through ${data.week.end}`,
    `Expenses: ${data.expenses.count} · Total: $${data.expenses.total.toFixed(2)}`,
    "",
  ];
  let index = 0;
  for (const expense of data.expenses.items) {
    for (const receipt of expense.receipts) {
      index += 1;
      manifest.push(
        `${index}. ${expense.expense_date} | ${expense.description} | $${expense.amount.toFixed(2)} | VIN: ${expense.vin ?? "-"} | ${receipt.original_filename} | ${receipt.mime_type}`,
      );
      try {
        const attachment = await getAttachment(receipt.id);
        if (!attachment) {
          manifest.push("   SKIPPED: attachment record not found.");
          continue;
        }
        const blob = await readStoredDocument(attachment.storage_path);
        if (!blob || blob.statusCode !== 200) {
          manifest.push("   SKIPPED: stored file missing.");
          continue;
        }
        const buffer = Buffer.from(await new Response(blob.stream).arrayBuffer());
        const safeName = receipt.original_filename.replace(/[^A-Za-z0-9._-]+/g, "_") || "receipt";
        entries[`Receipts/${String(index).padStart(3, "0")}-${safeName}`] = new Uint8Array(buffer);
      } catch {
        manifest.push("   SKIPPED: stored file could not be read.");
      }
    }
  }
  if (index === 0) {
    manifest.push("No receipts were attached to expenses in this week.");
  }
  entries["receipt-manifest.txt"] = strToU8(manifest.join("\n"));
  const zipped = zipSync(entries, { level: 6 });
  return Buffer.from(zipped);
}

// Local import kept at the bottom to avoid a circular import with attachments.
import { readStoredDocument } from "./blob";
