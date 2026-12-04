import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { lockDealGraph } from "./deal-locks";
import {
  STATE_CODES,
  TOTAL_LOSS_CONTACT_METHOD_VALUES,
  TOTAL_LOSS_STATUS_VALUES,
} from "./constants";
import { isUuid, normalizeVin, optionalDate, validateVin } from "./validation";
import { ensureCustomerForVehicle, linkVehicleToCustomer } from "./customers";
import { syncDealForVehicle } from "./deals";
import type { DocumentRecord } from "./vehicles";
import type { Expense } from "./expenses";

export type TotalLossCase = {
  id: string;
  vehicle_id: string;
  insurance_company: string;
  claim_number: string | null;
  adjuster_name: string | null;
  adjuster_phone: string | null;
  adjuster_email: string | null;
  accident_date: string | null;
  total_loss_date: string | null;
  settlement_amount: string | null;
  lienholder: string | null;
  loan_payoff_amount: string | null;
  customer_notes: string | null;
  status: string;
  settlement_check_received: boolean;
  settlement_check_date: string | null;
  payoff_sent_date: string | null;
  payoff_confirmed: boolean;
  title_received_date: string | null;
  title_transferred: boolean;
  bmv_submitted_date: string | null;
  bmv_reference: string | null;
  title_requirements_complete: boolean;
  next_follow_up_date: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  customer_state: string;
  customer_id: string | null;
  deal_number: string | null;
  deal_id: string | null;
  location_id: string;
  location_name: string;
  vehicle_status: string;
  title_number: string | null;
  purchase_date: string | null;
  bmv_state: string | null;
};

export type TotalLossFollowUp = {
  id: string;
  case_id: string;
  contacted_on: string;
  contact_method: string;
  contacted_person: string | null;
  discussion: string | null;
  next_follow_up_date: string | null;
  outstanding_requirements: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type TotalLossFilters = {
  status?: string;
  locationId?: string;
  insurance?: string;
  customer?: string;
  vin?: string;
  page?: number;
  pageSize?: number;
};

export type TotalLossListResult = {
  cases: TotalLossCase[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type TotalLossCounts = {
  open: number;
  waitingInsurance: number;
  awaitingChecks: number;
  awaitingPayoff: number;
  awaitingTitles: number;
  completed: number;
};

export type TotalLossValues = {
  vehicle_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_state: string | null;
  customer_id: string | null;
  deal_number: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  vin: string | null;
  location_id: string | null;
  insurance_company: string;
  claim_number: string | null;
  adjuster_name: string | null;
  adjuster_phone: string | null;
  adjuster_email: string | null;
  accident_date: string | null;
  total_loss_date: string | null;
  settlement_amount: string | null;
  lienholder: string | null;
  loan_payoff_amount: string | null;
  customer_notes: string | null;
  status: string;
  settlement_check_received: boolean;
  settlement_check_date: string | null;
  payoff_sent_date: string | null;
  payoff_confirmed: boolean;
  title_received_date: string | null;
  title_transferred: boolean;
  bmv_submitted_date: string | null;
  bmv_reference: string | null;
  title_requirements_complete: boolean;
};

export type TotalLossFollowUpValues = {
  contacted_on: string;
  contact_method: string;
  contacted_person: string | null;
  discussion: string | null;
  next_follow_up_date: string | null;
  outstanding_requirements: string | null;
};

const SELECT = `
  SELECT c.*, v.vin, v.year, v.make, v.model, v.customer_name, v.customer_phone,
         v.customer_email, v.state AS customer_state, v.customer_id, v.deal_number, v.deal_id,
         v.location_id, v.status AS vehicle_status,
         v.title_number, v.purchase_date, v.bmv_state, l.location_name
    FROM total_loss_cases c
    JOIN vehicles v ON v.id = c.vehicle_id
    JOIN locations l ON l.id = v.location_id
`;

const SORT = "ORDER BY c.updated_at DESC, c.created_at DESC";

function normalizeFilters(filters: TotalLossFilters) {
  const status = TOTAL_LOSS_STATUS_VALUES.includes(filters.status ?? "") ? filters.status ?? "" : "";
  const locationId = isUuid(filters.locationId ?? "") ? (filters.locationId as string) : "";
  const insurance = (filters.insurance ?? "").trim().slice(0, 100);
  const customer = (filters.customer ?? "").trim().slice(0, 100);
  const vin = normalizeVin((filters.vin ?? "").trim().slice(0, 40));
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  return {
    status,
    locationId,
    insurance: insurance ? `%${insurance}%` : "",
    customer: customer ? `%${customer}%` : "",
    vin: vin ? `%${vin}%` : "",
    page,
    pageSize,
  };
}

export async function listTotalLossCases(filters: TotalLossFilters): Promise<TotalLossListResult> {
  const { status, locationId, insurance, customer, vin, page, pageSize } = normalizeFilters(filters);
  const params = [status, locationId, insurance, customer, vin];
  const where = `
    WHERE ($1 = '' OR c.status = $1)
      AND (NULLIF($2, '') IS NULL OR v.location_id = NULLIF($2, '')::uuid)
      AND ($3 = '' OR c.insurance_company ILIKE $3)
      AND ($4 = '' OR (
        COALESCE(v.customer_name, '') ILIKE $4 OR
        COALESCE(v.customer_phone, '') ILIKE $4 OR
        COALESCE(v.customer_email, '') ILIKE $4
      ))
      AND ($5 = '' OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $5)
  `;

  const [cases, countRows] = await Promise.all([
    query<TotalLossCase>(
      `${SELECT} ${where} ${SORT} LIMIT $6 OFFSET $7`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM total_loss_cases c
         JOIN vehicles v ON v.id = c.vehicle_id
        ${where}`,
      params,
    ),
  ]);

  const total = countRows[0]?.total ?? 0;
  return {
    cases,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getTotalLossCase(id: string): Promise<TotalLossCase | null> {
  const rows = await query<TotalLossCase>(`${SELECT} WHERE c.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function getTotalLossForVehicle(
  vehicleId: string,
): Promise<Pick<TotalLossCase, "id" | "status" | "insurance_company" | "claim_number"> | null> {
  const rows = await query<Pick<TotalLossCase, "id" | "status" | "insurance_company" | "claim_number">>(
    "SELECT id, status, insurance_company, claim_number FROM total_loss_cases WHERE vehicle_id = $1 LIMIT 1",
    [vehicleId],
  );
  return rows[0] ?? null;
}

export async function getTotalLossCounts(): Promise<TotalLossCounts> {
  const rows = await query<{
    open: number;
    waiting_insurance: number;
    awaiting_checks: number;
    awaiting_payoff: number;
    awaiting_titles: number;
    completed: number;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status <> 'completed')::int AS open,
       COUNT(*) FILTER (WHERE status = 'waiting_on_insurance')::int AS waiting_insurance,
       COUNT(*) FILTER (WHERE status = 'awaiting_settlement_check')::int AS awaiting_checks,
       COUNT(*) FILTER (WHERE status = 'awaiting_lienholder_payoff')::int AS awaiting_payoff,
       COUNT(*) FILTER (WHERE status = 'awaiting_title')::int AS awaiting_titles,
       COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
     FROM total_loss_cases`,
  );
  const counts = rows[0];
  return {
    open: counts?.open ?? 0,
    waitingInsurance: counts?.waiting_insurance ?? 0,
    awaitingChecks: counts?.awaiting_checks ?? 0,
    awaitingPayoff: counts?.awaiting_payoff ?? 0,
    awaitingTitles: counts?.awaiting_titles ?? 0,
    completed: counts?.completed ?? 0,
  };
}

export async function getTotalLossInsuranceCompanies(): Promise<string[]> {
  const rows = await query<{ insurance_company: string }>(
    `SELECT DISTINCT insurance_company
       FROM total_loss_cases
      WHERE trim(insurance_company) <> ''
      ORDER BY insurance_company`,
  );
  return rows.map((row) => row.insurance_company);
}

export async function getTotalLossFollowUps(caseId: string): Promise<TotalLossFollowUp[]> {
  return query<TotalLossFollowUp>(
    `SELECT f.*, u.name AS created_by_name
       FROM total_loss_followups f
       LEFT JOIN users u ON u.id = f.created_by
      WHERE f.case_id = $1
      ORDER BY f.contacted_on DESC, f.created_at DESC`,
    [caseId],
  );
}

export async function getTotalLossDocuments(caseId: string): Promise<DocumentRecord[]> {
  return query<DocumentRecord>(
    `SELECT d.*, u.name AS uploaded_by_name
       FROM documents d
       LEFT JOIN users u ON u.id = d.uploaded_by
      WHERE d.total_loss_id = $1
      ORDER BY d.created_at DESC`,
    [caseId],
  );
}

export async function getTotalLossExpenses(vehicleId: string): Promise<Expense[]> {
  return query<Expense>(
    `SELECT e.*, l.location_name,
       COALESCE((
         SELECT json_agg(json_build_object(
           'id', v.id, 'vin', v.vin, 'year', v.year, 'make', v.make,
           'model', v.model, 'customer_name', v.customer_name
         ) ORDER BY v.created_at)
         FROM expense_vehicles ev2 JOIN vehicles v ON v.id = ev2.vehicle_id
         WHERE ev2.expense_id = e.id
       ), '[]'::json) AS vehicles,
       (SELECT COUNT(*)::int FROM documents d WHERE d.expense_id = e.id) AS receipt_count
     FROM expenses e
     JOIN expense_vehicles ev ON ev.expense_id = e.id
     LEFT JOIN locations l ON l.id = e.location_id
     WHERE ev.vehicle_id = $1
     ORDER BY e.expense_date DESC, e.created_at DESC`,
    [vehicleId],
  );
}

async function findOrCreateVehicle(
  client: PoolClient,
  values: TotalLossValues,
  userId: string,
): Promise<string> {
  if (values.vehicle_id) {
    const current = await client.query<{ id: string }>(
      "SELECT id FROM vehicles WHERE id = $1 FOR UPDATE",
      [values.vehicle_id],
    );
    if (!current.rows[0]) throw new ApiError(404, "Linked vehicle not found.");
    const existingCase = await client.query<{ id: string }>(
      "SELECT id FROM total_loss_cases WHERE vehicle_id = $1 LIMIT 1",
      [values.vehicle_id],
    );
    if (existingCase.rows[0]) {
      throw new ApiError(409, "This vehicle already has a total-loss case.", {
        vehicle_id: "Open the existing total-loss case for this vehicle.",
      });
    }
    return values.vehicle_id;
  }

  const vin = values.vin as string;
  // Share the title tracker's lock so two entry points cannot create the same
  // VIN at the same time.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('vehicle'), hashtext(upper($1)))", [vin]);

  const existing = await client.query<{ id: string }>(
    `SELECT id FROM vehicles
      WHERE upper(regexp_replace(vin, '[[:space:]-]', '', 'g')) = upper($1)
      LIMIT 1
      FOR UPDATE`,
    [vin],
  );

  if (existing.rows[0]) {
    const vehicleId = existing.rows[0].id;
    const existingCase = await client.query<{ id: string }>(
      "SELECT id FROM total_loss_cases WHERE vehicle_id = $1 LIMIT 1",
      [vehicleId],
    );
    if (existingCase.rows[0]) {
      throw new ApiError(409, "This VIN already has a total-loss case.", {
        vin: "Open the existing total-loss case for this vehicle.",
      });
    }
    // The existing title record remains the source of truth for customer and
    // vehicle details, so it is linked rather than overwritten.
    return vehicleId;
  }

  const location = await client.query<{ active: boolean }>(
    "SELECT active FROM locations WHERE id = $1 LIMIT 1",
    [values.location_id],
  );
  if (!location.rows[0] || !location.rows[0].active) {
    throw new ApiError(400, "Select an active dealership location.", {
      location_id: "Select an active dealership location.",
    });
  }

  if (values.customer_id) {
    const customer = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 LIMIT 1",
      [values.customer_id],
    );
    if (!customer.rows[0]) throw new ApiError(400, "Selected customer not found.");
  }

  const state = values.customer_state as string;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO vehicles
       (vin, year, make, model, location_id, sale_status, customer_name,
        customer_phone, customer_email, state, date_added, status, deal_number,
        bmv_state, created_by)
     VALUES ($1,$2,$3,$4,$5,'sold',$6,$7,$8,$9,CURRENT_DATE,'ready_to_process',$10,$9,$11)
     RETURNING id`,
    [
      vin,
      values.year,
      values.make,
      values.model,
      values.location_id,
      values.customer_name,
      values.customer_phone,
      values.customer_email,
      state,
      values.deal_number,
      userId,
    ],
  );
  const vehicleId = inserted.rows[0].id;

  if (values.customer_id) {
    await linkVehicleToCustomer(client, vehicleId, values.customer_id);
  } else {
    await ensureCustomerForVehicle(
      client,
      {
        id: vehicleId,
        customer_name: values.customer_name,
        customer_phone: values.customer_phone,
        customer_email: values.customer_email,
        state: values.customer_state,
      },
      userId,
    );
  }

  await client.query(
    `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
     VALUES ($1, NULL, 'ready_to_process', $2)`,
    [vehicleId, userId],
  );

  return vehicleId;
}

export async function createTotalLossCase(values: TotalLossValues, userId: string): Promise<string> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    const vehicleId = await findOrCreateVehicle(client, values, userId);
    const dealId = await syncDealForVehicle(client, vehicleId, userId);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO total_loss_cases
         (vehicle_id, deal_id, insurance_company, claim_number, adjuster_name, adjuster_phone,
          adjuster_email, accident_date, total_loss_date, settlement_amount, lienholder,
          loan_payoff_amount, customer_notes, status, settlement_check_received,
          settlement_check_date, payoff_sent_date, payoff_confirmed, title_received_date,
          title_transferred, bmv_submitted_date, bmv_reference, title_requirements_complete,
          created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       RETURNING id`,
      [
        vehicleId,
        dealId,
        values.insurance_company,
        values.claim_number,
        values.adjuster_name,
        values.adjuster_phone,
        values.adjuster_email,
        values.accident_date,
        values.total_loss_date,
        values.settlement_amount,
        values.lienholder,
        values.loan_payoff_amount,
        values.customer_notes,
        values.status,
        values.settlement_check_received,
        values.settlement_check_date,
        values.payoff_sent_date,
        values.payoff_confirmed,
        values.title_received_date,
        values.title_transferred,
        values.bmv_submitted_date,
        values.bmv_reference,
        values.title_requirements_complete,
        userId,
      ],
    );
    return inserted.rows[0].id;
  });
}

export async function updateTotalLossCase(id: string, values: TotalLossValues): Promise<void> {
  const updated = await query<{ id: string }>(
    `UPDATE total_loss_cases SET
       insurance_company = $2, claim_number = $3, adjuster_name = $4,
       adjuster_phone = $5, adjuster_email = $6, accident_date = $7,
       total_loss_date = $8, settlement_amount = $9, lienholder = $10,
       loan_payoff_amount = $11, customer_notes = $12, settlement_check_received = $13,
       settlement_check_date = $14, payoff_sent_date = $15, payoff_confirmed = $16,
       title_received_date = $17, title_transferred = $18, bmv_submitted_date = $19,
       bmv_reference = $20, title_requirements_complete = $21
     WHERE id = $1
     RETURNING id`,
    [
      id,
      values.insurance_company,
      values.claim_number,
      values.adjuster_name,
      values.adjuster_phone,
      values.adjuster_email,
      values.accident_date,
      values.total_loss_date,
      values.settlement_amount,
      values.lienholder,
      values.loan_payoff_amount,
      values.customer_notes,
      values.settlement_check_received,
      values.settlement_check_date,
      values.payoff_sent_date,
      values.payoff_confirmed,
      values.title_received_date,
      values.title_transferred,
      values.bmv_submitted_date,
      values.bmv_reference,
      values.title_requirements_complete,
    ],
  );
  if (!updated[0]) throw new ApiError(404, "Total-loss case not found.");
}

export async function updateTotalLossStatus(id: string, status: string): Promise<void> {
  if (!TOTAL_LOSS_STATUS_VALUES.includes(status)) {
    throw new ApiError(400, "Select a valid total-loss status.", { status: "Select a valid status." });
  }
  const updated = await query<{ id: string }>(
    "UPDATE total_loss_cases SET status = $2 WHERE id = $1 RETURNING id",
    [id, status],
  );
  if (!updated[0]) throw new ApiError(404, "Total-loss case not found.");
}

export async function addTotalLossFollowUp(
  caseId: string,
  values: TotalLossFollowUpValues,
  userId: string,
): Promise<TotalLossFollowUp> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM total_loss_cases WHERE id = $1 FOR UPDATE",
      [caseId],
    );
    if (!existing.rows[0]) throw new ApiError(404, "Total-loss case not found.");

    const inserted = await client.query<TotalLossFollowUp>(
      `INSERT INTO total_loss_followups
         (case_id, contacted_on, contact_method, contacted_person, discussion,
          next_follow_up_date, outstanding_requirements, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        caseId,
        values.contacted_on,
        values.contact_method,
        values.contacted_person,
        values.discussion,
        values.next_follow_up_date,
        values.outstanding_requirements,
        userId,
      ],
    );

    // Keep the case list's next-follow-up date in sync with the newest contact
    // entry that supplied one.
    await client.query(
      `UPDATE total_loss_cases c
          SET next_follow_up_date = (
            SELECT f.next_follow_up_date
              FROM total_loss_followups f
             WHERE f.case_id = c.id AND f.next_follow_up_date IS NOT NULL
             ORDER BY f.contacted_on DESC, f.created_at DESC
             LIMIT 1
          )
        WHERE c.id = $1`,
      [caseId],
    );

    const user = await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]);
    return { ...inserted.rows[0], created_by_name: user.rows[0]?.name ?? null };
  });
}

export async function deleteTotalLossFollowUp(caseId: string, followUpId: string): Promise<boolean> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM total_loss_cases WHERE id = $1 FOR UPDATE",
      [caseId],
    );
    if (!existing.rows[0]) return false;

    const deleted = await client.query<{ id: string }>(
      "DELETE FROM total_loss_followups WHERE id = $2 AND case_id = $1 RETURNING id",
      [caseId, followUpId],
    );
    if (!deleted.rows[0]) return false;

    // Recalculate the case's next follow-up date from the remaining history.
    await client.query(
      `UPDATE total_loss_cases c
          SET next_follow_up_date = (
            SELECT f.next_follow_up_date
              FROM total_loss_followups f
             WHERE f.case_id = c.id AND f.next_follow_up_date IS NOT NULL
             ORDER BY f.contacted_on DESC, f.created_at DESC
             LIMIT 1
          )
        WHERE c.id = $1`,
      [caseId],
    );
    return true;
  });
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const result = text(value);
  return result.length > 0 ? result : null;
}

function flag(value: unknown): boolean {
  return value === true || value === "true" || value === "on" || value === 1;
}

function money(value: unknown, field: string, errors: Record<string, string>): string | null {
  const raw = text(value).replace(/[$,\s]/g, "");
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 99_999_999) {
    errors[field] = "Enter a valid amount.";
    return null;
  }
  return parsed.toFixed(2);
}

function validEmail(value: string | null, field: string, errors: Record<string, string>): void {
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    errors[field] = "Enter a valid email address.";
  }
}

type TotalLossValidationOptions = { requireVehicle?: boolean };

type TotalLossValidation =
  | { ok: true; values: TotalLossValues }
  | { ok: false; errors: Record<string, string> };

export function validateTotalLoss(
  body: Record<string, unknown>,
  options: TotalLossValidationOptions = {},
): TotalLossValidation {
  const errors: Record<string, string> = {};
  const requireVehicle = options.requireVehicle ?? true;

  const vehicleId = optionalText(body.vehicle_id);
  if (vehicleId && !isUuid(vehicleId)) errors.vehicle_id = "Select a valid vehicle.";

  const customerId = optionalText(body.customer_id);
  if (customerId && !isUuid(customerId)) errors.customer_id = "Select a valid customer.";

  let customerName: string | null = null;
  let customerPhone: string | null = null;
  let customerEmail: string | null = null;
  let customerState: string | null = null;
  let dealNumber: string | null = null;
  let year: number | null = null;
  let make: string | null = null;
  let model: string | null = null;
  let vin: string | null = null;
  let locationId: string | null = null;

  if (requireVehicle && !vehicleId) {
    customerName = optionalText(body.customer_name);
    if (!customerName) errors.customer_name = "Customer name is required.";
    else if (customerName.length > 200) errors.customer_name = "Customer name must be 200 characters or fewer.";

    customerPhone = optionalText(body.customer_phone);
    if (customerPhone && customerPhone.length > 40) errors.customer_phone = "Phone must be 40 characters or fewer.";

    customerEmail = optionalText(body.customer_email);
    if (customerEmail && customerEmail.length > 200) errors.customer_email = "Email must be 200 characters or fewer.";
    validEmail(customerEmail, "customer_email", errors);

    customerState = text(body.customer_state).toUpperCase();
    if (!customerState) errors.customer_state = "Customer state is required.";
    else if (!STATE_CODES.includes(customerState as (typeof STATE_CODES)[number])) {
      errors.customer_state = "Select a valid US state.";
    }

    dealNumber = optionalText(body.deal_number);
    if (dealNumber && dealNumber.length > 60) errors.deal_number = "Deal number must be 60 characters or fewer.";

    const rawYear = text(body.year);
    const parsedYear = Number(rawYear);
    if (!rawYear) errors.year = "Year is required.";
    else if (!Number.isInteger(parsedYear) || parsedYear < 1885 || parsedYear > 2100) {
      errors.year = "Year must be a whole number between 1885 and 2100.";
    } else {
      year = parsedYear;
    }

    make = optionalText(body.make);
    if (!make) errors.make = "Make is required.";
    else if (make.length > 80) errors.make = "Make must be 80 characters or fewer.";

    model = optionalText(body.model);
    if (!model) errors.model = "Model is required.";
    else if (model.length > 80) errors.model = "Model must be 80 characters or fewer.";

    const rawVin = text(body.vin);
    const allowNonstandard = flag(body.nonstandardVin);
    const vinProblem = validateVin(rawVin, allowNonstandard);
    if (vinProblem) errors.vin = vinProblem;
    else vin = normalizeVin(rawVin);

    locationId = optionalText(body.location_id);
    if (!locationId) errors.location_id = "Select a dealership location.";
    else if (!isUuid(locationId)) errors.location_id = "Select a valid dealership location.";
  }

  const insuranceCompany = text(body.insurance_company);
  if (!insuranceCompany) errors.insurance_company = "Insurance company is required.";
  else if (insuranceCompany.length > 200) errors.insurance_company = "Insurance company must be 200 characters or fewer.";

  const claimNumber = optionalText(body.claim_number);
  if (claimNumber && claimNumber.length > 80) errors.claim_number = "Claim number must be 80 characters or fewer.";

  const adjusterName = optionalText(body.adjuster_name);
  if (adjusterName && adjusterName.length > 200) errors.adjuster_name = "Adjuster name must be 200 characters or fewer.";

  const adjusterPhone = optionalText(body.adjuster_phone);
  if (adjusterPhone && adjusterPhone.length > 40) errors.adjuster_phone = "Adjuster phone must be 40 characters or fewer.";

  const adjusterEmail = optionalText(body.adjuster_email);
  if (adjusterEmail && adjusterEmail.length > 200) errors.adjuster_email = "Adjuster email must be 200 characters or fewer.";
  validEmail(adjusterEmail, "adjuster_email", errors);

  const accidentDate = optionalDate(body.accident_date, "accident_date", errors);
  const totalLossDate = optionalDate(body.total_loss_date, "total_loss_date", errors);
  const settlementCheckDate = optionalDate(body.settlement_check_date, "settlement_check_date", errors);
  const payoffSentDate = optionalDate(body.payoff_sent_date, "payoff_sent_date", errors);
  const titleReceivedDate = optionalDate(body.title_received_date, "title_received_date", errors);
  const bmvSubmittedDate = optionalDate(body.bmv_submitted_date, "bmv_submitted_date", errors);

  if (accidentDate && totalLossDate && totalLossDate < accidentDate) {
    errors.total_loss_date = "Total-loss date cannot be before the accident date.";
  }

  const settlementAmount = money(body.settlement_amount, "settlement_amount", errors);
  const loanPayoffAmount = money(body.loan_payoff_amount, "loan_payoff_amount", errors);

  const lienholder = optionalText(body.lienholder);
  if (lienholder && lienholder.length > 200) errors.lienholder = "Lienholder must be 200 characters or fewer.";

  const customerNotes = optionalText(body.customer_notes);
  if (customerNotes && customerNotes.length > 5000) errors.customer_notes = "Notes must be 5000 characters or fewer.";

  const status = text(body.status) || "newly_reported";
  if (!TOTAL_LOSS_STATUS_VALUES.includes(status)) errors.status = "Select a valid total-loss status.";

  const bmvReference = optionalText(body.bmv_reference);
  if (bmvReference && bmvReference.length > 120) errors.bmv_reference = "BMV reference must be 120 characters or fewer.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      vehicle_id: vehicleId,
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_email: customerEmail,
      customer_state: customerState,
      customer_id: customerId,
      deal_number: dealNumber,
      year,
      make,
      model,
      vin,
      location_id: locationId,
      insurance_company: insuranceCompany,
      claim_number: claimNumber,
      adjuster_name: adjusterName,
      adjuster_phone: adjusterPhone,
      adjuster_email: adjusterEmail,
      accident_date: accidentDate,
      total_loss_date: totalLossDate,
      settlement_amount: settlementAmount,
      lienholder,
      loan_payoff_amount: loanPayoffAmount,
      customer_notes: customerNotes,
      status,
      settlement_check_received: flag(body.settlement_check_received),
      settlement_check_date: settlementCheckDate,
      payoff_sent_date: payoffSentDate,
      payoff_confirmed: flag(body.payoff_confirmed),
      title_received_date: titleReceivedDate,
      title_transferred: flag(body.title_transferred),
      bmv_submitted_date: bmvSubmittedDate,
      bmv_reference: bmvReference,
      title_requirements_complete: flag(body.title_requirements_complete),
    },
  };
}

type FollowUpValidation =
  | { ok: true; values: TotalLossFollowUpValues }
  | { ok: false; errors: Record<string, string> };

export function validateTotalLossFollowUp(body: Record<string, unknown>): FollowUpValidation {
  const errors: Record<string, string> = {};

  const contactedOn = optionalDate(body.contacted_on, "contacted_on", errors);
  if (!contactedOn && !errors.contacted_on) errors.contacted_on = "Contact date is required.";

  const contactMethod = text(body.contact_method);
  if (!TOTAL_LOSS_CONTACT_METHOD_VALUES.includes(contactMethod as (typeof TOTAL_LOSS_CONTACT_METHOD_VALUES)[number])) {
    errors.contact_method = "Select a contact method.";
  }

  const contactedPerson = optionalText(body.contacted_person);
  if (contactedPerson && contactedPerson.length > 200) {
    errors.contacted_person = "Name must be 200 characters or fewer.";
  }

  const discussion = optionalText(body.discussion);
  if (discussion && discussion.length > 5000) errors.discussion = "Discussion must be 5000 characters or fewer.";

  const nextFollowUpDate = optionalDate(body.next_follow_up_date, "next_follow_up_date", errors);

  const outstandingRequirements = optionalText(body.outstanding_requirements);
  if (outstandingRequirements && outstandingRequirements.length > 5000) {
    errors.outstanding_requirements = "Requirements must be 5000 characters or fewer.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      contacted_on: contactedOn as string,
      contact_method: contactMethod,
      contacted_person: contactedPerson,
      discussion,
      next_follow_up_date: nextFollowUpDate,
      outstanding_requirements: outstandingRequirements,
    },
  };
}
