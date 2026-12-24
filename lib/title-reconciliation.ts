import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";

export type ReconciliationCategoryKey =
  | "completed_unclear_custody"
  | "missing_location"
  | "conflicting_location"
  | "bmv_missing_details"
  | "unverified_location"
  | "unknown_custodian";

export type ReconciliationCategory = {
  key: ReconciliationCategoryKey;
  label: string;
  tone: "red" | "yellow" | "blue" | "purple";
  description: string;
};

export const RECONCILIATION_CATEGORIES: ReconciliationCategory[] = [
  {
    key: "completed_unclear_custody",
    label: "Completed, custody unclear",
    tone: "red",
    description: "Completed titles without a confirmed location or custodian.",
  },
  {
    key: "missing_location",
    label: "Missing location",
    tone: "red",
    description: "No confirmed physical location is recorded.",
  },
  {
    key: "conflicting_location",
    label: "Conflicting location",
    tone: "yellow",
    description: "Current location differs from the latest recorded handoff.",
  },
  {
    key: "bmv_missing_details",
    label: "BMV details missing",
    tone: "purple",
    description: "BMV submissions without a submission date, receipt or confirmation number.",
  },
  {
    key: "unverified_location",
    label: "Unverified location",
    tone: "yellow",
    description: "A location is recorded, but custody is not verified.",
  },
  {
    key: "unknown_custodian",
    label: "Unknown custodian",
    tone: "blue",
    description: "No named person or office is recorded as custodian.",
  },
];

export type ReconciliationIssue = {
  key: ReconciliationCategoryKey;
  label: string;
  detail: string;
  tone: "red" | "yellow" | "blue" | "purple";
};

export type ReconciliationItem = {
  titleRecordId: string;
  vehicleId: string;
  vin: string;
  vehicleLabel: string;
  dealership: string;
  processingStatus: string;
  physicalLocation: string;
  physicalCustodian: string;
  verified: boolean;
  verifiedAt: string | null;
  verifiedBy: string | null;
  lastMovementLocation: string | null;
  lastMovementAt: string | null;
  assignedEmployee: string;
  issues: ReconciliationIssue[];
  href: string;
};

export type ReconciliationQueue = {
  generatedAt: string;
  items: ReconciliationItem[];
  counts: Record<ReconciliationCategoryKey, number>;
  flaggedVehicles: number;
  totalChecked: number;
};

type Row = {
  title_record_id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string | null;
  dealership: string | null;
  processing_status: string;
  physical_location: string | null;
  physical_custodian: string | null;
  physical_location_verified: boolean;
  verified_at: string | null;
  verified_by_name: string | null;
  last_movement_location: string | null;
  last_movement_at: string | null;
  assigned_employee_name: string | null;
  bmv_missing_count: number;
  bmv_missing_detail: string | null;
};

function emptyCounts(): Record<ReconciliationCategoryKey, number> {
  return {
    completed_unclear_custody: 0,
    missing_location: 0,
    conflicting_location: 0,
    bmv_missing_details: 0,
    unverified_location: 0,
    unknown_custodian: 0,
  };
}

function issueFor(key: ReconciliationCategoryKey, detail: string): ReconciliationIssue {
  const meta = RECONCILIATION_CATEGORIES.find((category) => category.key === key)!;
  return { key, label: meta.label, detail, tone: meta.tone };
}

/**
 * Read-only reconciliation queue. It only flags records for employee review
 * and never changes title custody, verification flags or history.
 */
export async function getTitleCustodyReconciliation(
  scope: LocationScope = { mode: "all" },
): Promise<ReconciliationQueue> {
  const scopeClause = locationScopeClause("v.dealership_location_id", scope, 1);
  const rows = await query<Row>(
    `SELECT tr.id AS title_record_id, v.id AS vehicle_id, v.vin,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            COALESCE(l.name, v.dealership_location) AS dealership,
            tr.processing_status,
            tr.physical_location, tr.physical_custodian, tr.physical_location_verified,
            tr.physical_location_verified_at::text AS verified_at,
            COALESCE(NULLIF(btrim(tr.physical_location_verified_by_name), ''), vu.name) AS verified_by_name,
            lm.new_location AS last_movement_location,
            lm.moved_at::text AS last_movement_at,
            u.name AS assigned_employee_name,
            COALESCE(bmv.missing_count, 0)::int AS bmv_missing_count,
            bmv.missing_detail
       FROM title_records tr
       JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN users vu ON vu.id = tr.physical_location_verified_by
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
       LEFT JOIN LATERAL (
         SELECT m.new_location, m.moved_at
           FROM title_movements m
          WHERE m.vehicle_id = v.id
          ORDER BY m.moved_at DESC, m.created_at DESC
          LIMIT 1
       ) lm ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS missing_count,
                string_agg(
                  concat_ws(' · ',
                    'Submission ' || left(s.id::text, 8),
                    CASE WHEN s.submission_date IS NULL THEN 'submission date missing' END,
                    CASE WHEN NULLIF(btrim(COALESCE(s.receipt_number, '')), '') IS NULL THEN 'receipt missing' END,
                    CASE WHEN NULLIF(btrim(COALESCE(s.confirmation_number, '')), '') IS NULL THEN 'confirmation missing' END
                  ),
                  '; '
                  ORDER BY s.created_at
                ) AS missing_detail
           FROM title_bmv_submissions s
          WHERE s.vehicle_id = v.id
            AND s.status <> 'reversed'
            AND (
              s.submission_date IS NULL
              OR NULLIF(btrim(COALESCE(s.receipt_number, '')), '') IS NULL
              OR NULLIF(btrim(COALESCE(s.confirmation_number, '')), '') IS NULL
            )
       ) bmv ON true
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND ${scopeClause.sql}
      ORDER BY tr.status_entered_at ASC, v.updated_at DESC
      LIMIT 500`,
    scopeClause.params,
  );

  const counts = emptyCounts();
  const items: ReconciliationItem[] = [];

  for (const row of rows) {
    const location = String(row.physical_location ?? "").trim();
    const custodian = String(row.physical_custodian ?? "").trim();
    const lastMove = String(row.last_movement_location ?? "").trim();
    const missingLocation = !location || /unknown|needs verification/i.test(location);
    const unknownCustodian =
      !custodian || /unknown|unassigned|unmapped|needs verification/i.test(custodian);
    const unverifiedLocation = !missingLocation && row.physical_location_verified !== true;
    const conflictingLocation =
      !missingLocation &&
      Boolean(lastMove) &&
      !/unknown|needs verification/i.test(lastMove) &&
      lastMove.toLowerCase() !== location.toLowerCase();
    const completed = ["completed", "filed_stored"].includes(row.processing_status);
    const completedUnclear =
      completed && (missingLocation || unverifiedLocation || unknownCustodian);
    const bmvMissing = Number(row.bmv_missing_count) > 0;

    const issues: ReconciliationIssue[] = [];
    if (completedUnclear) {
      issues.push(
        issueFor(
          "completed_unclear_custody",
          "The title is completed, but the physical location or custodian is not confirmed.",
        ),
      );
    }
    if (missingLocation) {
      issues.push(issueFor("missing_location", "No confirmed physical location is recorded."));
    }
    if (conflictingLocation) {
      issues.push(
        issueFor(
          "conflicting_location",
          `Latest recorded handoff: ${lastMove}. Current title record: ${location}.`,
        ),
      );
    }
    if (bmvMissing) {
      issues.push(
        issueFor(
          "bmv_missing_details",
          row.bmv_missing_detail || "One or more BMV submissions are missing receipt details.",
        ),
      );
    }
    if (unverifiedLocation) {
      issues.push(
        issueFor("unverified_location", "The recorded location has not been verified."),
      );
    }
    if (unknownCustodian) {
      issues.push(issueFor("unknown_custodian", "No named custodian is recorded."));
    }

    if (issues.length === 0) continue;
    for (const issue of issues) counts[issue.key] += 1;

    items.push({
      titleRecordId: row.title_record_id,
      vehicleId: row.vehicle_id,
      vin: row.vin,
      vehicleLabel: row.vehicle_label || `VIN ${row.vin}`,
      dealership: row.dealership || "Unassigned",
      processingStatus: row.processing_status,
      physicalLocation: location || "Unknown / Needs Verification",
      physicalCustodian: custodian || "Unknown",
      verified: row.physical_location_verified === true && !missingLocation,
      verifiedAt: row.verified_at,
      verifiedBy: row.verified_by_name,
      lastMovementLocation: lastMove || null,
      lastMovementAt: row.last_movement_at,
      assignedEmployee: row.assigned_employee_name || "Unassigned",
      issues,
      href: `/vehicles/${row.vehicle_id}`,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    items,
    counts,
    flaggedVehicles: items.length,
    totalChecked: rows.length,
  };
}
