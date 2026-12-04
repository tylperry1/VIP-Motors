import { query } from "./db";
import { PAGE_SIZE_DEFAULT } from "./constants";
import { isUuid, validDateParam } from "./validation";

export type Vehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  location_id: string;
  location_name: string;
  customer_id: string | null;
  customer_number?: string | null;
  deal_id: string | null;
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
  source_sheet: string | null;
  source_row: number | null;
  import_batch_id: string | null;
  needs_review: boolean;
  review_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type DocumentRecord = {
  id: string;
  customer_id: string | null;
  vehicle_id: string | null;
  deal_id: string | null;
  expense_id: string | null;
  title_submission_id: string | null;
  total_loss_id: string | null;
  original_filename: string;
  storage_path: string;
  document_category: string;
  mime_type: string;
  file_size: number;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
};

export type StatusHistoryEntry = {
  id: string;
  previous_status: string | null;
  new_status: string;
  changed_by_name: string | null;
  changed_at: string;
};

export type VehicleSort =
  | "date_added"
  | "deal_number"
  | "customer_name"
  | "purchase_date"
  | "complete_by"
  | "status"
  | "vin"
  | "year"
  | "updated_at";

export type VehicleListFilters = {
  search?: string;
  status?: string;
  state?: string;
  locationId?: string;
  saleStatus?: string;
  bmvState?: string;
  purchaseFrom?: string;
  purchaseTo?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
  titleQueue?: boolean;
};

export type VehicleListResult = {
  vehicles: Vehicle[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

const SORT_COLUMNS: Record<VehicleSort, string> = {
  date_added: "v.date_added",
  deal_number: "v.deal_number",
  customer_name: "v.customer_name",
  purchase_date: "v.purchase_date",
  complete_by: "v.complete_by",
  status: "v.status",
  vin: "v.vin",
  year: "v.year",
  updated_at: "v.updated_at",
};

function normalizeFilters(filters: VehicleListFilters) {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const status = filters.status ?? "";
  const state = filters.state ?? "";
  const locationId = isUuid(filters.locationId ?? "") ? (filters.locationId as string) : "";
  const saleStatus = filters.saleStatus ?? "";
  const bmvState = (filters.bmvState ?? "").trim().toUpperCase();
  const purchaseFrom = validDateParam(filters.purchaseFrom);
  const purchaseTo = validDateParam(filters.purchaseTo);
  const pageSize = Math.min(Math.max(filters.pageSize ?? PAGE_SIZE_DEFAULT, 1), 100);
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const sort: VehicleSort = (
    filters.sort && Object.hasOwn(SORT_COLUMNS, filters.sort) ? filters.sort : "date_added"
  ) as VehicleSort;
  const dir = filters.dir === "asc" ? "ASC" : "DESC";
  return {
    search: search ? `%${search}%` : "",
    status,
    state,
    locationId,
    saleStatus,
    bmvState,
    purchaseFrom,
    purchaseTo,
    pageSize,
    page,
    sort,
    dir,
    titleQueue: filters.titleQueue === true,
  };
}

const WHERE = `
  WHERE ($1 = '' OR (
    v.vin ILIKE $1 OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $1 OR
    COALESCE(v.customer_name, '') ILIKE $1 OR v.make ILIKE $1 OR
    v.model ILIKE $1 OR COALESCE(v.title_number, '') ILIKE $1 OR v.year::text ILIKE $1 OR
    COALESCE(v.deal_number, '') ILIKE $1 OR COALESCE(v.customer_phone, '') ILIKE $1 OR
    COALESCE(v.notes, '') ILIKE $1 OR
    l.location_name ILIKE $1 OR CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $1
  ))
  AND ($2 = '' OR v.status = $2)
  AND ($3 = '' OR v.state = $3)
  AND (NULLIF($4, '') IS NULL OR v.location_id = NULLIF($4, '')::uuid)
  AND ($5 = '' OR v.sale_status = $5)
  AND ($6 = '' OR v.bmv_state = $6)
  AND (NULLIF($7, '') IS NULL OR v.purchase_date >= NULLIF($7, '')::date)
  AND (NULLIF($8, '') IS NULL OR v.purchase_date <= NULLIF($8, '')::date)
  AND ($9 = false OR v.status NOT IN ('completed', 'title_issued'))
`;

export async function listVehicles(filters: VehicleListFilters): Promise<VehicleListResult> {
  const { search, status, state, locationId, saleStatus, bmvState, purchaseFrom, purchaseTo, pageSize, page, sort, dir, titleQueue } =
    normalizeFilters(filters);
  const offset = (page - 1) * pageSize;
  const params = [search, status, state, locationId, saleStatus, bmvState, purchaseFrom, purchaseTo, titleQueue];

  const [rows, countRows] = await Promise.all([
    query<Vehicle>(
      `SELECT v.*, l.location_name, c.customer_number
         FROM vehicles v
         JOIN locations l ON l.id = v.location_id
         LEFT JOIN customers c ON c.id = v.customer_id
        ${WHERE}
        ORDER BY ${SORT_COLUMNS[sort]} ${dir} NULLS LAST, v.created_at DESC
        LIMIT $10 OFFSET $11`,
      [...params, pageSize, offset],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM vehicles v
         JOIN locations l ON l.id = v.location_id
        ${WHERE}`,
      params,
    ),
  ]);

  const total = countRows[0]?.total ?? 0;
  return {
    vehicles: rows,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Every record matching the filters, capped for a spreadsheet export. */
export async function listVehiclesForExport(filters: VehicleListFilters): Promise<Vehicle[]> {
  const { search, status, state, locationId, saleStatus, bmvState, purchaseFrom, purchaseTo, sort, dir, titleQueue } =
    normalizeFilters(filters);
  return query<Vehicle>(
          `SELECT v.*, l.location_name, c.customer_number
       FROM vehicles v
       JOIN locations l ON l.id = v.location_id
       LEFT JOIN customers c ON c.id = v.customer_id
      ${WHERE}
      ORDER BY ${SORT_COLUMNS[sort]} ${dir} NULLS LAST, v.created_at DESC
      LIMIT 50000`,
    [search, status, state, locationId, saleStatus, bmvState, purchaseFrom, purchaseTo, titleQueue],
  );
}

export async function getVehicle(id: string): Promise<Vehicle | null> {
  const rows = await query<Vehicle>(
    `SELECT v.*, l.location_name, c.customer_number
       FROM vehicles v
       JOIN locations l ON l.id = v.location_id
       LEFT JOIN customers c ON c.id = v.customer_id
      WHERE v.id = $1
      LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getVehicleDocuments(vehicleId: string): Promise<DocumentRecord[]> {
  return query<DocumentRecord>(
    `SELECT d.*, u.name AS uploaded_by_name
     FROM documents d
     LEFT JOIN users u ON u.id = d.uploaded_by
     WHERE d.vehicle_id = $1
     ORDER BY d.created_at DESC`,
    [vehicleId],
  );
}

export type VehicleOwnership = {
  customer_id: string;
  customer_number: string;
  customer_name: string;
  relationship: string;
  is_current: boolean;
  start_date: string | null;
  end_date: string | null;
};

/** Every current and previous owner of a vehicle, newest first. */
export async function getVehicleOwnershipHistory(vehicleId: string): Promise<VehicleOwnership[]> {
  return query<VehicleOwnership>(
    `SELECT cv.customer_id, c.customer_number,
            trim(c.first_name || ' ' || c.last_name) AS customer_name,
            cv.relationship, cv.is_current, cv.start_date, cv.end_date
       FROM customer_vehicles cv
       JOIN customers c ON c.id = cv.customer_id
      WHERE cv.vehicle_id = $1
      ORDER BY cv.is_current DESC,
               COALESCE(cv.end_date, cv.start_date, cv.created_at) DESC`,
    [vehicleId],
  );
}

export async function getStatusHistory(vehicleId: string): Promise<StatusHistoryEntry[]> {
  return query<StatusHistoryEntry>(
    `SELECT h.id, h.previous_status, h.new_status, h.changed_at, u.name AS changed_by_name
     FROM status_history h
     LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.vehicle_id = $1
     ORDER BY h.changed_at DESC
     LIMIT 50`,
    [vehicleId],
  );
}
