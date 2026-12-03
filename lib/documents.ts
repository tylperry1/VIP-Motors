import { query } from "./db";
import type { DocumentRecord } from "./vehicles";
import { isUuid } from "./validation";

export type DocumentLibraryRecord = DocumentRecord & {
  customer_number: string | null;
  customer_name: string | null;
  vehicle_label: string | null;
  vin: string | null;
  deal_number: string | null;
  total_loss_claim: string | null;
  expense_description: string | null;
  submission_vehicle_id: string | null;
  submission_vehicle_label: string | null;
  submission_vin: string | null;
};

export type DocumentFilters = {
  search?: string;
  category?: string;
  customerId?: string;
  vehicleId?: string;
  dealId?: string;
  page?: number;
  pageSize?: number;
};

export type DocumentLibraryResult = {
  documents: DocumentLibraryRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export async function listDocuments(filters: DocumentFilters = {}): Promise<DocumentLibraryResult> {
  const search = (filters.search ?? "").trim().slice(0, 120);
  const category = (filters.category ?? "").trim();
  const customerId = isUuid(filters.customerId ?? "") ? filters.customerId : "";
  const vehicleId = isUuid(filters.vehicleId ?? "") ? filters.vehicleId : "";
  const dealId = isUuid(filters.dealId ?? "") ? filters.dealId : "";
  const requestedPage = filters.page ?? 1;
  const requestedPageSize = filters.pageSize ?? 25;
  const page = Number.isFinite(requestedPage) ? Math.max(Math.floor(requestedPage), 1) : 1;
  const pageSize = Number.isFinite(requestedPageSize)
    ? Math.min(Math.max(Math.floor(requestedPageSize), 1), 100)
    : 25;

  const where = `
    WHERE ($1 = '' OR d.original_filename ILIKE $1 OR d.document_category ILIKE $1)
      AND ($2 = '' OR d.document_category = $2)
      AND (NULLIF($3, '') IS NULL OR d.customer_id = NULLIF($3, '')::uuid)
      AND (NULLIF($4, '') IS NULL OR d.vehicle_id = NULLIF($4, '')::uuid)
      AND (NULLIF($5, '') IS NULL OR d.deal_id = NULLIF($5, '')::uuid)
  `;
  const params = [search ? `%${search}%` : "", category, customerId, vehicleId, dealId];

  const [rows, countRows] = await Promise.all([
    query<DocumentLibraryRecord>(
      `SELECT d.*, u.name AS uploaded_by_name,
              c.customer_number,
              NULLIF(trim(concat(c.first_name, ' ', c.last_name)), '') AS customer_name,
              CASE WHEN v.id IS NULL THEN NULL ELSE concat(v.year, ' ', v.make, ' ', v.model) END AS vehicle_label,
              v.vin,
              dl.deal_number,
              tlc.claim_number AS total_loss_claim,
              e.description AS expense_description,
              ts.vehicle_id AS submission_vehicle_id,
              CASE WHEN sv.id IS NULL THEN NULL ELSE concat(sv.year, ' ', sv.make, ' ', sv.model) END AS submission_vehicle_label,
              sv.vin AS submission_vin
         FROM documents d
         LEFT JOIN users u ON u.id = d.uploaded_by
         LEFT JOIN customers c ON c.id = d.customer_id
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
         LEFT JOIN deals dl ON dl.id = d.deal_id
         LEFT JOIN total_loss_cases tlc ON tlc.id = d.total_loss_id
         LEFT JOIN expenses e ON e.id = d.expense_id
         LEFT JOIN title_submissions ts ON ts.id = d.title_submission_id
         LEFT JOIN vehicles sv ON sv.id = ts.vehicle_id
        ${where}
        ORDER BY d.created_at DESC
        LIMIT $6 OFFSET $7`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM documents d ${where}`, params),
  ]);

  const total = countRows[0]?.total ?? 0;
  return {
    documents: rows,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
