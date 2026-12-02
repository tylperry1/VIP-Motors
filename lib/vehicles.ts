import { query } from "./db";
import { PAGE_SIZE_DEFAULT } from "./constants";

export type Vehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  state: string;
  date_added: string;
  purchase_date: string | null;
  sale_date: string | null;
  title_number: string | null;
  title_source: string | null;
  status: string;
  date_title_received: string | null;
  date_submitted: string | null;
  date_issued: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type DocumentRecord = {
  id: string;
  vehicle_id: string;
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

export type VehicleListFilters = {
  search?: string;
  status?: string;
  state?: string;
  page?: number;
  pageSize?: number;
};

export type VehicleListResult = {
  vehicles: Vehicle[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function normalizeFilters(filters: VehicleListFilters) {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const status = filters.status ?? "";
  const state = filters.state ?? "";
  const pageSize = Math.min(Math.max(filters.pageSize ?? PAGE_SIZE_DEFAULT, 1), 100);
  const page = Math.max(filters.page ?? 1, 1);
  return { search: search ? `%${search}%` : "", status, state, pageSize, page };
}

export async function listVehicles(filters: VehicleListFilters): Promise<VehicleListResult> {
  const { search, status, state, pageSize, page } = normalizeFilters(filters);
  const offset = (page - 1) * pageSize;

  const where = `
    WHERE ($1 = '' OR (
      v.vin ILIKE $1 OR v.customer_name ILIKE $1 OR v.make ILIKE $1 OR
      v.model ILIKE $1 OR v.title_number ILIKE $1 OR v.year::text ILIKE $1 OR
      CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $1
    ))
    AND ($2 = '' OR v.status = $2)
    AND ($3 = '' OR v.state = $3)
  `;

  const [rows, countRows] = await Promise.all([
    query<Vehicle>(
      `SELECT v.* FROM vehicles v ${where}
       ORDER BY v.date_added DESC, v.created_at DESC
       LIMIT $4 OFFSET $5`,
      [search, status, state, pageSize, offset],
    ),
    query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM vehicles v ${where}`, [search, status, state]),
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

export async function getVehicle(id: string): Promise<Vehicle | null> {
  const rows = await query<Vehicle>("SELECT * FROM vehicles WHERE id = $1 LIMIT 1", [id]);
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
