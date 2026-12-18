import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { listTitleOperationsSearch } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to export title records.");
    const url = new URL(request.url);
    const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
    const data = await listTitleOperationsSearch(
      {
        search: url.searchParams.get("search") ?? "",
        processingStatus: url.searchParams.get("processingStatus") ?? "",
        transactionType: url.searchParams.get("transactionType") ?? "",
        physicalLocation: url.searchParams.get("physicalLocation") ?? "",
        assignedEmployeeId: url.searchParams.get("assignedEmployeeId") ?? "",
        dealershipId: url.searchParams.get("dealershipId") ?? "",
        aging: url.searchParams.get("aging") ?? "",
        exception: url.searchParams.get("exception") ?? "",
        missingDocuments: url.searchParams.get("missingDocuments") === "1",
        missingEarnings: url.searchParams.get("missingEarnings") === "1",
        unverifiedLocation: url.searchParams.get("unverifiedLocation") === "1",
        bmvRejected: url.searchParams.get("bmvRejected") === "1",
        newTitles: url.searchParams.get("newTitles") === "1",
        overdueFollowUps: url.searchParams.get("overdueFollowUps") === "1",
        waitingOn: url.searchParams.get("waitingOn") ?? "",
      },
      accessLocationScope(access),
    );
    if (format === "tracking") {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Title Tracking Sheets</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#0f172a}.sheet{border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin-bottom:16px;page-break-inside:avoid}h1{font-size:20px}h2{font-size:16px;margin:0 0 8px}dl{display:grid;grid-template-columns:180px 1fr;gap:6px 12px;font-size:13px}dt{font-weight:600;color:#64748b}@media print{body{margin:0}.sheet{border-color:#94a3b8}}</style></head><body>
<h1>VIP Motors — Title Tracking Sheets</h1>
${data.records.map((row) => `<section class="sheet"><h2>${String(row.vehicle_label)} · ${String(row.vin)}</h2><dl>
<dt>Processing status</dt><dd>${String(row.processing_status)}</dd>
<dt>Transaction type</dt><dd>${String(row.title_transaction_type ?? "—")}</dd>
<dt>Physical location</dt><dd>${String(row.physical_location ?? "Unknown / Needs Verification")}${row.physical_location_verified ? "" : " (unverified)"}</dd>
<dt>Custodian</dt><dd>${String(row.physical_custodian ?? "—")}</dd>
<dt>Assigned employee</dt><dd>${String(row.assigned_employee_name ?? "—")}</dd>
<dt>Next action</dt><dd>${String(row.next_required_action ?? "—")}</dd>
<dt>VIN</dt><dd>${String(row.vin)}</dd>
</dl></section>`).join("")}
</body></html>`;
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Disposition": 'inline; filename="title-tracking-sheets.html"' } });
    }
    const headers = [
      "VIN", "Vehicle", "Processing Status", "Transaction Type", "Dealership", "Title Number",
      "Physical Location", "Location Verified", "Custodian", "Assigned Employee", "Next Action",
      "Days In Stage", "Aging", "Open Exceptions", "Latest BMV Status", "Earning Status", "Last Movement", "Waiting On", "Follow-up Date", "Next Action Due",
    ];
    const lines = [headers.map(csvCell).join(",")];
    for (const row of data.records) {
      lines.push([
        row.vin, row.vehicle_label, row.processing_status, row.title_transaction_type, row.dealership_location,
        row.title_number, row.physical_location, row.physical_location_verified ? "yes" : "no", row.physical_custodian,
        row.assigned_employee_name, row.next_required_action, row.days_in_stage, row.aging_level,
        row.open_exceptions, row.latest_bmv_status, row.latest_earnings_status, row.last_movement_at,
        row.waiting_on, row.follow_up_date, row.action_due_date,
      ].map(csvCell).join(","));
    }
    return new Response(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="title-operations-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  });
}
