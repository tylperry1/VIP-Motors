import QRCode from "qrcode";

/**
 * Shared vehicle QR support. The encoded URL always points at the
 * authenticated vehicle workspace. It contains only the vehicle UUID and the
 * existing title-operations navigation parameters, never customer or deal
 * data.
 */
export function vehicleQrScanPath(vehicleId: string, transactionId?: string | null): string {
  return `/vehicles/${vehicleId}?titleOps=1${transactionId ? `&transactionId=${encodeURIComponent(transactionId)}` : ""}#title-operations`;
}

export function vehicleQrScanUrl(request: Request, vehicleId: string, transactionId?: string | null): string {
  const origin = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
  return `${origin}${vehicleQrScanPath(vehicleId, transactionId)}`;
}

export function renderVehicleQrSvg(scanUrl: string): Promise<string> {
  return QRCode.toString(scanUrl, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" });
}

export type VehicleQrMatrix = {
  size: number;
  data: Uint8Array;
};

/** Deterministic QR matrix for the same scan URL used by the title-folder label. */
export function buildVehicleQrMatrix(scanUrl: string): VehicleQrMatrix {
  const qr = QRCode.create(scanUrl, { errorCorrectionLevel: "M" });
  return { size: qr.modules.size, data: qr.modules.data };
}
