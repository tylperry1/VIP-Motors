import { businessDateIso } from "./timezone";
import { validDateString } from "./validation";

export type WeekDay = {
  date: string;
  weekday: string;
  shortLabel: string;
};

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function addDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return dateIso;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday of the week that contains dateIso. */
export function mondayOf(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return dateIso;
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

export function isMonday(dateIso: string): boolean {
  if (!validDateString(dateIso)) return false;
  return new Date(`${dateIso}T00:00:00.000Z`).getUTCDay() === 1;
}

export function weekEndFor(weekStart: string): string {
  return addDays(weekStart, 6);
}

export function currentWeekStart(now: Date = new Date()): string {
  return mondayOf(businessDateIso(now));
}

/**
 * Accept a week start parameter or any date inside the week. Invalid or empty
 * values fall back to the current week. The returned date is always a Monday.
 */
export function normalizeWeekStart(input: string | null | undefined, fallbackDate?: string): string {
  const fallback = fallbackDate && validDateString(fallbackDate) ? fallbackDate : businessDateIso();
  if (!input || !validDateString(input)) return mondayOf(fallback);
  return mondayOf(input);
}

export function weekDays(weekStart: string): WeekDay[] {
  return WEEKDAY_NAMES.map((weekdayName, index) => {
    const date = addDays(weekStart, index);
    const shortLabel = weekdayName.slice(0, 3).toUpperCase();
    return { date, weekday: weekdayName, shortLabel };
  });
}

export function weekRange(weekStart: string): { start: string; end: string } {
  return { start: weekStart, end: weekEndFor(weekStart) };
}
