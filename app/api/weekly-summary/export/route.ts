import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveExportSource } from "@/lib/weekly-export-source";
import { buildWeeklyReportExcel, buildWeeklyReportPdf } from "@/lib/weekly-export";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("weekly_summary:export");
    const user = await requireUser();
    const url = new URL(request.url);
    const format = (url.searchParams.get("format") ?? "pdf").toLowerCase();
    if (format !== "pdf" && format !== "xlsx" && format !== "excel") {
      throw new ApiError(400, "Choose PDF or Excel export.");
    }
    const source = await resolveExportSource(request, user);
    const excel = format === "xlsx" || format === "excel";
    const buffer = excel
      ? await buildWeeklyReportExcel(source.data, source.submission)
      : buildWeeklyReportPdf(source.data, source.submission);
    const filename = `vip-motors-weekly-report-${source.label}.${excel ? "xlsx" : "pdf"}`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": excel
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
