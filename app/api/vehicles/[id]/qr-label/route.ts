import QRCode from "qrcode";
import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import { requireVehicleInScope } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Printable QR label for a physical title folder. The QR code points at the
 * authenticated title record, never a public or signed-out data endpoint.
 */
export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:view", "You do not have permission to print title QR labels.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id, user.id);
    const url = new URL(request.url);
    const transactionId = url.searchParams.get("transactionId") ?? "";
    if (transactionId && !isUuid(transactionId)) throw new ApiError(400, "Select a valid title transaction.");
    if (transactionId) {
      const owns = await query<{ id: string }>("SELECT id FROM title_transactions WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL LIMIT 1", [transactionId, id]);
      if (!owns[0]) throw new ApiError(404, "Title transaction not found for this vehicle.");
    }
    const rows = await query<{
      id: string; vin: string; vehicle_label: string; processing_status: string; physical_location: string | null;
      title_location: string | null; title_transaction_type: string | null; deal_number: string | null;
      physical_custodian: string | null;
    }>(
      `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              tr.processing_status, tr.physical_location, tr.title_location, tr.title_transaction_type,
              COALESCE(tr.deal_number, v.deal_number) AS deal_number, tr.physical_custodian
         FROM vehicles v JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
        WHERE v.id = $1 AND v.deleted_at IS NULL LIMIT 1`,
      [id],
    );
    const record = rows[0];
    if (!record) throw new ApiError(404, "Title record not found.");
    const origin = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
    const scanPath = `/vehicles/${id}?titleOps=1${transactionId ? `&transactionId=${encodeURIComponent(transactionId)}` : ""}#title-operations`;
    const scanUrl = `${origin}${scanPath}`;
    const qrSvg = await QRCode.toString(scanUrl, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" });
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Title Folder QR — ${escapeHtml(record.vin)}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;margin:24px;color:#0f172a;background:#f8fafc}
.label{width:4in;border:2px solid #0f172a;border-radius:12px;padding:16px;background:#fff;page-break-inside:avoid}
.brand{font-size:11px;font-weight:800;letter-spacing:.18em;color:#b45309;text-transform:uppercase}
h1{font-size:18px;margin:6px 0 2px}
.meta{font-size:12px;line-height:1.55;margin:8px 0}
.qr{width:1.65in;height:1.65in;margin:10px auto}
.qr svg{width:100%;height:100%;display:block}
.note{font-size:10px;color:#475569;text-align:center;margin-top:6px;word-break:break-all}
.actions{margin:16px 0} button{font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#0f172a;color:#fff;font-weight:700;cursor:pointer}
@media print{body{margin:0;background:#fff}.actions{display:none}.label{border-color:#000}}
</style></head><body>
<div class="actions"><button type="button" onclick="window.print()">Print label</button> <a href="/vehicles/${id}#title-operations">Open title record</a></div>
<section class="label" data-qr-vehicle="${escapeHtml(record.id)}" data-qr-url="${escapeHtml(scanUrl)}">
<div class="brand">VIP Motors · Title Folder</div>
<h1>${escapeHtml(record.vehicle_label)}</h1>
<div class="meta">
<div><strong>VIN:</strong> ${escapeHtml(record.vin)}</div>
<div><strong>Stock / deal:</strong> ${escapeHtml(record.deal_number || "—")}</div>
<div><strong>Transaction:</strong> ${escapeHtml(record.title_transaction_type || "—")}</div>
<div><strong>Status:</strong> ${escapeHtml(record.processing_status)}</div>
<div><strong>Physical location:</strong> ${escapeHtml(record.physical_location || record.title_location || "Unknown / Needs Verification")}</div>
<div><strong>Custodian:</strong> ${escapeHtml(record.physical_custodian || "—")}</div>
</div>
<div class="qr">${qrSvg}</div>
<div class="note">Scan with a signed-in VIP Motors account to open this title record.<br>${escapeHtml(scanUrl)}</div>
</section>
</body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
  });
}
