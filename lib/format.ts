import { businessDateIso, businessDateParts, formatDateTimeInZone, formatTimeInZone, toZonedDateTimeInput } from "./timezone";

function displayDateParts(value: string | Date | null | undefined): { year: string; month: string; day: string } | null {
  if (!value) return null;
  if (value instanceof Date) {
    const parts = businessDateParts(value);
    if (!parts) return null;
    return {
      year: String(parts.year),
      month: String(parts.month).padStart(2, "0"),
      day: String(parts.day).padStart(2, "0"),
    };
  }
  const raw = value.trim();
  if (!raw) return null;
  // Plain SQL date values already represent a calendar day; do not shift them.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [year, month, day] = raw.split("-");
    return { year, month, day };
  }
  if (/^\d{4}-\d{2}-\d{2}[T ]/.test(raw)) {
    const parts = businessDateParts(raw);
    if (!parts) return null;
    return {
      year: String(parts.year),
      month: String(parts.month).padStart(2, "0"),
      day: String(parts.day).padStart(2, "0"),
    };
  }
  return null;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const parts = displayDateParts(value);
  if (!parts) return typeof value === "string" ? value : "—";
  return `${parts.month}/${parts.day}/${parts.year}`;
}

const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Readable date without timezone drift, for example "December 16, 2026". */
export function formatLongDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const parts = displayDateParts(value);
  if (!parts) return typeof value === "string" ? value : "—";
  const monthName = LONG_MONTHS[Number(parts.month) - 1];
  if (!monthName) return typeof value === "string" ? value : "—";
  return `${monthName} ${Number(parts.day)}, ${parts.year}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  return formatDateTimeInZone(value);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function fileKind(mimeType: string): "PDF" | "JPG" | "PNG" | "HEIC" | "FILE" {
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "image/jpeg") return "JPG";
  if (mimeType === "image/png") return "PNG";
  if (mimeType === "image/heic" || mimeType === "image/heif") return "HEIC";
  return "FILE";
}

export function vehicleTitle(vehicle: { year: number | string; make: string; model: string }): string {
  return `${vehicle.year} ${vehicle.make} ${vehicle.model}`.trim();
}

export function formatHours(hours: number | string | null | undefined): string {
  const value = Number(hours ?? 0);
  if (!Number.isFinite(value)) return "0.00";
  return value.toFixed(2);
}

export function formatMoney(value: number | string | null | undefined): string {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return "$0.00";
  return number.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function formatTime(value: string | Date | null | undefined): string {
  return formatTimeInZone(value);
}

export function todayIso(): string {
  return businessDateIso();
}

export function toLocalDateInput(date: Date): string {
  return businessDateIso(date);
}

export function toLocalDateTimeInput(value: string | Date | null | undefined): string {
  return toZonedDateTimeInput(value);
}
