/**
 * Shared, client-safe parser for the existing VIP Motors vehicle QR format.
 * Only the existing authenticated vehicle workspace URLs are accepted.
 */
export const VEHICLE_QR_HASH = "#title-operations";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VehicleQrPayload = {
  ok: true;
  vehicleId: string;
  transactionId: string | null;
  href: string;
  url: string;
  origin: string;
};

export type VehicleQrParseFailure = {
  ok: false;
  reason: "invalid_qr";
  message: string;
};

export type VehicleQrParseResult = VehicleQrPayload | VehicleQrParseFailure;

export function isVehicleUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Canonical authenticated vehicle workspace path used by every vehicle QR code. */
export function vehicleQrScanPath(vehicleId: string, transactionId?: string | null): string {
  return `/vehicles/${vehicleId}?titleOps=1${transactionId ? `&transactionId=${encodeURIComponent(transactionId)}` : ""}${VEHICLE_QR_HASH}`;
}

/**
 * Validate an untrusted QR payload. The caller supplies the origins it trusts
 * (or omits them for a structural client-side pre-check). Unknown query
 * parameters, fragments, credentials, non-vehicle paths and malformed UUIDs
 * are rejected instead of being partially matched.
 */
export function parseVehicleQrPayload(
  raw: string,
  allowedOrigins?: string[] | null,
): VehicleQrParseResult {
  const invalid = (message = "Invalid QR code. Scan a VIP Motors vehicle QR code."): VehicleQrParseFailure => ({
    ok: false,
    reason: "invalid_qr",
    message,
  });
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.length > 2048) return invalid();

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return invalid();
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return invalid();
  if (parsed.username || parsed.password) return invalid();
  if (allowedOrigins && allowedOrigins.length > 0) {
    const normalized = new Set(
      allowedOrigins
        .map((origin) => {
          try {
            return new URL(origin).origin;
          } catch {
            return "";
          }
        })
        .filter(Boolean),
    );
    if (!normalized.has(parsed.origin)) {
      return invalid("Invalid QR code. This QR code does not belong to this VIP Motors site.");
    }
  }

  const pathMatch = parsed.pathname.match(/^\/vehicles\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (!pathMatch) return invalid();
  const vehicleId = pathMatch[1].toLowerCase();

  const keys = [...parsed.searchParams.keys()];
  const allowedKeys = new Set(["titleOps", "transactionId"]);
  if (keys.some((key) => !allowedKeys.has(key))) return invalid();
  if (parsed.searchParams.getAll("titleOps").length !== 1 || parsed.searchParams.get("titleOps") !== "1") {
    return invalid();
  }
  let transactionId: string | null = null;
  const transactionIds = parsed.searchParams.getAll("transactionId");
  if (transactionIds.length > 1) return invalid();
  if (transactionIds.length === 1) {
    if (!isVehicleUuid(transactionIds[0])) return invalid();
    transactionId = transactionIds[0].toLowerCase();
  }
  if (parsed.hash && parsed.hash !== VEHICLE_QR_HASH) return invalid();

  const href = vehicleQrScanPath(vehicleId, transactionId);
  return {
    ok: true,
    vehicleId,
    transactionId,
    href,
    url: `${parsed.origin}${href}`,
    origin: parsed.origin,
  };
}

/** Server-side trusted origins for QR validation. */
export function vehicleQrAllowedOrigins(request: Request): string[] {
  const origins = new Set<string>();
  const add = (value: string | undefined | null) => {
    if (!value) return;
    try {
      const candidate = value.includes("://") ? value : `https://${value}`;
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") origins.add(parsed.origin);
    } catch {
      // Ignore malformed environment values.
    }
  };
  add(process.env.APP_URL);
  add(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  add("https://viptitles.vercel.app");
  try {
    add(new URL(request.url).origin);
  } catch {
    // Ignore malformed request URLs.
  }
  return [...origins];
}
