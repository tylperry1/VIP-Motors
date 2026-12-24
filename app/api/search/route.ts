import { apiHandler } from "@/lib/api";
import { accessHas, accessHasAny, loadAccessContext } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { accessLocationScope, locationScopeClause } from "@/lib/location-filter";
import { roleLabel } from "@/lib/roles";

export const dynamic = "force-dynamic";

type SearchResult = {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
};

type SearchGroup = {
  key: string;
  label: string;
  results: SearchResult[];
};

/**
 * Global search across vehicles, title transactions, customers, employees
 * and dealerships. Each group requires its module permission and every
 * dealership-scoped query applies the user's location access.
 */
export async function GET(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const access = await loadAccessContext(user);
    const url = new URL(request.url);
    const term = (url.searchParams.get("q") ?? url.searchParams.get("search") ?? "").trim().slice(0, 100);
    if (term.length < 2) {
      return Response.json({ query: term, groups: [] as SearchGroup[] });
    }
    const like = `%${term}%`;
    const scope = accessLocationScope(access);
    const groups: SearchGroup[] = [];

    // Vehicles
    if (accessHasAny(access, ["vehicles:view", "titles:view"])) {
      const params: unknown[] = [like];
      const scopeClause = locationScopeClause("v.dealership_location_id", scope, params.length + 1);
      params.push(...scopeClause.params);
      const rows = await query<{
        id: string;
        vin: string;
        label: string;
        customer_name: string | null;
        location_name: string | null;
        deal_number: string | null;
      }>(
        `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label,
                NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
                COALESCE(l.name, v.dealership_location) AS location_name,
                COALESCE(dl.deal_number, v.deal_number) AS deal_number
           FROM vehicles v
           LEFT JOIN customers c ON c.id = v.customer_id
           LEFT JOIN deals dl ON dl.id = v.deal_id
           LEFT JOIN locations l ON l.id = v.dealership_location_id
          WHERE v.deleted_at IS NULL
            AND (v.vin ILIKE $1
              OR concat_ws(' ', v.year, v.make, v.model) ILIKE $1
              OR COALESCE(dl.deal_number, v.deal_number, '') ILIKE $1
              OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1)
            AND ${scopeClause.sql}
          ORDER BY v.updated_at DESC
          LIMIT 6`,
        params,
      ).catch(() => []);
      groups.push({
        key: "vehicles",
        label: "Vehicles",
        results: rows.map((row) => ({
          id: row.id,
          title: row.label || `VIN ${row.vin}`,
          subtitle: [`VIN ${row.vin}`, row.customer_name, row.deal_number ? `Deal ${row.deal_number}` : null, row.location_name]
            .filter(Boolean)
            .join(" · "),
          href: `/vehicles/${row.id}`,
        })),
      });
    }

    // Title transactions (transaction numbers, receipt numbers, VIN)
    if (accessHas(access, "titles:view")) {
      const params: unknown[] = [like];
      const scopeClause = locationScopeClause(
        "COALESCE(t.dealership_location_id, v.dealership_location_id)",
        scope,
        params.length + 1,
      );
      params.push(...scopeClause.params);
      const rows = await query<{
        id: string;
        vehicle_id: string;
        vin: string;
        label: string;
        transaction_type: string;
        transaction_date: string;
      }>(
        `SELECT t.id, t.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label,
                t.transaction_type, t.transaction_date::text AS transaction_date
           FROM title_transactions t
           JOIN vehicles v ON v.id = t.vehicle_id
          WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL
            AND (t.id::text ILIKE $1
              OR COALESCE(t.receipt_number, '') ILIKE $1
              OR COALESCE(t.submission_reference, '') ILIKE $1
              OR COALESCE(t.tracking_number, '') ILIKE $1
              OR v.vin ILIKE $1)
            AND ${scopeClause.sql}
          ORDER BY t.transaction_date DESC, t.created_at DESC
          LIMIT 6`,
        params,
      ).catch(() => []);
      groups.push({
        key: "title_transactions",
        label: "Title Transactions",
        results: rows.map((row) => ({
          id: row.id,
          title: `${row.label || "Vehicle"} · ${row.id.slice(0, 8)}`,
          subtitle: [`VIN ${row.vin}`, row.transaction_type, row.transaction_date].filter(Boolean).join(" · "),
          href: `/vehicles/${row.vehicle_id}?titleOps=1&tab=activity#tx-${row.id}`,
        })),
      });
    }

    // Customers
    if (accessHas(access, "customers:view")) {
      const params: unknown[] = [like];
      const scopeClause = locationScopeClause("c.dealership_location_id", scope, params.length + 1);
      params.push(...scopeClause.params);
      const rows = await query<{
        id: string;
        name: string;
        customer_number: string;
        phone: string | null;
        email: string | null;
        location_name: string | null;
      }>(
        `SELECT c.id, trim(concat_ws(' ', c.first_name, c.last_name)) AS name, c.customer_number,
                c.phone, c.email, COALESCE(l.name, c.dealership_location) AS location_name
           FROM customers c
           LEFT JOIN locations l ON l.id = c.dealership_location_id
          WHERE c.archived_at IS NULL
            AND ((COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')) ILIKE $1
              OR COALESCE(c.phone, '') ILIKE $1
              OR COALESCE(c.email, '') ILIKE $1
              OR COALESCE(c.customer_number, '') ILIKE $1
              OR EXISTS (SELECT 1 FROM deals d WHERE d.customer_id = c.id AND d.deal_number ILIKE $1)
              OR EXISTS (
                SELECT 1 FROM vehicles dv
                 WHERE dv.deleted_at IS NULL
                   AND dv.customer_id = c.id
                   AND COALESCE(dv.deal_number, '') ILIKE $1
              ))
            AND ${scopeClause.sql}
          ORDER BY c.updated_at DESC
          LIMIT 6`,
        params,
      ).catch(() => []);
      groups.push({
        key: "customers",
        label: "Customers",
        results: rows.map((row) => ({
          id: row.id,
          title: row.name || row.customer_number,
          subtitle: [row.customer_number, row.phone, row.email, row.location_name].filter(Boolean).join(" · "),
          href: `/customers/${row.id}`,
        })),
      });
    }

    // Employees: only users who can manage/review people or approve time.
    if (accessHasAny(access, ["users:view", "users:manage", "timesheets:approve", "administration:view", "administration:manage"])) {
      const params: unknown[] = [like];
      let scopeClause = "";
      if (!access.allLocations) {
        if (access.locationIds.length > 0) {
          params.push(access.locationIds);
          scopeClause = `AND (u.all_locations = true OR u.id = $${params.length + 1} OR EXISTS (
            SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = ANY($${params.length}::uuid[])
          ))`;
          params.push(user.id);
        } else {
          scopeClause = `AND (u.all_locations = true OR u.id = $${params.length + 1})`;
          params.push(user.id);
        }
      }
      const rows = await query<{
        id: string;
        name: string;
        email: string;
        role: string;
        job_title: string | null;
      }>(
        `SELECT u.id, u.name, u.email, u.role, u.job_title
           FROM users u
          WHERE u.is_active = true
            AND (u.name ILIKE $1 OR u.email ILIKE $1 OR COALESCE(u.job_title, '') ILIKE $1)
            ${scopeClause}
          ORDER BY lower(u.name)
          LIMIT 6`,
        params,
      ).catch(() => []);
      const canOpenUserManagement = accessHasAny(access, ["users:view", "users:manage"]);
      groups.push({
        key: "employees",
        label: "Employees",
        results: rows.map((row) => ({
          id: row.id,
          title: row.name,
          subtitle: [roleLabel(row.role), row.job_title, row.email].filter(Boolean).join(" · "),
          href: canOpenUserManagement
            ? `/settings/admin/users?search=${encodeURIComponent(row.email)}`
            : row.id === user.id
              ? "/settings/account"
              : `/timesheet?userId=${row.id}`,
        })),
      });
    }

    // Dealerships
    if (accessHas(access, "dealers:view")) {
      const rows = await query<{
        id: string;
        name: string;
        contact_name: string | null;
        city: string | null;
        state: string | null;
        phone: string | null;
      }>(
        `SELECT d.id, d.name, d.contact_name, d.city, d.state, d.phone
           FROM dealers d
          WHERE d.deleted_at IS NULL
            AND (d.name ILIKE $1
              OR COALESCE(d.contact_name, '') ILIKE $1
              OR COALESCE(d.phone, '') ILIKE $1
              OR COALESCE(d.email, '') ILIKE $1
              OR COALESCE(d.city, '') ILIKE $1
              OR COALESCE(d.state, '') ILIKE $1)
          ORDER BY lower(d.name)
          LIMIT 6`,
        [like],
      ).catch(() => []);
      groups.push({
        key: "dealerships",
        label: "Dealerships",
        results: rows.map((row) => ({
          id: row.id,
          title: row.name,
          subtitle: [row.contact_name, [row.city, row.state].filter(Boolean).join(", "), row.phone].filter(Boolean).join(" · "),
          href: `/dealers/${row.id}`,
        })),
      });
    }

    return Response.json({ query: term, groups });
  });
}
