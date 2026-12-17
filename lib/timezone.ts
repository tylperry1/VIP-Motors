/**
 * The single business timezone used for timesheets, weekly reports, exports and
 * date inputs. Existing records use America/New_York; an optional public env
 * value may override it as long as it is an IANA timezone name.
 */
const configured =
  typeof process !== "undefined" ? process.env.NEXT_PUBLIC_BUSINESS_TIMEZONE?.trim() ?? "" : "";

export const BUSINESS_TIMEZONE = /^[A-Za-z]+\/[A-Za-z_+-]+$/.test(configured)
  ? configured
  : "America/New_York";

export const BUSINESS_TIMEZONE_LABEL =
  BUSINESS_TIMEZONE === "America/New_York" ? "Eastern Time" : BUSINESS_TIMEZONE.replace(/_/g, " ");

type DateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const partFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function businessDateParts(value: string | Date): DateParts | null {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  const map: Record<string, number> = {};
  for (const part of partFormatter.formatToParts(date)) {
    if (part.type !== "literal" && part.type !== "timeZoneName") {
      map[part.type] = Number(part.value);
    }
  }
  if (
    !Number.isFinite(map.year) ||
    !Number.isFinite(map.month) ||
    !Number.isFinite(map.day) ||
    !Number.isFinite(map.hour) ||
    !Number.isFinite(map.minute)
  ) {
    return null;
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second ?? 0,
  };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Current calendar date in the business timezone, formatted YYYY-MM-DD. */
export function businessDateIso(value: Date = new Date()): string {
  const parts = businessDateParts(value);
  if (!parts) return value.toISOString().slice(0, 10);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** Format a timestamptz in the business timezone. */
export function formatDateTimeInZone(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const parts = businessDateParts(value);
  if (!parts) return "—";
  return `${pad(parts.month)}/${pad(parts.day)}/${parts.year} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function formatTimeInZone(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", {
    timeZone: BUSINESS_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Value for <input type="datetime-local"> in the business timezone. */
export function toZonedDateTimeInput(value: string | Date | null | undefined): string {
  if (!value) return "";
  const parts = businessDateParts(value);
  if (!parts) return "";
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * Convert a wall-clock datetime-local value in the business timezone to a UTC
 * ISO instant. The small iteration adjusts for the timezone offset and DST.
 */
export function zonedDateTimeInputToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const [, ys, ms, ds, hs, mins, ss] = match;
  const year = Number(ys);
  const month = Number(ms);
  const day = Number(ds);
  const hour = Number(hs);
  const minute = Number(mins);
  const second = Number(ss ?? "0");
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }

  let guess = desiredUtc;
  for (let i = 0; i < 4; i += 1) {
    const parts = businessDateParts(new Date(guess));
    if (!parts) return null;
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const diff = desiredUtc - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}
