import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";

/*
 * One chronological activity feed for the dashboard.
 * Events are read from the existing history tables. No records are changed.
 * Financial events are visible only to the employee who owns them, unless the
 * viewer holds an explicit view-all financial permission.
 */

export type DashboardActivityCategory = "title" | "movement" | "bmv" | "assignments" | "earnings" | "payments";

export type DashboardActivityEvent = {
  id: string;
  category: DashboardActivityCategory;
  eventLabel: string;
  subject: string;
  detail: string;
  actor: string;
  occurredAt: string;
  status: string;
  href: string;
};

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function userLocationScope(
  userColumn: string,
  scope: LocationScope,
  paramIndex: number,
): { sql: string; params: unknown[]; nextIndex: number } {
  if (scope.mode === "all") return { sql: "TRUE", params: [], nextIndex: paramIndex };
  if (scope.mode === "none") return { sql: "FALSE", params: [], nextIndex: paramIndex };
  const parts: string[] = [];
  const params: unknown[] = [];
  let index = paramIndex;
  if (scope.ids.length > 0) {
    parts.push(`EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = ${userColumn} AND ul.location_id = ANY($${index}::uuid[]))`);
    params.push(scope.ids);
    index += 1;
  }
  if (scope.includeUnassigned) {
    parts.push(`NOT EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = ${userColumn})`);
  }
  if (parts.length === 0) return { sql: "FALSE", params: [], nextIndex: index };
  return { sql: `(${parts.join(" OR ")})`, params, nextIndex: index };
}

export async function getDashboardActivity(params: {
  scope?: LocationScope;
  viewerId: string;
  canViewOperational: boolean;
  canViewTeamFinancials: boolean;
  canViewTitleCompensation?: boolean;
  canViewAllTitleCompensation?: boolean;
  limit?: number;
}): Promise<DashboardActivityEvent[]> {
  const scope = params.scope ?? { mode: "all" };
  const perBranch = Math.min(Math.max(params.limit ?? 40, 10), 80);
  const events: DashboardActivityEvent[] = [];

  if (params.canViewOperational) {
    const vehicleScope = locationScopeClause("v.dealership_location_id", scope, 1);
    const transactionScope = locationScopeClause("COALESCE(t.dealership_location_id, v.dealership_location_id)", scope, 1);
    const movementScope = locationScopeClause("COALESCE(m.dealership_location_id, v.dealership_location_id)", scope, 1);
    const bmvScope = locationScopeClause("COALESCE(s.dealership_location_id, v.dealership_location_id)", scope, 1);

    const [vehicles, transactions, stages, assignments, movements, documents, submissions] = await Promise.all([
      query<Record<string, unknown>>(
        `SELECT v.id, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin, v.created_at
           FROM vehicles v
          WHERE v.deleted_at IS NULL AND ${vehicleScope.sql}
          ORDER BY v.created_at DESC LIMIT $${vehicleScope.nextIndex}`,
        [...vehicleScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT t.id, t.vehicle_id, t.transaction_type, t.created_at,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin,
                COALESCE(t.party_name, '') AS party_name
           FROM title_transactions t JOIN vehicles v ON v.id = t.vehicle_id
          WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND ${transactionScope.sql}
          ORDER BY t.created_at DESC LIMIT $${transactionScope.nextIndex}`,
        [...transactionScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT h.id, h.vehicle_id, h.from_status, h.to_status, h.changed_by_name, h.changed_at,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM title_processing_history h JOIN vehicles v ON v.id = h.vehicle_id
          WHERE v.deleted_at IS NULL AND ${vehicleScope.sql}
            AND COALESCE(h.note, '') NOT ILIKE 'Assigned%' AND COALESCE(h.note, '') NOT ILIKE 'Reassigned%'
          ORDER BY h.changed_at DESC LIMIT $${vehicleScope.nextIndex}`,
        [...vehicleScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT h.id, h.vehicle_id, h.changed_by_name, h.changed_at, h.note,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM title_processing_history h JOIN vehicles v ON v.id = h.vehicle_id
          WHERE v.deleted_at IS NULL AND ${vehicleScope.sql}
            AND (h.note ILIKE 'Assigned%' OR h.note ILIKE 'Reassigned%')
          ORDER BY h.changed_at DESC LIMIT $${vehicleScope.nextIndex}`,
        [...vehicleScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT m.id, m.vehicle_id, m.previous_location, m.new_location, m.moved_at,
                COALESCE(m.created_by_name, m.released_by_name, m.received_by_name, 'System') AS actor_name,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM title_movements m JOIN vehicles v ON v.id = m.vehicle_id
          WHERE v.deleted_at IS NULL AND ${movementScope.sql}
          ORDER BY m.moved_at DESC LIMIT $${movementScope.nextIndex}`,
        [...movementScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT a.id, a.entity_id AS vehicle_id, a.original_filename, a.created_at,
                COALESCE(u.name, 'System') AS actor_name,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM attachments a
           JOIN vehicles v ON v.id = a.entity_id
           LEFT JOIN users u ON u.id = a.uploaded_by
          WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND v.deleted_at IS NULL AND ${vehicleScope.sql}
          ORDER BY a.created_at DESC LIMIT $${vehicleScope.nextIndex}`,
        [...vehicleScope.params, perBranch],
      ),
      query<Record<string, unknown>>(
        `SELECT s.id, s.vehicle_id, s.bmv_status, s.status, s.submission_date, s.created_at,
                COALESCE(u.name, s.submitted_by_name, 'System') AS actor_name,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM title_bmv_submissions s
           JOIN vehicles v ON v.id = s.vehicle_id
           LEFT JOIN users u ON u.id = s.submitted_by
          WHERE v.deleted_at IS NULL AND ${bmvScope.sql}
          ORDER BY s.created_at DESC LIMIT $${bmvScope.nextIndex}`,
        [...bmvScope.params, perBranch],
      ),
    ]);

    for (const row of vehicles) {
      events.push({
        id: `vehicle-${String(row.id)}`,
        category: "title",
        eventLabel: "Vehicle added",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: `VIN ${String(row.vin ?? "")}`,
        actor: "System",
        occurredAt: iso(row.created_at),
        status: "Added",
        href: `/vehicles/${String(row.id)}`,
      });
    }
    for (const row of transactions) {
      events.push({
        id: `transaction-${String(row.id)}`,
        category: "title",
        eventLabel: "Title transaction recorded",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: `${String(row.transaction_type || "Title transaction")}${row.party_name ? ` · ${String(row.party_name)}` : ""}`,
        actor: "System",
        occurredAt: iso(row.created_at),
        status: "Recorded",
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-management`,
      });
    }
    for (const row of stages) {
      const to = String(row.to_status || "");
      const eventLabel =
        to === "title_received" || to === "awaiting_original_title"
          ? "Title received"
          : to === "returned_to_dealership"
            ? "Title returned"
            : to === "completed" || to === "filed_stored"
              ? "Title filed"
              : "Title stage updated";
      events.push({
        id: `stage-${String(row.id)}`,
        category: "title",
        eventLabel,
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: row.from_status ? `${String(row.from_status)} → ${to}` : to,
        actor: row.changed_by_name ? String(row.changed_by_name) : "System",
        occurredAt: iso(row.changed_at),
        status: to,
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-operations`,
      });
    }
    for (const row of assignments) {
      events.push({
        id: `assignment-${String(row.id)}`,
        category: "assignments",
        eventLabel: "Employee assignment",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: String(row.note || "Title assignment updated"),
        actor: row.changed_by_name ? String(row.changed_by_name) : "System",
        occurredAt: iso(row.changed_at),
        status: "Assigned",
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-operations`,
      });
    }
    for (const row of movements) {
      events.push({
        id: `movement-${String(row.id)}`,
        category: "movement",
        eventLabel: "Physical movement recorded",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: `${String(row.previous_location || "Unknown")} → ${String(row.new_location || "Unknown")}`,
        actor: String(row.actor_name || "System"),
        occurredAt: iso(row.moved_at),
        status: String(row.new_location || ""),
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-operations`,
      });
    }
    for (const row of documents) {
      events.push({
        id: `document-${String(row.id)}`,
        category: "title",
        eventLabel: "Document uploaded",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: String(row.original_filename || "Document"),
        actor: String(row.actor_name || "System"),
        occurredAt: iso(row.created_at),
        status: "Uploaded",
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-operations`,
      });
    }
    for (const row of submissions) {
      const status = String(row.bmv_status || row.status || "submitted");
      events.push({
        id: `bmv-${String(row.id)}`,
        category: "bmv",
        eventLabel: row.bmv_status && row.bmv_status !== "submitted" ? "BMV response received" : "BMV submission recorded",
        subject: String(row.vehicle_label || row.vin || "Vehicle"),
        detail: `Submission date ${String(row.submission_date ?? "—")}`,
        actor: String(row.actor_name || "System"),
        occurredAt: iso(row.created_at),
        status,
        href: `/vehicles/${String(row.vehicle_id)}?tab=title-transactions#title-operations`,
      });
    }
  }

  const ownEarnings = !params.canViewTeamFinancials;
  const ownTitleEarnings = ownEarnings || !params.canViewAllTitleCompensation;
  const showTitleEarnings = params.canViewTitleCompensation ?? ownEarnings;
  const earningScope = locationScopeClause("COALESCE(e.dealership_location_id, v.dealership_location_id)", scope, 1);
  const earningWhere = ownTitleEarnings ? `AND e.user_id = $${earningScope.nextIndex + 1}` : "";
  const earningValues = ownTitleEarnings
    ? [...earningScope.params, perBranch, params.viewerId]
    : [...earningScope.params, perBranch];
  const earnings = showTitleEarnings
    ? await query<Record<string, unknown>>(
        `SELECT e.id, e.vehicle_id, e.amount, e.adjustment_total, e.submission_date, e.created_at, e.status,
                COALESCE(e.title_transaction_type, s.title_transaction_type) AS transaction_type,
                coalesce(u.name, 'Employee') AS actor_name,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin
           FROM employee_title_earnings e
           JOIN vehicles v ON v.id = e.vehicle_id
           LEFT JOIN title_bmv_submissions s ON s.id = e.submission_id
           LEFT JOIN users u ON u.id = e.user_id
          WHERE v.deleted_at IS NULL AND ${earningScope.sql} ${earningWhere}
          ORDER BY e.created_at DESC LIMIT $${earningScope.nextIndex}`,
        earningValues,
      )
    : [];
  for (const row of earnings) {
    const amount = Number(row.amount ?? 0) + Number(row.adjustment_total ?? 0);
    events.push({
      id: `earning-${String(row.id)}`,
      category: "earnings",
      eventLabel: "Earning generated",
      subject: ownTitleEarnings ? String(row.vehicle_label || row.vin || "Vehicle") : `${String(row.actor_name)} · ${String(row.vehicle_label || row.vin || "Vehicle")}`,
      detail: `$${amount.toFixed(2)} · ${String(row.transaction_type || "Title submission")}`,
      actor: String(row.actor_name || "System"),
      occurredAt: iso(row.created_at),
      status: String(row.status ?? "active"),
      href: `/vehicles/${String(row.vehicle_id)}#title-operations`,
    });
  }

  const paymentUserScope = userLocationScope("p.user_id", scope, 1);
  const paymentWhere = ownEarnings ? `AND p.user_id = $${paymentUserScope.nextIndex + 1}` : "";
  const paymentValues = ownEarnings
    ? [...paymentUserScope.params, perBranch, params.viewerId]
    : [...paymentUserScope.params, perBranch];
  const payments = await query<Record<string, unknown>>(
    `SELECT p.id, p.user_id, p.amount, p.date_received, p.created_at, p.voided_at, p.payment_number,
            coalesce(u.name, 'Employee') AS actor_name
       FROM employee_payments p
       LEFT JOIN users u ON u.id = p.user_id
      WHERE ${paymentUserScope.sql} ${paymentWhere}
      ORDER BY p.created_at DESC LIMIT $${paymentUserScope.nextIndex}`,
    paymentValues,
  );
  for (const row of payments) {
    const amount = Number(row.amount ?? 0);
    events.push({
      id: `payment-${String(row.id)}`,
      category: "payments",
      eventLabel: "Payment received",
      subject: ownEarnings ? `Payment ${String(row.payment_number ?? "")}` : String(row.actor_name || "Employee"),
      detail: `$${amount.toFixed(2)} · received ${String(row.date_received ?? "—")}`,
      actor: ownEarnings ? "Payroll" : String(row.actor_name || "Payroll"),
      occurredAt: iso(row.created_at),
      status: row.voided_at ? "Voided" : "Recorded",
      href: "/earnings",
    });
  }

  return events
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
    .slice(0, params.limit ?? 40);
}
