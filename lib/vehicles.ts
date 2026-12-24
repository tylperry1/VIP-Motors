import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { VEHICLE_STATUSES } from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { linkCustomerVehicle } from "./customer-vehicles";
import { query, withTransaction } from "./db";
import { normalizeDealNumber, syncDealForVehicle } from "./deals";
import { ensureLocation } from "./locations";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid, normalizeVin, optionalText, text, validateVin } from "./validation";

export type Vehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  deal_number: string | null;
  deal_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  dealership_location_id: string | null;
  dealership_location: string;
  vehicle_location: string;
  status: string;
  notes: string | null;
  title_record_id: string | null;
  title_status: string | null;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  date_received: string | null;
  date_sent: string | null;
  date_returned: string | null;
  title_tracking_number: string | null;
  title_notes: string | null;
  processing_status: string | null;
  title_transaction_type: string | null;
  physical_location: string | null;
  physical_custodian: string | null;
  physical_location_verified: boolean | null;
  status_entered_at: string | null;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  open_exceptions: number;
  latest_bmv_status: string | null;
  latest_earnings_status: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_by_name: string | null;
  archive_reason: string | null;
  merged_into_vehicle_id: string | null;
  duplicate_exception_reason: string | null;
};

export type VehicleOption = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  label: string;
  deal_number?: string | null;
  title_state?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_dealership_location?: string | null;
  dealership_location_id?: string | null;
  dealership_location?: string | null;
};

export type VehicleValues = {
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  deal_number: string | null;
  deal_id: string | null;
  customer_id: string | null;
  dealership_location: string;
  vehicle_location: string;
  status: string;
  notes: string | null;
};

const SELECT = `
  SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.body_style, v.exterior_color,
         COALESCE(dl.deal_number, v.deal_number) AS deal_number, v.deal_id, v.customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         c.phone AS customer_phone,
         v.dealership_location_id, v.dealership_location, v.vehicle_location, v.status, v.notes,
         v.created_by, v.created_at, v.updated_at,
         v.deleted_at, v.deleted_by, v.archive_reason, v.merged_into_vehicle_id, v.duplicate_exception_reason,
         du.name AS deleted_by_name,
         t.id AS title_record_id, t.title_status, t.title_state, t.title_number,
         t.title_holder, t.title_location, t.date_received, t.date_sent, t.date_returned,
         t.tracking_number AS title_tracking_number, t.notes AS title_notes,
         t.processing_status, t.title_transaction_type, t.physical_location, t.physical_custodian,
         t.physical_location_verified, t.status_entered_at, t.assigned_employee_id,
         au.name AS assigned_employee_name,
         (SELECT COUNT(*)::int FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') AS open_exceptions,
         latest.bmv_status AS latest_bmv_status, latest.earnings_status AS latest_earnings_status
    FROM vehicles v
    LEFT JOIN customers c ON c.id = v.customer_id
    LEFT JOIN deals dl ON dl.id = v.deal_id
    LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
    LEFT JOIN users au ON au.id = t.assigned_employee_id
    LEFT JOIN users du ON du.id = v.deleted_by
    LEFT JOIN LATERAL (
      SELECT s.bmv_status, e.status AS earnings_status
        FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
       WHERE s.vehicle_id = v.id ORDER BY s.submission_date DESC, s.created_at DESC LIMIT 1
    ) latest ON true
`;

export type VehicleFilters = {
  search?: string;
  status?: string;
  holder?: string;
  titleStatus?: string;
  location?: string;
  vehicleLocation?: string;
  titleLocation?: string;
  locationScope?: LocationScope;
  page?: number;
  pageSize?: number;
  processingStatus?: string;
  processingGroup?: string;
  physicalLocation?: string;
  assignedEmployeeId?: string;
  transactionType?: string;
  insurance?: string;
  aging?: string;
  exception?: string;
  newTitles?: boolean;
  missingDocuments?: boolean;
  missingEarnings?: boolean;
  unverifiedLocation?: boolean;
  bmvRejected?: boolean;
  overdueFollowUps?: boolean;
  waitingOn?: string;
  urgency?: string;
  repossessions?: boolean;
  wholesaleDealerTransfers?: boolean;
  sort?: string;
  archived?: "exclude" | "only" | "include";
};

function buildWhere(filters: VehicleFilters) {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const status = filters.status && VEHICLE_STATUSES.values.includes(filters.status) ? filters.status : "";
  const holder = (filters.holder ?? "").trim();
  const titleStatus = (filters.titleStatus ?? "").trim();
  const location = (filters.location ?? "").trim().slice(0, 100);
  const vehicleLocation = (filters.vehicleLocation ?? "").trim().slice(0, 100);
  const titleLocation = (filters.titleLocation ?? "").trim().slice(0, 100);
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params: unknown[] = [
    search ? `%${search}%` : "",
    status,
    holder,
    titleStatus,
    location ? `%${location}%` : "",
    vehicleLocation ? `%${vehicleLocation}%` : "",
    titleLocation ? `%${titleLocation}%` : "",
  ];
  let scopeClause = "";
  if (filters.locationScope) {
    const scope = locationScopeClause("v.dealership_location_id", filters.locationScope, params.length + 1);
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  const extra: string[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    extra.push(clause.replace("$?", `$${params.length}`));
  };
  if (filters.processingStatus) add("t.processing_status = $?", filters.processingStatus);
  const groupMap: Record<string, string[]> = {
    processing: [
      "total_loss_reported", "insurance_claim_opened", "settlement_pending", "settlement_approved",
      "disposition_confirmed", "title_documents_requested", "awaiting_original_title", "title_received",
      "awaiting_documents", "ready_for_processing", "in_progress", "final_disposition_recorded",
    ],
    awaiting_processing: [
      "total_loss_reported", "insurance_claim_opened", "settlement_pending", "settlement_approved",
      "disposition_confirmed", "title_documents_requested", "awaiting_original_title", "title_received",
      "awaiting_documents", "ready_for_processing", "final_disposition_recorded",
    ],
    in_progress: ["in_progress"],
    ready_for_bmv: ["ready_for_bmv"],
    submitted_to_bmv: ["submitted_to_bmv", "bmv_pending", "bmv_approved"],
    awaiting_return: ["awaiting_return", "returned_to_dealership", "ready_for_filing", "filed_stored"],
    awaiting_returned_title: ["awaiting_return", "bmv_approved"],
  };
  if (filters.processingGroup && groupMap[filters.processingGroup]) {
    add("t.processing_status = ANY($?::text[])", groupMap[filters.processingGroup]);
  }
  if (filters.physicalLocation) add("COALESCE(t.physical_location, '') ILIKE $?", `%${filters.physicalLocation.trim().slice(0, 100)}%`);
  if (filters.assignedEmployeeId && isUuid(filters.assignedEmployeeId)) {
    add("t.assigned_employee_id = $?::uuid", filters.assignedEmployeeId);
  }
  if (filters.transactionType) add("t.title_transaction_type = $?", filters.transactionType);
  if (filters.insurance) {
    const insuranceConditions: Record<string, string> = {
      all: "true",
      open: "i.stage <> 'completed'",
      settlement_pending: "(i.stage = 'settlement_pending' OR (i.settlement_status IN ('pending','under_review') AND i.stage <> 'completed'))",
      awaiting_original_title: "i.stage = 'awaiting_original_title'",
      awaiting_documents: "i.stage = 'awaiting_documents'",
      ready_for_bmv: "i.stage = 'ready_for_bmv'",
      submitted: "i.stage IN ('submitted_to_bmv','bmv_pending')",
      bmv_rejected: "i.stage = 'bmv_rejected'",
      completed: "i.stage = 'completed'",
      exceptions: "(i.stage = 'exception_needs_attention' OR EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = i.vehicle_id AND x.status = 'open'))",
    };
    const condition = insuranceConditions[filters.insurance];
    if (condition) {
      extra.push(`EXISTS (SELECT 1 FROM insurance_total_loss_details i WHERE i.vehicle_id = v.id AND ${condition})`);
    }
  }
  if (filters.exception) add("EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open')", true);
  if (filters.waitingOn) add("t.waiting_on = $?", filters.waitingOn);
  if (filters.urgency === "urgent") {
    extra.push(`(t.processing_status = 'bmv_rejected' OR t.processing_status IN ('exception_needs_attention','awaiting_return') OR EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open' AND x.priority IN ('urgent','high')) OR (t.status_entered_at <= now() - ((SELECT overdue_days FROM title_aging_settings WHERE id = 1) || ' days')::interval AND t.processing_status NOT IN ('completed','filed_stored')))`);
  } else if (filters.urgency === "awaiting") {
    extra.push(`(t.processing_status IN ('ready_for_bmv','awaiting_original_title','awaiting_documents','ready_for_processing','title_received') OR t.physical_location_verified = false OR NULLIF(btrim(COALESCE(t.physical_location, '')), '') IS NULL OR t.physical_location = 'Unknown / Needs Verification' OR t.processing_status = 'awaiting_documents' OR EXISTS (SELECT 1 FROM title_document_requirements r WHERE r.active = true AND r.required = true AND (r.state_code = COALESCE(t.title_state, '') OR r.state_code IN ('ALL','*')) AND (r.transaction_type IS NULL OR r.transaction_type = t.title_transaction_type) AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id) AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id AND a.original_filename ILIKE '%' || r.name || '%')))`);
  } else if (filters.urgency === "follow_up") {
    extra.push("(t.follow_up_date IS NOT NULL AND t.follow_up_date <= CURRENT_DATE AND t.processing_status NOT IN ('completed','filed_stored'))");
  } else if (filters.urgency === "exception") {
    extra.push("((t.processing_status = 'bmv_rejected') OR EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') OR EXISTS (SELECT 1 FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id WHERE s.vehicle_id = v.id AND s.status = 'qualifying' AND e.id IS NULL))");
  }
  if (filters.overdueFollowUps) extra.push("t.follow_up_date IS NOT NULL AND t.follow_up_date < CURRENT_DATE AND t.processing_status NOT IN ('completed','filed_stored')");
  if (filters.repossessions) {
    extra.push(`EXISTS (
      SELECT 1 FROM title_transactions rtx
       WHERE rtx.vehicle_id = v.id AND rtx.deleted_at IS NULL
         AND (rtx.transaction_type = 'repossession_title_processing' OR COALESCE(rtx.notes, '') ILIKE '%repossession%')
    )`);
  }
  if (filters.wholesaleDealerTransfers) {
    extra.push(`(
      v.status = 'wholesale'
      OR t.title_transaction_type = 'dealer_to_dealer_transfer'
      OR EXISTS (
        SELECT 1 FROM title_transactions wtx
         WHERE wtx.vehicle_id = v.id AND wtx.deleted_at IS NULL
           AND (wtx.transaction_type = 'dealer_handoff' OR wtx.title_transaction_type = 'dealer_to_dealer_transfer')
      )
    )`);
  }
  if (filters.newTitles) extra.push("v.created_at >= now() - interval '7 days'");
  if (filters.unverifiedLocation) {
    extra.push("(t.physical_location_verified = false OR NULLIF(btrim(COALESCE(t.physical_location, '')), '') IS NULL OR t.physical_location = 'Unknown / Needs Verification')");
  }
  if (filters.bmvRejected) {
    extra.push("(t.processing_status = 'bmv_rejected' OR EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.bmv_status = 'rejected'))");
  }
  if (filters.missingEarnings) {
    extra.push("EXISTS (SELECT 1 FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id WHERE s.vehicle_id = v.id AND s.status = 'qualifying' AND e.id IS NULL)");
  }
  if (filters.missingDocuments) {
    extra.push(`(t.processing_status = 'awaiting_documents' OR EXISTS (
      SELECT 1 FROM title_document_requirements r
       WHERE r.active = true AND r.required = true
         AND (r.state_code = COALESCE(t.title_state, '') OR r.state_code IN ('ALL','*'))
         AND (r.transaction_type IS NULL OR r.transaction_type = t.title_transaction_type)
         AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
         AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id AND a.original_filename ILIKE '%' || r.name || '%')
    ))`);
  }
  if (filters.aging) {
    const column = filters.aging === "overdue" ? "overdue_days" : filters.aging === "alert" ? "alert_days" : "warning_days";
    extra.push(`t.status_entered_at <= now() - ((SELECT ${column} FROM title_aging_settings WHERE id = 1) || ' days')::interval AND t.processing_status NOT IN ('completed','filed_stored')`);
  }
  const archiveClause = filters.archived === "only" ? "v.deleted_at IS NOT NULL" : filters.archived === "include" ? "TRUE" : "v.deleted_at IS NULL";
  const where = `
    WHERE ${archiveClause}
    AND ($1 = '' OR
      v.vin ILIKE $1 OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE regexp_replace($1, '[[:space:]-]', '', 'g') OR
      v.make ILIKE $1 OR v.model ILIKE $1 OR COALESCE(v.trim, '') ILIKE $1 OR
      v.year::text ILIKE $1 OR COALESCE(v.deal_number, '') ILIKE $1 OR
      CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $1 OR
      COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1 OR
      COALESCE(c.phone, '') ILIKE $1 OR COALESCE(t.title_number, '') ILIKE $1 OR
      COALESCE(t.title_location, '') ILIKE $1 OR COALESCE(t.title_holder, '') ILIKE $1 OR
      COALESCE(v.notes, '') ILIKE $1 OR
      EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND (
        COALESCE(s.receipt_number, '') ILIKE $1 OR COALESCE(s.confirmation_number, '') ILIKE $1 OR
        s.id::text ILIKE $1 OR s.title_transaction_id::text ILIKE $1)) OR
      EXISTS (SELECT 1 FROM title_transactions tx WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL AND (
        COALESCE(tx.receipt_number, '') ILIKE $1 OR COALESCE(tx.submission_reference, '') ILIKE $1 OR tx.id::text ILIKE $1)) OR
      EXISTS (SELECT 1 FROM dealers d JOIN title_transactions tx ON tx.dealer_id = d.id
               WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL AND d.name ILIKE $1) OR
      EXISTS (SELECT 1 FROM users eu WHERE eu.id = t.assigned_employee_id AND eu.name ILIKE $1))
    AND ($2 = '' OR v.status = $2)
    AND ($3 = '' OR t.title_holder = $3)
    AND ($4 = '' OR t.title_status = $4)
    AND ($5 = '' OR v.dealership_location ILIKE $5)
    AND ($6 = '' OR v.vehicle_location ILIKE $6)
    AND ($7 = '' OR COALESCE(t.title_location, '') ILIKE $7)
    ${scopeClause}
    ${extra.length ? `AND ${extra.join(" AND ")}` : ""}
  `;
  return { params, where, page, pageSize };
}

const VEHICLE_SORTS: Record<string, string> = {
  newest: "v.created_at DESC",
  oldest: "v.created_at ASC",
  updated: "v.updated_at DESC",
  year_desc: "v.year DESC, v.make ASC, v.model ASC",
  year_asc: "v.year ASC, v.make ASC, v.model ASC",
  vin: "v.vin ASC",
};

export async function listVehicles(filters: VehicleFilters): Promise<{
  vehicles: Vehicle[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const { params, where, page, pageSize } = buildWhere(filters);
  const orderBy = VEHICLE_SORTS[filters.sort ?? ""] ?? VEHICLE_SORTS.newest;
  const limitIndex = params.length + 1;
  const offsetIndex = params.length + 2;
  const [rows, countRows] = await Promise.all([
    query<Vehicle>(
      `${SELECT} ${where} ORDER BY ${orderBy} LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM vehicles v
         LEFT JOIN customers c ON c.id = v.customer_id
         LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
         ${where}`,
      params,
    ),
  ]);
  const total = countRows[0]?.total ?? 0;
  return { vehicles: rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getVehicle(id: string, options: { includeArchived?: boolean } = {}): Promise<Vehicle | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Vehicle>(
    `${SELECT} WHERE v.id = $1 ${options.includeArchived ? "" : "AND v.deleted_at IS NULL"} LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function searchVehicleOptions(
  search = "",
  customerId = "",
  locationScope?: LocationScope,
): Promise<VehicleOption[]> {
  const term = search.trim().slice(0, 100);
  const ownerId = isUuid(customerId) ? customerId : "";
  const scope = locationScopeClause("v.dealership_location_id", locationScope ?? { mode: "all" }, 3);
  const rows = await query<VehicleOption>(
    `SELECT v.id, v.vin, v.year, v.make, v.model, concat_ws(' ', v.year, v.make, v.model) AS label,
            v.deal_number, t.title_state,
            v.customer_id,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            c.phone AS customer_phone,
            c.dealership_location AS customer_dealership_location,
            v.dealership_location_id, v.dealership_location
       FROM vehicles v
       LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
       LEFT JOIN customers c ON c.id = v.customer_id
      WHERE v.deleted_at IS NULL
        AND ($1 = ''
        OR v.vin ILIKE $1
        OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE regexp_replace($1, '[[:space:]-]', '', 'g')
        OR v.make ILIKE $1 OR v.model ILIKE $1 OR v.year::text ILIKE $1
        OR concat_ws(' ', v.year, v.make, v.model) ILIKE $1
        OR v.id::text ILIKE $1
        OR COALESCE(v.deal_number, '') ILIKE $1)
        AND ($2 = '' OR v.customer_id = NULLIF($2, '')::uuid)
        AND ${scope.sql}
      ORDER BY v.created_at DESC
      LIMIT 100`,
    [term ? `%${term}%` : "", ownerId, ...scope.params],
  );
  return rows;
}

export function validateVehicleInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: VehicleValues;
} {
  const errors: Record<string, string> = {};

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

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
  };

  const trim = limit(body.trim, "trim", "Trim", 80);
  const body_style = limit(body.body_style, "body_style", "Body style", 80);
  const exterior_color = limit(body.exterior_color, "exterior_color", "Exterior color", 60);
  const deal_number = limit(body.deal_number, "deal_number", "Deal number", 60);

  const deal_id = optionalText(body.deal_id);
  if (deal_id && !isUuid(deal_id)) errors.deal_id = "Select a valid deal.";

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  // Both locations are optional so an admin can create an unassigned record from the Unassigned view.
  const dealership_location = text(body.dealership_location).slice(0, 120);
  const vehicle_location = text(body.vehicle_location).slice(0, 120);

  const status = text(body.status) || "in_inventory";
  if (!VEHICLE_STATUSES.values.includes(status)) errors.status = "Select a valid vehicle status.";
  // A retail sale must have a deal number so one deal record can be kept in sync.
  // Inventory, pending and wholesale vehicles do not require a retail deal.
  if (status === "sold" && !deal_number) {
    errors.deal_number = "A sold vehicle needs a deal number.";
  }

  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      vin: normalizeVin(rawVin),
      year: Number.isFinite(yearNumber) ? yearNumber : 0,
      make,
      model,
      trim,
      body_style,
      exterior_color,
      deal_number,
      deal_id,
      customer_id,
      dealership_location,
      vehicle_location,
      status,
      notes,
    },
  };
}

async function assertCustomer(client: PoolClient, customerId: string | null) {
  if (!customerId) return;
  const found = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [customerId]);
  if (!found.rows[0]) throw new ApiError(400, "Selected customer not found.", { customer_id: "Customer not found." });
}

export type ExistingVehicleMatch = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  status: string;
  dealership_location: string | null;
  dealership_location_id: string | null;
  deleted_at: string | null;
  title_record_id: string | null;
  title_status: string | null;
  active_title_transactions: number;
  latest_title_transaction_date: string | null;
};

async function findVehicleByVinWithClient(
  client: PoolClient | null,
  vin: string,
): Promise<ExistingVehicleMatch | null> {
  const normalized = vin.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const sql = `SELECT v.id, v.vin, v.year, v.make, v.model, v.status,
            COALESCE(l.name, v.dealership_location) AS dealership_location,
            v.dealership_location_id, v.deleted_at,
            t.id AS title_record_id, t.title_status,
            (SELECT COUNT(*)::int FROM title_transactions tx
              WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL) AS active_title_transactions,
            (SELECT MAX(tx.transaction_date)::text FROM title_transactions tx
              WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL) AS latest_title_transaction_date
       FROM vehicles v
       LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
       LEFT JOIN locations l ON l.id = v.dealership_location_id
      WHERE regexp_replace(upper(v.vin), '[^A-Z0-9]', '', 'g') = $1
      ORDER BY (v.deleted_at IS NULL) DESC, v.created_at ASC
      LIMIT 1`;
  const rows = client
    ? (await client.query<ExistingVehicleMatch>(sql, [normalized])).rows
    : await query<ExistingVehicleMatch>(sql, [normalized]);
  return rows[0] ?? null;
}

/** Finds an existing vehicle by VIN, including archived rows, without changing it. */
export async function findVehicleByVin(vin: string): Promise<ExistingVehicleMatch | null> {
  return findVehicleByVinWithClient(null, vin);
}

export async function createVehicle(
  values: VehicleValues,
  userId: string | null,
  options: { duplicateExceptionReason?: string | null } = {},
): Promise<string> {
  const duplicateExceptionReason = (options.duplicateExceptionReason ?? "").trim().slice(0, 1000) || null;
  try {
    return await withTransaction(async (client) => {
      const existingVehicle = await findVehicleByVinWithClient(client, values.vin);
      if (existingVehicle && !duplicateExceptionReason) {
        throw new ApiError(
          409,
          existingVehicle.deleted_at
            ? "This VIN exists on an archived vehicle. Review the archived vehicle before creating another record."
            : "This VIN already exists on file. Open the existing vehicle instead of creating a duplicate.",
          { vin: "This VIN is already on file." },
          { existingVehicle },
        );
      }
      await assertCustomer(client, values.customer_id);
      const dealershipLocation = await ensureLocation(client, values.dealership_location);
      const vehicleLocation = await ensureLocation(client, values.vehicle_location);
      const dealershipName = dealershipLocation?.name ?? values.dealership_location;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO vehicles
           (vin, year, make, model, trim, body_style, exterior_color, deal_number, customer_id,
            dealership_location, vehicle_location, dealership_location_id, vehicle_location_id,
            status, notes, created_by, duplicate_exception_reason, duplicate_exception_by, duplicate_exception_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         RETURNING id`,
        [
          values.vin,
          values.year,
          values.make,
          values.model,
          values.trim,
          values.body_style,
          values.exterior_color,
          values.deal_number,
          values.customer_id,
          dealershipName,
          vehicleLocation?.name ?? values.vehicle_location,
          dealershipLocation?.id ?? null,
          vehicleLocation?.id ?? null,
          values.status,
          values.notes,
          userId,
          duplicateExceptionReason,
          duplicateExceptionReason ? userId : null,
          duplicateExceptionReason ? new Date() : null,
        ],
      );
      const id = inserted.rows[0].id;

      const dealSync = await syncDealForVehicle(client, {
        vehicleId: id,
        customerId: values.customer_id,
        dealId: values.deal_id,
        dealNumber: values.deal_number,
        locationId: dealershipLocation?.id ?? null,
        locationName: dealershipName,
        userId,
        vehicleStatus: values.status,
      });
      await client.query("UPDATE vehicles SET deal_id = $2, deal_number = $3 WHERE id = $1", [id, dealSync.dealId, dealSync.dealNumber]);

      await linkCustomerVehicle(client, id, values.customer_id, null);

      await client.query(
        `INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id, deal_number)
         VALUES ($1, 'waiting_to_receive', $2, $3, $4)`,
        [id, dealershipName, dealershipLocation?.id ?? null, dealSync.dealNumber],
      );
      await client.query(
        `INSERT INTO title_transactions
           (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id)
         VALUES ($1, 'other', CURRENT_DATE, 'Initial title record created', $2, $3)`,
        [id, userId, dealershipLocation?.id ?? null],
      );

      if (values.customer_id) {
        await logCustomerActivity(
          {
            customerId: values.customer_id,
            actorId: userId,
            activityType: "vehicle.linked",
            description: `Vehicle ${values.year} ${values.make} ${values.model} (VIN ${values.vin}) added${
              dealSync.dealNumber ? ` — deal ${dealSync.dealNumber}` : ""
            } at ${dealershipName}.`,
            metadata: { vehicleId: id, dealNumber: dealSync.dealNumber, dealershipLocation: dealershipName },
          },
          client,
        );
      }
      return id;
    });
  } catch (error) {
    if ((error as { code?: string; constraint?: string }).code === "23505" && ["vehicles_vin_unique", "vehicles_vin_active_unique"].includes((error as { constraint?: string }).constraint ?? "")) {
      const existingVehicle = await findVehicleByVin(values.vin);
      throw new ApiError(
        409,
        existingVehicle
          ? "This VIN already exists on file. Open the existing vehicle instead of creating a duplicate."
          : "A vehicle with this VIN already exists.",
        { vin: "This VIN is already on file." },
        existingVehicle ? { existingVehicle } : undefined,
      );
    }
    throw error;
  }
}

export async function updateVehicle(
  id: string,
  values: VehicleValues,
  userId: string | null = null,
  options: { confirmDealChange?: boolean } = {},
): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
  try {
    await withTransaction(async (client) => {
      const existingRows = await client.query<{
        id: string;
        customer_id: string | null;
        deal_number: string | null;
        deal_id: string | null;
        dealership_location: string;
        dealership_location_id: string | null;
        year: number;
        make: string;
        model: string;
        vin: string;
      }>(
        `SELECT id, customer_id, deal_number, deal_id, dealership_location, dealership_location_id,
                year, make, model, vin
           FROM vehicles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      );
      const existing = existingRows.rows[0];
      if (!existing) throw new ApiError(404, "Vehicle not found.");
      const previousDealNumber = normalizeDealNumber(existing.deal_number);
      const requestedDealNumber = normalizeDealNumber(values.deal_number);
      const legacySameNumber = !values.deal_id && requestedDealNumber === previousDealNumber;
      const dealRelationshipChanges = Boolean(existing.deal_id) && (
        values.deal_id ? values.deal_id !== existing.deal_id : !legacySameNumber
      );
      if (dealRelationshipChanges && !options.confirmDealChange) {
        throw new ApiError(
          409,
          "Confirm the deal change before saving. The vehicle is currently linked to a different deal.",
          { deal_id: "Confirm the deal change.", deal_number: "Confirm the deal change." },
        );
      }
      await assertCustomer(client, values.customer_id);
      const dealershipLocation = await ensureLocation(client, values.dealership_location);
      const vehicleLocation = await ensureLocation(client, values.vehicle_location);
      const dealershipName = dealershipLocation?.name ?? values.dealership_location;

      await client.query(
        `UPDATE vehicles
            SET vin = $2, year = $3, make = $4, model = $5, trim = $6, body_style = $7,
                exterior_color = $8, deal_number = $9, customer_id = $10,
                dealership_location = $11, vehicle_location = $12, status = $13, notes = $14,
                dealership_location_id = $15, vehicle_location_id = $16
          WHERE id = $1`,
        [
          id,
          values.vin,
          values.year,
          values.make,
          values.model,
          values.trim,
          values.body_style,
          values.exterior_color,
          values.deal_number,
          values.customer_id,
          dealershipName,
          vehicleLocation?.name ?? values.vehicle_location,
          values.status,
          values.notes,
          dealershipLocation?.id ?? null,
          vehicleLocation?.id ?? null,
        ],
      );

      const dealSync = await syncDealForVehicle(client, {
        vehicleId: id,
        customerId: values.customer_id,
        dealId: values.deal_id,
        dealNumber: values.deal_number,
        locationId: dealershipLocation?.id ?? null,
        locationName: dealershipName,
        userId,
        vehicleStatus: values.status,
      });
      const effectiveDealNumber = dealSync.dealNumber;
      await client.query("UPDATE vehicles SET deal_id = $2, deal_number = $3 WHERE id = $1", [id, dealSync.dealId, effectiveDealNumber]);

      // Carry deal number and initial dealership location into the title record.
      // A title that has already moved away from the old dealership keeps its
      // current location; only an empty/original dealership location follows.
      await client.query(
        `UPDATE title_records
            SET deal_number = $2,
                title_location = CASE
                  WHEN NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                    OR title_location = $3
                    OR title_location_id = $5::uuid
                  THEN $4
                  ELSE title_location
                END,
                title_location_id = CASE
                  WHEN NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                    OR title_location = $3
                    OR title_location_id = $5::uuid
                  THEN $6::uuid
                  ELSE title_location_id
                END,
                physical_location = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                  THEN $4
                  ELSE physical_location
                END,
                physical_location_verified = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN false
                  ELSE physical_location_verified
                END,
                physical_location_verified_at = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN NULL
                  ELSE physical_location_verified_at
                END,
                physical_location_verified_by = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN NULL
                  ELSE physical_location_verified_by
                END,
                physical_location_verified_by_name = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN NULL
                  ELSE physical_location_verified_by_name
                END,
                physical_location_verification_notes = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN NULL
                  ELSE physical_location_verification_notes
                END,
                physical_location_verification_attachment_id = CASE
                  WHEN (NULLIF(btrim(COALESCE(title_location, '')), '') IS NULL
                        OR title_location = $3
                        OR title_location_id = $5::uuid)
                   AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                        OR physical_location = $3
                        OR physical_location = title_location)
                   AND physical_location IS DISTINCT FROM $4
                  THEN NULL
                  ELSE physical_location_verification_attachment_id
                END
          WHERE vehicle_id = $1`,
        [
          id,
          effectiveDealNumber,
          existing.dealership_location,
          dealershipName,
          existing.dealership_location_id,
          dealershipLocation?.id ?? null,
        ],
      );

      await linkCustomerVehicle(client, id, values.customer_id, existing.customer_id);
      if (existing.customer_id !== values.customer_id) {
        if (existing.customer_id) {
          await logCustomerActivity(
            {
              customerId: existing.customer_id,
              actorId: userId,
              activityType: "vehicle.unlinked",
              description: `Vehicle ${values.year} ${values.make} ${values.model} (VIN ${values.vin}) is no longer listed as this customer's current vehicle. Historical records are preserved.`,
              metadata: { vehicleId: id },
            },
            client,
          );
        }
        if (values.customer_id) {
          await logCustomerActivity(
            {
              customerId: values.customer_id,
              actorId: userId,
              activityType: "vehicle.linked",
              description: `Vehicle ${values.year} ${values.make} ${values.model} (VIN ${values.vin}) linked${
                effectiveDealNumber ? ` — deal ${effectiveDealNumber}` : ""
              }.`,
              metadata: { vehicleId: id, dealNumber: effectiveDealNumber },
            },
            client,
          );
        }
      } else if (values.customer_id && previousDealNumber !== (effectiveDealNumber ?? "")) {
        await logCustomerActivity(
          {
            customerId: values.customer_id,
            actorId: userId,
            activityType: "deal.updated",
            description: `Deal number for VIN ${values.vin} changed from ${existing.deal_number || "—"} to ${effectiveDealNumber || "—"}.`,
            metadata: { vehicleId: id, dealNumber: effectiveDealNumber },
          },
          client,
        );
      }
    });
  } catch (error) {
    if ((error as { code?: string; constraint?: string }).code === "23505" && ["vehicles_vin_unique", "vehicles_vin_active_unique"].includes((error as { constraint?: string }).constraint ?? "")) {
      const existingVehicle = await findVehicleByVin(values.vin);
      throw new ApiError(
        409,
        existingVehicle
          ? "Another vehicle already uses this VIN. Open the existing vehicle instead of creating a duplicate."
          : "Another vehicle already uses this VIN.",
        { vin: "This VIN is already on file." },
        existingVehicle ? { existingVehicle } : undefined,
      );
    }
    throw error;
  }
}
