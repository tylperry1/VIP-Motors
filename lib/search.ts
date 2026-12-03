import { query } from "./db";
import type { Customer } from "./customers";
import type { CustomerDeal } from "./customers";
import { searchDeals } from "./deals";
import type { TotalLossCase } from "./total-loss";
import { normalizeVin } from "./validation";

export type GlobalSearchVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
  customer_number: string | null;
  deal_number: string | null;
  status: string;
  location_name: string;
};

export type GlobalSearchResults = {
  query: string;
  customers: Customer[];
  vehicles: GlobalSearchVehicle[];
  deals: CustomerDeal[];
  totalLossCases: TotalLossCase[];
};

export async function globalSearch(rawQuery: string): Promise<GlobalSearchResults> {
  const search = rawQuery.trim().slice(0, 120);
  if (search.length < 2) {
    return { query: search, customers: [], vehicles: [], deals: [], totalLossCases: [] };
  }

  const pattern = `%${search}%`;
  const vinPattern = `%${normalizeVin(search)}%`;
  const digits = search.replace(/\D/g, "");
  const phonePattern = digits.length >= 3 ? `%${digits}%` : pattern;

  const [customers, vehicles, deals, totalLossCases] = await Promise.all([
    query<Customer>(
      `SELECT * FROM customers
        WHERE lower(first_name || ' ' || last_name) ILIKE $1
           OR lower(coalesce(email, '')) ILIKE $1
           OR regexp_replace(coalesce(phone, ''), '\\D', '', 'g') ILIKE $2
           OR customer_number ILIKE $1
        ORDER BY updated_at DESC
        LIMIT 8`,
      [pattern, phonePattern],
    ),
    query<GlobalSearchVehicle>(
      `SELECT v.id, v.vin, v.year, v.make, v.model, v.customer_name,
              c.customer_number, v.deal_number, v.status, l.location_name
         FROM vehicles v
         JOIN locations l ON l.id = v.location_id
         LEFT JOIN customers c ON c.id = v.customer_id
        WHERE v.vin ILIKE $1
           OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $2
           OR COALESCE(v.customer_name, '') ILIKE $1
           OR COALESCE(v.customer_phone, '') ILIKE $1
           OR regexp_replace(coalesce(v.customer_phone, ''), '\\D', '', 'g') ILIKE $3
           OR COALESCE(v.deal_number, '') ILIKE $1
           OR CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $1
        ORDER BY v.updated_at DESC
        LIMIT 8`,
      [pattern, vinPattern, phonePattern],
    ),
    searchDeals(search, 6),
    query<TotalLossCase>(
      `SELECT c.*, v.vin, v.year, v.make, v.model, v.customer_name, v.customer_phone,
              v.customer_email, v.state AS customer_state, v.deal_number, v.location_id,
              v.status AS vehicle_status, v.title_number, v.purchase_date, v.bmv_state,
              l.location_name
         FROM total_loss_cases c
         JOIN vehicles v ON v.id = c.vehicle_id
         JOIN locations l ON l.id = v.location_id
        WHERE c.claim_number ILIKE $1
           OR c.insurance_company ILIKE $1
           OR COALESCE(v.customer_name, '') ILIKE $1
           OR regexp_replace(coalesce(v.customer_phone, ''), '\\D', '', 'g') ILIKE $3
           OR v.vin ILIKE $1
           OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $2
        ORDER BY c.updated_at DESC
        LIMIT 6`,
      [pattern, vinPattern, phonePattern],
    ),
  ]);

  return { query: search, customers, vehicles, deals, totalLossCases };
}
