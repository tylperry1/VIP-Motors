import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveExportSource } from "@/lib/weekly-export-source";
import { buildWeeklyReceiptZip } from "@/lib/weekly-export";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const source = await resolveExportSource(request, user);
    const buffer = await buildWeeklyReceiptZip(source.data);
    const filename = `vip-motors-receipts-${source.label}.zip`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  });
}
