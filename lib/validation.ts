const VIN_STANDARD = /^[A-HJ-NPR-Z0-9]{17}$/;
const VIN_LOOSE = /^[A-Z0-9]{4,17}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function optionalText(value: unknown): string | null {
  const result = text(value);
  return result.length > 0 ? result : null;
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function validDateString(raw: string): boolean {
  if (!DATE.test(raw) || raw < "1900-01-01") return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

/** Returns a usable YYYY-MM-DD value, or an empty string for a bad URL parameter. */
export function validDateParam(value: unknown): string {
  const raw = text(value);
  return validDateString(raw) ? raw : "";
}

export function optionalDate(value: unknown, field: string, errors: Record<string, string>): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (!validDateString(raw)) {
    errors[field] = "Enter a valid date (YYYY-MM-DD).";
    return null;
  }
  return raw;
}

export function normalizeVin(value: string): string {
  return value.toUpperCase().replace(/[\s-]/g, "");
}

/**
 * Standard VINs are exactly 17 characters and exclude I, O and Q.
 * Historical or unusual vehicles may carry shorter identifiers, but the
 * caller must explicitly confirm them with the nonstandardVin flag.
 */
export function validateVin(raw: string, allowNonstandard: boolean): string | null {
  const vin = normalizeVin(raw);
  if (!vin) return "VIN is required.";
  if (VIN_STANDARD.test(vin)) return null;
  if (vin.length === 17) {
    if (/[IOQ]/.test(vin)) return "A 17-character VIN cannot contain the letters I, O or Q.";
    return "VIN must be 17 characters using letters and numbers.";
  }
  if (!allowNonstandard) {
    return "VIN must be 17 characters. For a historical or non-standard vehicle, confirm the non-standard VIN checkbox.";
  }
  if (!VIN_LOOSE.test(vin)) {
    return "Non-standard VIN must be 4–17 letters and numbers.";
  }
  return null;
}

export function validateCategory(value: unknown, allowed: readonly string[]): string | null {
  const category = text(value);
  return allowed.includes(category) ? category : null;
}

export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
