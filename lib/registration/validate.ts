import { ApiError } from "../api";
import { STATE_CODES } from "../constants";
import type { ManualEventInput } from "./data";
import type { RegistrationRecordStatus } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_STATUSES: RegistrationRecordStatus[] = ["current", "expired", "unknown"];

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown, max: number, field: string, label: string, errors: Record<string, string>): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (raw.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
  return raw;
}

function optionalDate(value: unknown, field: string, label: string, errors: Record<string, string>): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (!DATE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
    errors[field] = `${label} must be a valid date (YYYY-MM-DD).`;
    return null;
  }
  return raw;
}

/** Validates a manually entered registration record. Nothing here is inferred. */
export function validateManualEvent(body: Record<string, unknown>): ManualEventInput {
  const errors: Record<string, string> = {};

  const stateCode = text(body.state_code).toUpperCase();
  if (!stateCode) errors.state_code = "State is required.";
  else if (!STATE_CODES.includes(stateCode as (typeof STATE_CODES)[number])) {
    errors.state_code = "Select a valid US state.";
  }

  const registrationDate = optionalDate(body.registration_date, "registration_date", "Registration date", errors);
  const expirationDate = optionalDate(body.expiration_date, "expiration_date", "Expiration date", errors);
  const plateNumber = optionalText(body.plate_number, 20, "plate_number", "Plate number", errors);
  const plateType = optionalText(body.plate_type, 40, "plate_type", "Plate type", errors);
  const registrationType = optionalText(body.registration_type, 80, "registration_type", "Registration type", errors);
  const reference = optionalText(body.reference, 200, "reference", "Source reference", errors);

  let plateYear: number | null = null;
  const rawYear = text(body.plate_year);
  if (rawYear) {
    const parsed = Number(rawYear);
    if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2100) {
      errors.plate_year = "Plate year must be a four-digit year.";
    } else {
      plateYear = parsed;
    }
  }

  const rawStatus = text(body.record_status) || "unknown";
  if (!RECORD_STATUSES.includes(rawStatus as RegistrationRecordStatus)) {
    errors.record_status = "Select a valid record status.";
  }

  if (!registrationDate && !expirationDate && !plateNumber && !registrationType) {
    errors.registration_date = "Enter at least a registration date, expiration date, plate number or registration type.";
  }

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  return {
    stateCode,
    registrationDate,
    expirationDate,
    plateNumber,
    plateType,
    plateYear,
    registrationType,
    recordStatus: rawStatus as RegistrationRecordStatus,
    reference,
  };
}
