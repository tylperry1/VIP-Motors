import ExcelJS from "exceljs";
import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise } from "@/lib/roles";
import { getTimesheetSummary, listEntries } from "@/lib/timesheet";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { buildTablePdf, reportFilename } from "@/lib/report-export";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const TIMEZONE = "America/New_York";

function formatStamp(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { timeZone: TIMEZONE, hour12: false });
}

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("timesheets:export");
    const url = new URL(request.url);
    const requestedUser = url.searchParams.get("userId") ?? "";
    const userId = requestedUser && requestedUser !== user.id ? requestedUser : user.id;
    if (userId !== user.id) {
      const { canWorkWithEmployeeTimesheet } = await import("@/lib/timesheet");
      if (!(await canWorkWithEmployeeTimesheet(user, userId, "export"))) {
        throw new ApiError(403, "You can only export your own timesheet.");
      }
    }
    void access;
    if (!isUuid(userId)) throw new ApiError(400, "Invalid user.");

    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const [entries, summary] = await Promise.all([
      listEntries({ userId, from, to, locationScope: scope }),
      getTimesheetSummary({ userId, from, to, locationScope: scope }),
    ]);
    const format = (url.searchParams.get("format") ?? "xlsx").toLowerCase();
    if (format === "pdf") {
      const buffer = buildTablePdf({
        headerTitle: "TIME REPORT",
        footerLabel: "time report",
        title: "Employee Time Report",
        subtitle: `${entries[0]?.user_name ?? "Employee"} · ${from || "Start"} to ${to || "Today"}`,
        columns: [
          { label: "Date", width: 64 },
          { label: "Employee", width: 86 },
          { label: "Clock In", width: 96 },
          { label: "Break (min)", width: 52, align: "right" },
          { label: "Hours", width: 44, align: "right" },
          { label: "Location", width: 90 },
          { label: "Notes", width: 104 },
        ],
        rows: entries.map((entry) => [
          formatDate(entry.work_date),
          entry.user_name ?? "",
          formatStamp(entry.clock_in),
          String(entry.break_minutes),
          entry.total_hours === null ? "" : Number(entry.total_hours).toFixed(2),
          entry.location_name ?? "Unassigned",
          entry.notes ?? "",
        ]),
        summary: [
          `Selected range: ${Number(summary.range.toFixed(2))} hours · Today: ${Number(summary.today.toFixed(2))} · This week: ${Number(summary.week.toFixed(2))} · This month: ${Number(summary.month.toFixed(2))}`,
        ],
      });
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${reportFilename("timesheet", "pdf")}"`,
          "Cache-Control": "private, no-store, max-age=0",
        },
      });
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "VIP Motors Title Tracker";
    const sheet = workbook.addWorksheet("Timesheet");
    sheet.columns = [
      { header: "Date", key: "date", width: 12 },
      { header: "User", key: "user", width: 22 },
      { header: "Clock In", key: "clock_in", width: 22 },
      { header: "Clock Out", key: "clock_out", width: 22 },
      { header: "Break Minutes", key: "break_minutes", width: 14 },
      { header: "Total Hours", key: "total_hours", width: 12 },
      { header: "Location", key: "location", width: 24 },
      { header: "Notes", key: "notes", width: 40 },
      { header: "Original Clock In", key: "original_clock_in", width: 22 },
      { header: "Original Clock Out", key: "original_clock_out", width: 22 },
    ];
    for (const entry of entries) {
      sheet.addRow({
        date: entry.work_date,
        user: entry.user_name ?? "",
        clock_in: formatStamp(entry.clock_in),
        clock_out: formatStamp(entry.clock_out),
        break_minutes: entry.break_minutes,
        total_hours: entry.total_hours ?? "",
        location: entry.location_name ?? "Unassigned",
        notes: entry.notes ?? "",
        original_clock_in: formatStamp(entry.original_clock_in),
        original_clock_out: formatStamp(entry.original_clock_out),
      });
    }
    sheet.getColumn("total_hours").numFmt = "0.00";
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];

    const summarySheet = workbook.addWorksheet("Summary");
    summarySheet.columns = [
      { header: "Period", key: "period", width: 24 },
      { header: "Hours", key: "hours", width: 12 },
    ];
    summarySheet.addRow({ period: "Selected range", hours: Number(summary.range.toFixed(2)) });
    summarySheet.addRow({ period: "Today", hours: Number(summary.today.toFixed(2)) });
    summarySheet.addRow({ period: "This week", hours: Number(summary.week.toFixed(2)) });
    summarySheet.addRow({ period: "This month", hours: Number(summary.month.toFixed(2)) });
    summarySheet.getColumn("hours").numFmt = "0.00";
    summarySheet.getRow(1).font = { bold: true };

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const filename = `vip-motors-timesheet-${new Date().toISOString().slice(0, 10)}.xlsx`;
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
