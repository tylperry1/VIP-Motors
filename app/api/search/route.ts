import { apiHandler } from "@/lib/api";
import { accessHas, accessHasAny, loadAccessContext } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { accessLocationScope, locationScopeClause } from "@/lib/location-filter";
import { ATTACHMENT_CATEGORIES } from "@/lib/constants";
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

    // Directory: standalone contacts, BMV offices and locations. Contacts that
    // already appear as a customer or dealer profile are not repeated here.
    if (accessHasAny(access, ["customers:view", "bmv:view", "administration:view", "administration:manage"])) {
      const directoryResults: SearchResult[] = [];
      if (accessHas(access, "customers:view")) {
        const params: unknown[] = [like];
        const scopeClause = locationScopeClause("ct.dealership_location_id", scope, params.length + 1);
        params.push(...scopeClause.params);
        const contactRows = await query<{
          id: string;
          name: string;
          contact_number: string;
          phone: string | null;
          email: string | null;
          job_title: string | null;
        }>(
          `SELECT ct.id,
                  COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number) AS name,
                  ct.contact_number, ct.phone, ct.email, ct.job_title
             FROM contacts ct
            WHERE ct.merged_into_contact_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM customers c2 WHERE c2.contact_id = ct.id)
              AND NOT EXISTS (SELECT 1 FROM dealers d2 WHERE d2.contact_id = ct.id AND d2.deleted_at IS NULL)
              AND (COALESCE(ct.business_name, '') ILIKE $1
                OR (COALESCE(ct.first_name, '') || ' ' || COALESCE(ct.last_name, '')) ILIKE $1
                OR COALESCE(ct.contact_number, '') ILIKE $1
                OR COALESCE(ct.phone, '') ILIKE $1
                OR COALESCE(ct.email, '') ILIKE $1
                OR COALESCE(ct.job_title, '') ILIKE $1
                OR EXISTS (
                  SELECT 1 FROM contact_affiliations ca
                  LEFT JOIN dealers d ON d.id = ca.organization_id AND ca.organization_type = 'dealer'
                  LEFT JOIN bmv_locations b ON b.id = ca.organization_id AND ca.organization_type = 'bmv_office'
                  WHERE ca.contact_id = ct.id
                    AND (COALESCE(d.name, '') ILIKE $1 OR COALESCE(b.name, '') ILIKE $1 OR COALESCE(ca.organization_name, '') ILIKE $1)
                ))
              AND ${scopeClause.sql}
            ORDER BY lower(COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number))
            LIMIT 6`,
          params,
        ).catch(() => []);
        for (const row of contactRows) {
          directoryResults.push({
            id: row.id,
            title: row.name,
            subtitle: ["Contact", row.contact_number, row.job_title, row.phone, row.email].filter(Boolean).join(" · "),
            href: `/directory/contacts/${row.id}`,
          });
        }
      }
      if (accessHas(access, "bmv:view")) {
        const officeRows = await query<{
          id: string;
          name: string;
          state: string | null;
          city: string | null;
          phone: string | null;
        }>(
          `SELECT id, name, state, city, phone FROM bmv_locations
            WHERE name ILIKE $1 OR COALESCE(state, '') ILIKE $1 OR COALESCE(city, '') ILIKE $1
               OR COALESCE(street_address, '') ILIKE $1 OR COALESCE(phone, '') ILIKE $1
               OR COALESCE(email, '') ILIKE $1 OR COALESCE(branch_identifier, '') ILIKE $1
            ORDER BY lower(name) LIMIT 6`,
          [like],
        ).catch(() => []);
        for (const row of officeRows) {
          directoryResults.push({
            id: row.id,
            title: row.name,
            subtitle: ["BMV Office", [row.city, row.state].filter(Boolean).join(", "), row.phone].filter(Boolean).join(" · "),
            href: `/directory/bmv-offices/${row.id}`,
          });
        }
      }
      if (accessHas(access, "administration:view") || accessHas(access, "administration:manage")) {
        const locationRows = await query<{ id: string; name: string; is_dealership: boolean }>(
          `SELECT id, name, is_dealership FROM locations WHERE name ILIKE $1 ORDER BY lower(name) LIMIT 6`,
          [like],
        ).catch(() => []);
        for (const row of locationRows) {
          directoryResults.push({
            id: row.id,
            title: row.name,
            subtitle: row.is_dealership ? "Location · Dealership location" : "Location",
            href: `/directory/locations/${row.id}`,
          });
        }
      }
      if (directoryResults.length > 0) {
        groups.push({ key: "directory", label: "Directory", results: directoryResults });
      }
    }

    // Documents: search vehicle and title-transaction files. Never return private file URLs.
    if (accessHas(access, "documents:view")) {
      const params: unknown[] = [like];
      const scopeClause = locationScopeClause("v.dealership_location_id", scope, params.length + 1);
      params.push(...scopeClause.params);
      const rows = await query<{
        id: string;
        original_filename: string;
        category: string;
        document_type: string | null;
        entity_type: string;
        entity_id: string;
        tx_id: string | null;
        resolved_vehicle_id: string;
        vin: string | null;
        transaction_type: string | null;
        location_name: string | null;
      }>(
        `SELECT a.id, a.original_filename, a.category, a.document_type, a.entity_type, a.entity_id,
                tx.id AS tx_id, v.id AS resolved_vehicle_id, v.vin, tx.transaction_type,
                COALESCE(l.name, v.dealership_location) AS location_name
           FROM attachments a
           LEFT JOIN title_transactions tx ON a.entity_type = 'title_transaction' AND tx.id = a.entity_id
           JOIN vehicles v ON v.id = COALESCE(a.vehicle_id, tx.vehicle_id, CASE WHEN a.entity_type = 'vehicle' THEN a.entity_id END)
           LEFT JOIN locations l ON l.id = v.dealership_location_id
          WHERE a.deleted_at IS NULL AND a.superseded_at IS NULL AND v.deleted_at IS NULL
            AND (a.original_filename ILIKE $1
              OR REPLACE(COALESCE(a.category, ''), '_', ' ') ILIKE $1
              OR REPLACE(COALESCE(a.document_type, ''), '_', ' ') ILIKE $1
              OR COALESCE(tx.transaction_type, '') ILIKE $1
              OR COALESCE(v.vin, '') ILIKE $1)
            AND ${scopeClause.sql}
          ORDER BY a.created_at DESC
          LIMIT 6`,
        params,
      ).catch(() => []);
      if (rows.length > 0) {
        groups.push({
          key: "documents",
          label: "Documents",
          results: rows.map((row) => {
            const category = ATTACHMENT_CATEGORIES.label(row.category) || row.category.replace(/_/g, " ");
            const isTransactionDoc = row.entity_type === "title_transaction" && row.tx_id;
            return {
              id: row.id,
              title: row.original_filename,
              subtitle: ["Document", category, row.vin ? `VIN ${row.vin}` : null, row.transaction_type, row.location_name]
                .filter(Boolean)
                .join(" · "),
              href: isTransactionDoc
                ? `/vehicles/${row.resolved_vehicle_id}?tab=title-transactions&tx=${row.tx_id}#transaction-tab-documents`
                : `/vehicles/${row.resolved_vehicle_id}?tab=documents#document-${row.id}`,
            };
          }),
        });
      }
    }

    return Response.json({ query: term, groups });
  });
}
