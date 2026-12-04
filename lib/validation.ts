import {
  SALE_STATUS_VALUES,
  STATE_CODES,
  TITLE_SOURCE_VALUES,
  TITLE_STATUS_VALUES,
} from "./constants";

export type VehicleValues = {
  vin: string;
  year: string;
  make: string;
  model: string;
  location_id: string;
  sale_status: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  state: string;
  date_added: string;
  purchase_date: string | null;
  sale_date: string | null;
  title_number: string | null;
  title_source: string | null;
  repossession_date: string | null;
  repossessed_from: string | null;
  status: string;
  date_title_received: string | null;
  date_submitted: string | null;
  date_issued: string | null;
  notes: string | null;
  deal_number: string | null;
  bmv_state: string | null;
  paid_via: string | null;
  contact_date: string | null;
  complete_by: string | null;
};

type ValidationResult =
  | { ok: true; values: VehicleValues }
  | { ok: false; errors: Record<string, string> };

const VIN_STANDARD = /^[A-HJ-NPR-Z0-9]{17}$/;
const VIN_LOOSE = /^[A-Z0-9]{4,17}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const result = text(value);
  return result.length > 0 ? result : null;
}

function validDateString(raw: string): boolean {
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

type VehicleValidationOptions = {
  /** The deal number, BMV state, purchase date and phone are required when a
   *  new title is entered, but not when an older sold record is edited. */
  requireNewTitleFields?: boolean;
};

export function validateVehicle(
  body: Record<string, unknown>,
  options: VehicleValidationOptions = {},
): ValidationResult {
  const errors: Record<string, string> = {};
  const requireNewTitleFields = options.requireNewTitleFields ?? true;

  const rawVin = text(body.vin);
  const allowNonstandard = body.nonstandardVin === true || body.nonstandardVin === "true";
  const vinProblem = validateVin(rawVin, allowNonstandard);
  if (vinProblem) errors.vin = vinProblem;

  const yearNumber = Number(text(body.year));
  if (!text(body.year)) errors.year = "Year is required.";
  else if (!Number.isInteger(yearNumber) || yearNumber < 1885 || yearNumber > 2100) {
    errors.year = "Year must be a whole number between 1885 and 2100.";
  }

  const make = text(body.make);
  if (!make) errors.make = "Make is required.";
  else if (make.length > 80) errors.make = "Make must be 80 characters or fewer.";

  const model = text(body.model);
  if (!model) errors.model = "Model is required.";
  else if (model.length > 80) errors.model = "Model must be 80 characters or fewer.";

  const locationId = text(body.location_id);
  if (!locationId) errors.location_id = "Select a dealership location.";
  else if (!UUID.test(locationId)) errors.location_id = "Select a valid dealership location.";

  const saleStatus = text(body.sale_status) || "in_inventory";
  if (!SALE_STATUS_VALUES.includes(saleStatus as (typeof SALE_STATUS_VALUES)[number])) {
    errors.sale_status = "Select In Inventory or Sold.";
  }
  const isSale = saleStatus === "sold";

  const customerName = text(body.customer_name);
  if (isSale && !customerName) {
    errors.customer_name = "Customer name is required for a sold vehicle.";
  } else if (customerName.length > 200) {
    errors.customer_name = "Customer name must be 200 characters or fewer.";
  }

  const email = optionalText(body.customer_email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.customer_email = "Enter a valid email address.";
  }
  if (email && email.length > 200) errors.customer_email = "Email must be 200 characters or fewer.";

  const phone = optionalText(body.customer_phone);
  if (isSale && requireNewTitleFields && !phone) {
    errors.customer_phone = "Customer phone is required for a new title.";
  } else if (phone && phone.length > 40) {
    errors.customer_phone = "Phone must be 40 characters or fewer.";
  } else if (requireNewTitleFields && phone && (phone.match(/\d/g) ?? []).length < 7) {
    // Older records may contain notes such as "N/A"; only new titles are held
    // to the seven-digit rule.
    errors.customer_phone = "Enter a phone number with at least 7 digits.";
  }

  const state = text(body.state).toUpperCase();
  if (!state) errors.state = "Customer state is required.";
  else if (!STATE_CODES.includes(state as (typeof STATE_CODES)[number])) {
    errors.state = "Select a valid US state.";
  }

  const bmvState = text(body.bmv_state).toUpperCase();
  if (isSale && requireNewTitleFields && !bmvState) {
    errors.bmv_state = "BMV state is required for a new title.";
  } else if (bmvState && !STATE_CODES.includes(bmvState as (typeof STATE_CODES)[number])) {
    errors.bmv_state = "Select a valid BMV state.";
  }

  const dealNumber = optionalText(body.deal_number);
  if (isSale && requireNewTitleFields && !dealNumber) {
    errors.deal_number = "Deal number is required for a new title.";
  } else if (dealNumber && dealNumber.length > 60) {
    errors.deal_number = "Deal number must be 60 characters or fewer.";
  }

  const status = text(body.status) || "ready_to_process";
  if (!TITLE_STATUS_VALUES.includes(status as (typeof TITLE_STATUS_VALUES)[number])) {
    errors.status = "Select a valid title status.";
  }

  const titleSource = optionalText(body.title_source);
  if (titleSource && !TITLE_SOURCE_VALUES.includes(titleSource as (typeof TITLE_SOURCE_VALUES)[number])) {
    errors.title_source = "Select a valid title source.";
  }

  const repossessionDate = optionalDate(body.repossession_date, "repossession_date", errors);
  const repossessedFrom = optionalText(body.repossessed_from);
  if (repossessedFrom && repossessedFrom.length > 200) {
    errors.repossessed_from = "Repossessed from must be 200 characters or fewer.";
  }
  if (titleSource === "repossession") {
    if (!repossessionDate) {
      errors.repossession_date = "Repossession date is required when the title source is a repossession.";
    }
    if (!repossessedFrom) {
      errors.repossessed_from = "Enter the prior owner or lienholder the vehicle was repossessed from.";
    }
  }

  const paidVia = optionalText(body.paid_via);
  if (paidVia && paidVia.length > 80) errors.paid_via = "Paid via must be 80 characters or fewer.";

  const dateAdded = optionalDate(body.date_added, "date_added", errors) ?? new Date().toISOString().slice(0, 10);
  const purchaseDate = optionalDate(body.purchase_date, "purchase_date", errors);
  const saleDate = optionalDate(body.sale_date, "sale_date", errors);
  const dateTitleReceived = optionalDate(body.date_title_received, "date_title_received", errors);
  const dateSubmitted = optionalDate(body.date_submitted, "date_submitted", errors);
  const dateIssued = optionalDate(body.date_issued, "date_issued", errors);
  const contactDate = optionalDate(body.contact_date, "contact_date", errors);
  const completeBy = optionalDate(body.complete_by, "complete_by", errors);

  if (isSale && requireNewTitleFields && !purchaseDate && !errors.purchase_date) {
    errors.purchase_date = "Purchase date is required for a new title.";
  }
  if (purchaseDate && saleDate && saleDate < purchaseDate) {
    errors.sale_date = "Sale date cannot be before the purchase date.";
  }
  if (purchaseDate && completeBy && completeBy < purchaseDate) {
    errors.complete_by = "Completion deadline cannot be before the purchase date.";
  }

  const titleNumber = optionalText(body.title_number);
  if (titleNumber && titleNumber.length > 60) errors.title_number = "Title number must be 60 characters or fewer.";

  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      vin: normalizeVin(rawVin),
      year: String(yearNumber),
      make,
      model,
      location_id: locationId,
      sale_status: saleStatus,
      customer_name: customerName || null,
      customer_phone: phone,
      customer_email: email,
      state,
      date_added: dateAdded,
      purchase_date: purchaseDate,
      sale_date: saleDate,
      title_number: titleNumber,
      title_source: titleSource,
      repossession_date: repossessionDate,
      repossessed_from: repossessedFrom,
      status,
      date_title_received: dateTitleReceived,
      date_submitted: dateSubmitted,
      date_issued: dateIssued,
      notes,
      deal_number: dealNumber,
      bmv_state: bmvState || null,
      paid_via: paidVia,
      contact_date: contactDate,
      complete_by: completeBy,
    },
  };
}

export function validateCategory(value: unknown, allowed: readonly string[]): string | null {
  const category = text(value);
  return allowed.includes(category) ? category : null;
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
