import type { PoolClient } from "pg";
import { ApiError } from "./api";
import type { AccessContext } from "./access";
import type { SessionUser } from "./auth";
import { query, withTransaction } from "./db";
import {
  accessLocationScope,
  locationScopeClause,
  locationScopeMatches,
  type LocationScope,
} from "./location-filter";
import { isAdminRole, isMasterAdminRole } from "./roles";
import { isUuid } from "./validation";
import {
  canArchiveVehicleRecord,
  canMergeVehicleRecords,
  canPermanentlyDeleteVehicleRecord,
  canRestoreVehicleRecord,
} from "./vehicle-permissions";

export const VEHICLE_MERGE_FIELDS = [
  "vin",
  "year",
  "make",
  "model",
  "trim",
  "body_style",
  "exterior_color",
  "deal_number",
  "customer_id",
  "dealership_location",
  "dealership_location_id",
  "vehicle_location",
  "status",
  "notes",
] as const;

export type VehicleMergeField = (typeof VEHICLE_MERGE_FIELDS)[number];

export type VehicleLifecycleCounts = {
  titleTransactions: number;
  titleRecords: number;
  documents: number;
  expenses: number;
  transfers: number;
  titleMovements: number;
  bmvSubmissions: number;
  earnings: number;
  deals: number;
  customerLinks: number;
  titleCompletions: number;
  insurance: number;
  registration: number;
  resources: number;
  temporaryTags: number;
  other: number;
};

export type VehicleLifecycleSummary = {
  counts: VehicleLifecycleCounts;
  related: Array<{ label: string; count: number }>;
  totalRelated: number;
};

export type VehicleDuplicateMatch = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  dealership_location: string | null;
  dealership_location_id: string | null;
  customer_name: string | null;
  deal_number: string | null;
  status: string;
  deleted_at: string | null;
  archived: boolean;
  title_status: string | null;
  title_transactions: number;
  match_reasons: string[];
};

export type VehicleComparison = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  dealership_location: string | null;
  dealership_location_id: string | null;
  vehicle_location: string | null;
  status: string;
  notes: string | null;
  deal_number: string | null;
  deal_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  created_at: string;
  updated_at: string;
  customers: Array<{ id: string; name: string; relationship: string | null; is_current: boolean }>;
  title: {
    title_status: string | null;
    title_state: string | null;
    title_number: string | null;
    title_holder: string | null;
    physical_location: string | null;
    physical_custodian: string | null;
    processing_status: string | null;
  } | null;
  counts: VehicleLifecycleCounts;
  activityCount: number;
};

export type VehicleMergeRecord = {
  id: string;
  primary_vehicle_id: string;
  primary_label: string;
  primary_vin: string;
  secondary_vehicle_ids: string[];
  secondary_labels: Array<{ id: string; label: string; vin: string }>;
  fields_reconciled: Array<{ field: string; from: unknown; to: unknown }>;
  conflicts_resolved: Array<{ field: string; values: Array<{ vehicleId: string; value: unknown }>; chosen: unknown }>;
  moved_record_counts: Record<string, number>;
  performed_by: string | null;
  performed_by_name: string | null;
  performed_by_email: string | null;
  performed_at: string;
  status: "completed" | "reversed";
  reversed_at: string | null;
  reversed_by_name: string | null;
  reversal_reason: string | null;
};

function scopeSql(alias: string, access: AccessContext, startIndex: number): { sql: string; params: unknown[] } {
  if (access.allLocations) return { sql: "TRUE", params: [] };
  const scope = locationScopeClause(`${alias}.dealership_location_id`, accessLocationScope(access), startIndex);
  return { sql: scope.sql, params: scope.params };
}

function compactVin(value: string | null | undefined): string {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function asIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function label(row: { year: number; make: string; model: string; trim?: string | null }): string {
  return [row.year, row.make, row.model, row.trim].filter(Boolean).join(" ");
}

async function exec<T extends Record<string, unknown>>(
  client: PoolClient | null,
  text: string,
  params: unknown[],
): Promise<T[]> {
  if (client) return (await client.query<T>(text, params)).rows;
  const rows = await query<T>(text, params);
  return Array.isArray(rows) ? rows : (rows as unknown as { rows: T[] }).rows;
}

async function insertLifecycleAudit(
  client: PoolClient,
  actor: SessionUser,
  vehicleId: string | null,
  eventType: string,
  reason: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO vehicle_lifecycle_audit (vehicle_id, event_type, actor_id, actor_name, actor_email, reason, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [vehicleId, eventType, actor.id, actor.name, actor.email, reason, JSON.stringify(details)],
  );
  await client.query(
    `INSERT INTO audit_log (event_type, actor_id, actor_email, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [
      eventType,
      actor.id,
      actor.email,
      JSON.stringify({ vehicleId, reason, ...details }),
    ],
  );
}

export async function getVehicleLifecycleSummary(
  vehicleId: string,
  client: PoolClient | null = null,
): Promise<VehicleLifecycleSummary> {
  const rows = await exec<{
    title_transactions: number;
    title_records: number;
    documents: number;
    expenses: number;
    transfers: number;
    title_movements: number;
    bmv_submissions: number;
    earnings: number;
    deals: number;
    customer_links: number;
    title_completions: number;
    insurance: number;
    registration: number;
    resources: number;
    temporary_tags: number;
  }>(
    client,
    `SELECT
       (SELECT COUNT(*)::int FROM title_transactions t WHERE t.vehicle_id = $1) AS title_transactions,
       (SELECT COUNT(*)::int FROM title_records t WHERE t.vehicle_id = $1) AS title_records,
       (SELECT COUNT(*)::int FROM attachments a
         WHERE (a.entity_type = 'vehicle' AND a.entity_id = $1)
            OR (a.entity_type = 'title_record' AND a.entity_id IN (SELECT id FROM title_records WHERE vehicle_id = $1))
            OR (a.entity_type = 'title_transaction' AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1))) AS documents,
       (SELECT COUNT(*)::int FROM expenses e WHERE e.vehicle_id = $1) AS expenses,
       (SELECT COUNT(*)::int FROM customer_transfers ct WHERE ct.vehicle_id = $1) AS transfers,
       (SELECT COUNT(*)::int FROM title_movements m WHERE m.vehicle_id = $1) AS title_movements,
       (SELECT COUNT(*)::int FROM title_bmv_submissions s WHERE s.vehicle_id = $1) AS bmv_submissions,
       (SELECT COUNT(*)::int FROM employee_title_earnings e WHERE e.vehicle_id = $1) AS earnings,
       (SELECT COUNT(*)::int FROM deals d WHERE d.vehicle_id = $1) AS deals,
       (SELECT COUNT(*)::int FROM customer_vehicles cv WHERE cv.vehicle_id = $1) AS customer_links,
       (SELECT COUNT(*)::int FROM title_completions tc WHERE tc.vehicle_id = $1) AS title_completions,
       (SELECT COUNT(*)::int FROM insurance_total_loss_details i WHERE i.vehicle_id = $1) AS insurance,
       0::int AS registration,
       0::int AS resources,
       (SELECT COUNT(*)::int FROM temporary_tag_records t WHERE t.vehicle_id = $1) AS temporary_tags`,
    [vehicleId],
  );
  const row = rows[0];
  const counts: VehicleLifecycleCounts = {
    titleTransactions: row?.title_transactions ?? 0,
    titleRecords: row?.title_records ?? 0,
    documents: row?.documents ?? 0,
    expenses: row?.expenses ?? 0,
    transfers: row?.transfers ?? 0,
    titleMovements: row?.title_movements ?? 0,
    bmvSubmissions: row?.bmv_submissions ?? 0,
    earnings: row?.earnings ?? 0,
    deals: row?.deals ?? 0,
    customerLinks: row?.customer_links ?? 0,
    titleCompletions: row?.title_completions ?? 0,
    insurance: row?.insurance ?? 0,
    registration: row?.registration ?? 0,
    resources: row?.resources ?? 0,
    temporaryTags: row?.temporary_tags ?? 0,
    other: 0,
  };
  const related = [
    { label: "Title records", count: counts.titleRecords },
    { label: "Title transactions", count: counts.titleTransactions },
    { label: "Documents", count: counts.documents },
    { label: "Expenses", count: counts.expenses },
    { label: "Title custody movements", count: counts.titleMovements },
    { label: "BMV submissions", count: counts.bmvSubmissions },
    { label: "Payment / earnings records", count: counts.earnings },
    { label: "Customer transfers", count: counts.transfers },
    { label: "Deals", count: counts.deals },
    { label: "Customer associations", count: counts.customerLinks },
    { label: "Title completions", count: counts.titleCompletions },
    { label: "Insurance / total loss records", count: counts.insurance },
    { label: "Temporary tags", count: counts.temporaryTags },
  ].filter((entry) => entry.count > 0);
  const totalRelated = related.reduce((sum, entry) => sum + entry.count, 0);
  return { counts, related, totalRelated };
}

export async function findVehicleDuplicates(
  input: {
    vin?: string;
    year?: string | number;
    make?: string;
    model?: string;
    dealershipLocation?: string;
    excludeId?: string;
  },
  access: AccessContext,
): Promise<{ normalizedVin: string; exactMatches: VehicleDuplicateMatch[]; similarMatches: VehicleDuplicateMatch[] }> {
  const normalizedVin = compactVin(input.vin);
  const excludeId = isUuid(input.excludeId ?? "") ? input.excludeId! : null;
  const exact: VehicleDuplicateMatch[] = [];
  const similar: VehicleDuplicateMatch[] = [];

  const baseSelect = `
    SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.dealership_location, v.dealership_location_id,
           v.deal_number, v.status, v.deleted_at, t.title_status,
           NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
           (SELECT COUNT(*)::int FROM title_transactions tx WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL) AS title_transactions
      FROM vehicles v
      LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
      LEFT JOIN customers c ON c.id = v.customer_id`;

  if (normalizedVin) {
    const exactParams: unknown[] = [normalizedVin];
    let excludeClause = "";
    if (excludeId) {
      exactParams.push(excludeId);
      excludeClause = `AND v.id <> $${exactParams.length}::uuid`;
    }
    const exactScope = scopeSql("v", access, exactParams.length + 1);
    exactParams.push(...exactScope.params);
    const rows = await exec<{
      id: string; vin: string; year: number; make: string; model: string; trim: string | null;
      dealership_location: string | null; dealership_location_id: string | null; deal_number: string | null;
      status: string; deleted_at: unknown; title_status: string | null; customer_name: string | null;
      title_transactions: number;
    }>(
      null,
      `${baseSelect}
        WHERE regexp_replace(upper(v.vin), '[^A-Z0-9]', '', 'g') = $1
          ${excludeClause}
          AND ${exactScope.sql}
        ORDER BY (v.deleted_at IS NULL) DESC, v.created_at DESC
        LIMIT 10`,
      exactParams,
    );
    for (const row of rows) {
      exact.push({
        ...row,
        deleted_at: asIso(row.deleted_at),
        archived: Boolean(row.deleted_at),
        match_reasons: ["Same VIN"],
      });
    }
  }

  const year = Number(input.year);
  const make = (input.make ?? "").trim();
  const model = (input.model ?? "").trim();
  if (Number.isInteger(year) && year > 1880 && make && model) {
    const params: unknown[] = [year, make, model];
    let dealerClause = "";
    if (input.dealershipLocation) {
      params.push(input.dealershipLocation);
      dealerClause = `AND lower(COALESCE(v.dealership_location, '')) = lower($${params.length})`;
    }
    let excludeClause = "";
    if (excludeId) {
      params.push(excludeId);
      excludeClause = `AND v.id <> $${params.length}::uuid`;
    }
    const exactIds = exact.map((entry) => entry.id);
    if (exactIds.length > 0) {
      params.push(exactIds);
      excludeClause += ` AND NOT (v.id = ANY($${params.length}::uuid[]))`;
    }
    const similarScope = access.allLocations ? { sql: "TRUE", params: [] as unknown[] } : scopeSql("v", access, params.length + 1);
    params.push(...similarScope.params);
    const scoped = similarScope.sql;
    const rows = await exec<{
      id: string; vin: string; year: number; make: string; model: string; trim: string | null;
      dealership_location: string | null; dealership_location_id: string | null; deal_number: string | null;
      status: string; deleted_at: unknown; title_status: string | null; customer_name: string | null;
      title_transactions: number;
    }>(
      null,
      `${baseSelect}
        WHERE v.deleted_at IS NULL
          AND v.year = $1 AND lower(v.make) = lower($2) AND lower(v.model) = lower($3)
          ${dealerClause} ${excludeClause} AND ${scoped}
        ORDER BY v.created_at DESC
        LIMIT 10`,
      params,
    );
    for (const row of rows) {
      similar.push({
        ...row,
        deleted_at: null,
        archived: false,
        match_reasons: [input.dealershipLocation ? "Same year, make, model and dealership" : "Same year, make and model"],
      });
    }
  }
  return { normalizedVin, exactMatches: exact, similarMatches: similar };
}

export async function listVehicleCandidates(
  input: { search?: string; ids?: string[]; access: AccessContext },
): Promise<Array<{
  id: string; vin: string; year: number; make: string; model: string; trim: string | null;
  dealership_location: string | null; customer_name: string | null; status: string; deleted_at: string | null;
}>> {
  const term = (input.search ?? "").trim().slice(0, 100);
  const ids = (input.ids ?? []).filter((id) => isUuid(id)).slice(0, 100);
  const params: unknown[] = [];
  let where = "v.deleted_at IS NULL";
  if (term) {
    params.push(`%${term}%`);
    where += ` AND (v.vin ILIKE $${params.length} OR concat_ws(' ', v.year, v.make, v.model, v.trim) ILIKE $${params.length}
      OR COALESCE(v.deal_number, '') ILIKE $${params.length}
      OR regexp_replace(upper(v.vin), '[^A-Z0-9]', '', 'g') ILIKE regexp_replace(upper($${params.length}), '[^A-Z0-9]', '', 'g')
      OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $${params.length}
      OR COALESCE(v.dealership_location, '') ILIKE $${params.length})`;
  }
  if (ids.length > 0) {
    params.push(ids);
    where += ` AND v.id = ANY($${params.length}::uuid[])`;
  }
  const scope = scopeSql("v", input.access, params.length + 1);
  params.push(...scope.params);
  const rows = await exec<{
    id: string; vin: string; year: number; make: string; model: string; trim: string | null;
    dealership_location: string | null; customer_name: string | null; status: string; deleted_at: unknown;
  }>(
    null,
    `SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.dealership_location, v.status, v.deleted_at,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name
       FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id
      WHERE ${where} AND ${scope.sql}
      ORDER BY (v.deleted_at IS NULL) DESC, v.updated_at DESC, v.created_at DESC
      LIMIT 100`,
    params,
  );
  return rows.map((row) => ({ ...row, deleted_at: asIso(row.deleted_at) }));
}

export async function scanDuplicateCandidates(access: AccessContext): Promise<VehicleDuplicateMatch[]> {
  const scope = scopeSql("v", access, 1);
  const rows = await exec<{
    id: string; vin: string; year: number; make: string; model: string; trim: string | null;
    dealership_location: string | null; dealership_location_id: string | null; deal_number: string | null;
    status: string; deleted_at: unknown; title_status: string | null; customer_name: string | null;
    title_transactions: number; same_vin: number; same_ymm: number;
  }>(
    null,
    `SELECT * FROM (
       SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.dealership_location, v.dealership_location_id,
              v.deal_number, v.status, v.deleted_at, v.created_at, t.title_status,
              NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
              (SELECT COUNT(*)::int FROM title_transactions tx WHERE tx.vehicle_id = v.id AND tx.deleted_at IS NULL) AS title_transactions,
              COUNT(*) OVER (PARTITION BY regexp_replace(upper(v.vin), '[^A-Z0-9]', '', 'g'))::int AS same_vin,
              COUNT(*) OVER (PARTITION BY v.year, upper(v.make), upper(v.model), COALESCE(v.dealership_location_id::text, v.dealership_location, ''))::int AS same_ymm
         FROM vehicles v
         LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
         LEFT JOIN customers c ON c.id = v.customer_id
        WHERE v.deleted_at IS NULL AND ${scope.sql}
     ) d
     WHERE d.same_vin > 1 OR d.same_ymm > 1
     ORDER BY d.same_vin DESC, d.same_ymm DESC, d.vin, d.created_at DESC
     LIMIT 100`,
    scope.params,
  );
  return rows.map((row) => ({
    ...row,
    deleted_at: null,
    archived: false,
    match_reasons: [
      ...(row.same_vin > 1 ? ["Same VIN"] : []),
      ...(row.same_ymm > 1 ? ["Same year, make, model and dealership"] : []),
    ],
  }));
}

export async function compareVehicles(
  rawIds: unknown,
  access: AccessContext,
): Promise<VehicleComparison[]> {
  if (!Array.isArray(rawIds)) throw new ApiError(400, "Select at least two vehicle records to compare.");
  const ids: string[] = [];
  for (const value of rawIds) {
    if (typeof value !== "string" || !isUuid(value)) throw new ApiError(400, "One or more selected vehicle IDs are invalid.");
    if (!ids.includes(value)) ids.push(value);
  }
  if (ids.length < 2 || ids.length > 10) throw new ApiError(400, "Select between 2 and 10 vehicle records to compare.");
  const scope = scopeSql("v", access, 2);
  const rows = await exec<{
    id: string; vin: string; year: number; make: string; model: string; trim: string | null;
    body_style: string | null; exterior_color: string | null; dealership_location: string | null;
    dealership_location_id: string | null; vehicle_location: string | null; status: string; notes: string | null;
    deal_number: string | null; deal_id: string | null; customer_id: string | null; customer_name: string | null;
    created_at: string; updated_at: string;
    deleted_at: string | null;
  }>(
    null,
    `SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.body_style, v.exterior_color,
            v.dealership_location, v.dealership_location_id, v.vehicle_location, v.status, v.notes,
            v.deal_number, v.deal_id, v.customer_id,
            v.created_at, v.updated_at, v.deleted_at,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name
       FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id
      WHERE v.id = ANY($1::uuid[]) AND v.deleted_at IS NULL AND ${scope.sql}`,
    [ids, ...scope.params],
  );
  if (rows.length !== ids.length) {
    throw new ApiError(404, "Some selected vehicles were not found, are archived, or are outside your dealership access.");
  }
  const result: VehicleComparison[] = [];
  for (const id of ids) {
    const row = rows.find((entry) => entry.id === id)!;
    const [summary, customers, titles, activity] = await Promise.all([
      getVehicleLifecycleSummary(id),
      query<{ id: string; name: string; relationship: string | null; is_current: boolean }>(
        `SELECT cv.customer_id AS id,
                COALESCE(NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number, 'Customer') AS name,
                cv.relationship, cv.is_current
           FROM customer_vehicles cv JOIN customers c ON c.id = cv.customer_id
          WHERE cv.vehicle_id = $1
          ORDER BY cv.is_current DESC, cv.created_at DESC`,
        [id],
      ).catch(() => []),
      query<{
        title_status: string | null; title_state: string | null; title_number: string | null;
        title_holder: string | null; physical_location: string | null; physical_custodian: string | null;
        processing_status: string | null;
      }>(
        `SELECT title_status, title_state, title_number, title_holder, physical_location, physical_custodian, processing_status
           FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL LIMIT 1`,
        [id],
      ),
      query<{ c: number }>(
        `SELECT (
           (SELECT COUNT(*)::int FROM title_movements WHERE vehicle_id = $1) +
           (SELECT COUNT(*)::int FROM title_transaction_events WHERE vehicle_id = $1) +
           (SELECT COUNT(*)::int FROM title_processing_history WHERE vehicle_id = $1)
         ) AS c`,
        [id],
      ).catch(() => [{ c: 0 }]),
    ]);
    result.push({
      id: row.id,
      vin: row.vin,
      year: row.year,
      make: row.make,
      model: row.model,
      trim: row.trim,
      body_style: row.body_style,
      exterior_color: row.exterior_color,
      dealership_location: row.dealership_location,
      dealership_location_id: row.dealership_location_id,
      vehicle_location: row.vehicle_location,
      status: row.status,
      notes: row.notes,
      deal_number: row.deal_number,
      deal_id: row.deal_id,
      customer_id: row.customer_id,
      customer_name: row.customer_name,
      created_at: asIso(row.created_at)!,
      updated_at: asIso(row.updated_at)!,
      customers: customers.length > 0
        ? customers
        : row.customer_id
          ? [{ id: row.customer_id, name: row.customer_name ?? "Customer", relationship: "primary", is_current: true }]
          : [],
      title: titles[0] ?? null,
      counts: summary.counts,
      activityCount: activity[0]?.c ?? 0,
    });
  }
  return result;
}

export async function archiveVehicles(
  actor: SessionUser,
  rawIds: unknown,
  access: AccessContext,
  options: { reason?: string | null; confirm?: unknown } = {},
): Promise<{ ok: true; ids: string[]; message: string }> {
  if (!canArchiveVehicleRecord(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can archive vehicles.");
  }
  if (options.confirm !== true) throw new ApiError(400, "Confirm vehicle archival before continuing.");
  if (!Array.isArray(rawIds) || rawIds.length === 0) throw new ApiError(400, "Select at least one vehicle.");
  const ids = Array.from(new Set(rawIds));
  if (ids.length > 100) throw new ApiError(400, "Select 100 vehicles or fewer for one archive action.");
  if (ids.some((id) => typeof id !== "string" || !isUuid(id))) throw new ApiError(400, "One or more vehicle IDs are invalid.");
  const reason = typeof options.reason === "string" ? options.reason.trim().slice(0, 500) || null : null;

  return withTransaction(async (client) => {
    const rows = await exec<{
      id: string; year: number; make: string; model: string; vin: string; dealership_location_id: string | null;
      deleted_at: unknown; merged_into_vehicle_id: string | null;
    }>(
      client,
      `SELECT id, year, make, model, vin, dealership_location_id, deleted_at, merged_into_vehicle_id
         FROM vehicles WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    if (rows.length !== ids.length) throw new ApiError(404, "Some selected vehicles were not found. No vehicles were archived.");
    for (const row of rows) {
      if (!locationScopeMatches(accessLocationScope(access), row.dealership_location_id)) {
        throw new ApiError(404, "Some selected vehicles are outside your dealership access. No vehicles were archived.");
      }
      if (row.merged_into_vehicle_id) {
        throw new ApiError(409, `${label(row)} (VIN ${row.vin}) was archived by a merge. Use merge reversal to restore it.`);
      }
      if (row.deleted_at) throw new ApiError(409, `${label(row)} (VIN ${row.vin}) is already archived.`);
    }
    for (const row of rows) {
      await client.query(
        `UPDATE vehicles SET deleted_at = now(), deleted_by = $2, archive_reason = $3 WHERE id = $1`,
        [row.id, actor.id, reason],
      );
      await insertLifecycleAudit(client, actor, row.id, "vehicle.archived", reason, {
        vehicleId: row.id,
        vehicle: label(row),
        vin: row.vin,
      });
    }
    return {
      ok: true as const,
      ids: rows.map((row) => row.id),
      message: `Archived ${rows.length} vehicle${rows.length === 1 ? "" : "s"}. Historical records were preserved and the vehicle can be restored by an authorized user.`,
    };
  });
}

export async function restoreVehicles(
  actor: SessionUser,
  rawIds: unknown,
  access: AccessContext,
  options: { allowDuplicateException?: unknown; reason?: string | null; confirm?: unknown } = {},
): Promise<{ ok: true; ids: string[]; message: string }> {
  if (!canRestoreVehicleRecord(actor.role)) {
    throw new ApiError(403, "Only authorized managers and administrators can restore archived vehicles.");
  }
  if (options.confirm !== true) throw new ApiError(400, "Confirm vehicle restoration before continuing.");
  if (!Array.isArray(rawIds) || rawIds.length === 0) throw new ApiError(400, "Select at least one archived vehicle.");
  const ids = Array.from(new Set(rawIds));
  if (ids.length > 100) throw new ApiError(400, "Select 100 vehicles or fewer for one restore action.");
  if (ids.some((id) => typeof id !== "string" || !isUuid(id))) throw new ApiError(400, "One or more vehicle IDs are invalid.");
  const reason = typeof options.reason === "string" ? options.reason.trim().slice(0, 500) || null : null;
  const allowDuplicate = options.allowDuplicateException === true || options.allowDuplicateException === "true";

  return withTransaction(async (client) => {
    const rows = await exec<{
      id: string; year: number; make: string; model: string; vin: string; dealership_location_id: string | null;
      deleted_at: unknown; merged_into_vehicle_id: string | null; duplicate_exception_reason: string | null;
    }>(
      client,
      `SELECT id, year, make, model, vin, dealership_location_id, deleted_at, merged_into_vehicle_id, duplicate_exception_reason
         FROM vehicles WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    if (rows.length !== ids.length) throw new ApiError(404, "Some selected vehicles were not found. No vehicles were restored.");
    const issues: Array<{ row: typeof rows[number]; duplicate?: { id: string; label: string; vin: string; dealership_location: string | null; deleted_at: string | null } }> = [];
    for (const row of rows) {
      if (!locationScopeMatches(accessLocationScope(access), row.dealership_location_id)) {
        throw new ApiError(404, "Some selected vehicles are outside your dealership access. No vehicles were restored.");
      }
      if (!row.deleted_at) issues.push({ row });
      if (row.merged_into_vehicle_id) {
        throw new ApiError(409, `${label(row)} (VIN ${row.vin}) was archived by a merge. Restore it through merge reversal in Merge History.`);
      }
      const duplicates = await exec<{ id: string; year: number; make: string; model: string; vin: string; dealership_location: string | null; deleted_at: unknown }>(
        client,
        `SELECT id, year, make, model, vin, dealership_location, deleted_at
           FROM vehicles
          WHERE id <> $1 AND deleted_at IS NULL
            AND regexp_replace(upper(vin), '[^A-Z0-9]', '', 'g') = regexp_replace(upper($2), '[^A-Z0-9]', '', 'g')
          ORDER BY created_at DESC LIMIT 1`,
        [row.id, row.vin],
      );
      if (duplicates[0] && !allowDuplicate && !row.duplicate_exception_reason) {
        issues.push({
          row,
          duplicate: {
            id: duplicates[0].id,
            label: label(duplicates[0]),
            vin: duplicates[0].vin,
            dealership_location: duplicates[0].dealership_location,
            deleted_at: asIso(duplicates[0].deleted_at),
          },
        });
      }
    }
    if (issues.length > 0) {
      const first = issues[0];
      if (!first.row.deleted_at) {
        throw new ApiError(409, `${label(first.row)} (VIN ${first.row.vin}) is not archived.`);
      }
      throw new ApiError(
        409,
        `Another active vehicle has the same VIN as ${label(first.row)} (VIN ${first.row.vin}). Review the existing vehicle before restoring.`,
        undefined,
        {
          code: "restore_duplicate_vin",
          duplicateVehicle: first.duplicate,
          vehicle: { id: first.row.id, label: label(first.row), vin: first.row.vin },
        },
      );
    }
    for (const row of rows) {
      const duplicateReason = allowDuplicate && !row.duplicate_exception_reason
        ? (reason || "Duplicate VIN exception confirmed during restore.")
        : row.duplicate_exception_reason;
      await client.query(
        `UPDATE vehicles
            SET deleted_at = NULL, deleted_by = NULL, archive_reason = NULL,
                duplicate_exception_reason = $2::text,
                duplicate_exception_by = CASE WHEN $2::text IS NOT NULL AND duplicate_exception_reason IS NULL THEN $3::uuid ELSE duplicate_exception_by END,
                duplicate_exception_at = CASE WHEN $2::text IS NOT NULL AND duplicate_exception_reason IS NULL THEN now() ELSE duplicate_exception_at END
          WHERE id = $1`,
        [row.id, duplicateReason, actor.id],
      );
      await insertLifecycleAudit(client, actor, row.id, "vehicle.restored", reason, {
        vehicleId: row.id,
        vehicle: label(row),
        vin: row.vin,
        duplicateException: Boolean(duplicateReason),
      });
    }
    return {
      ok: true as const,
      ids: rows.map((row) => row.id),
      message: `Restored ${rows.length} vehicle${rows.length === 1 ? "" : "s"} to active operations. Original identifiers and relationships were preserved.`,
    };
  });
}

async function getRetentionBlocks(client: PoolClient, vehicleId: string): Promise<string[]> {
  const fkRows = await client.query<{ table_name: string; column_name: string }>(
    `SELECT DISTINCT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND ccu.table_schema = 'public'
        AND ccu.table_name = 'vehicles'
        AND tc.table_name <> 'vehicles'`,
  );
  const blocks: string[] = [];
  const labelMap: Record<string, string> = {
    title_records: "Current / historical title records",
    title_transactions: "Title transactions",
    expenses: "Expenses",
    attachments: "Documents",
    customer_transfers: "Customer title transfers",
    title_movements: "Title custody history",
    title_bmv_submissions: "BMV submissions",
    employee_title_earnings: "Payment / earnings records",
    deals: "Deal records",
    customer_vehicles: "Customer associations",
  };
  for (const fk of fkRows.rows) {
    const table = fk.table_name.replace(/[^a-z0-9_]/gi, "");
    const column = fk.column_name.replace(/[^a-z0-9_]/gi, "");
    if (!table || !column) continue;
    const res = await client.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM "${table}" WHERE "${column}" = $1`,
      [vehicleId],
    );
    const count = res.rows[0]?.c ?? 0;
    if (count > 0) blocks.push(`${labelMap[table] ?? table.replace(/_/g, " ")} (${count})`);
  }
  const attachmentRows = await client.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM attachments a
      WHERE (a.entity_type = 'vehicle' AND a.entity_id = $1)
         OR (a.entity_type = 'title_record' AND a.entity_id IN (SELECT id FROM title_records WHERE vehicle_id = $1))
         OR (a.entity_type = 'title_transaction' AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1))`,
    [vehicleId],
  );
  const attachmentCount = attachmentRows.rows[0]?.c ?? 0;
  if (attachmentCount > 0 && !blocks.some((entry) => entry.startsWith("Documents"))) {
    blocks.push(`Documents (${attachmentCount})`);
  }
  return blocks;
}

export async function permanentlyDeleteVehicle(
  actor: SessionUser,
  rawId: unknown,
  access: AccessContext,
  options: { reason?: unknown; confirm?: unknown; confirmText?: unknown } = {},
): Promise<{ ok: true; id: string; message: string }> {
  if (!canPermanentlyDeleteVehicleRecord(actor.role)) {
    throw new ApiError(403, "Permanent vehicle deletion is restricted to Master Admin.");
  }
  if (typeof rawId !== "string" || !isUuid(rawId)) throw new ApiError(400, "Select a valid vehicle.");
  const reason = typeof options.reason === "string" ? options.reason.trim().slice(0, 1000) : "";
  if (reason.length < 5) throw new ApiError(400, "Enter a documented reason for permanent deletion.", { reason: "Enter at least 5 characters." });
  if (options.confirm !== true || options.confirmText !== "DELETE") {
    throw new ApiError(400, "Type DELETE and confirm permanent deletion before continuing.");
  }
  return withTransaction(async (client) => {
    const rows = await exec<{
      id: string; year: number; make: string; model: string; vin: string; dealership_location_id: string | null;
      deleted_at: unknown; merged_into_vehicle_id: string | null;
    }>(
      client,
      `SELECT id, year, make, model, vin, dealership_location_id, deleted_at, merged_into_vehicle_id
         FROM vehicles WHERE id = $1 FOR UPDATE`,
      [rawId],
    );
    const row = rows[0];
    if (!row) throw new ApiError(404, "Vehicle not found.");
    if (!locationScopeMatches(accessLocationScope(access), row.dealership_location_id)) {
      throw new ApiError(404, "Vehicle not found.");
    }
    const blocks = await getRetentionBlocks(client, row.id);
    if (blocks.length > 0) {
      throw new ApiError(
        409,
        `Permanent deletion is blocked by retention and outstanding obligations: ${blocks.join(", ")}. Archive the vehicle instead to preserve its history.`,
        undefined,
        {
          code: "retention_block",
          blocks,
          canArchive: !row.deleted_at && !row.merged_into_vehicle_id,
          vehicle: { id: row.id, label: label(row), vin: row.vin },
        },
      );
    }
    const snapshot = await client.query("SELECT to_jsonb(v) AS snapshot FROM vehicles v WHERE v.id = $1", [row.id]);
    await insertLifecycleAudit(client, actor, row.id, "vehicle.permanently_deleted", reason, {
      vehicleId: row.id,
      vehicle: label(row),
      vin: row.vin,
      snapshot: snapshot.rows[0]?.snapshot ?? null,
    });
    await client.query("DELETE FROM vehicles WHERE id = $1", [row.id]);
    return {
      ok: true as const,
      id: row.id,
      message: `Permanently deleted ${label(row)} (VIN ${row.vin}).`,
    };
  });
}

function vehicleSnapshotFields() {
  return [
    "vin", "year", "make", "model", "trim", "body_style", "exterior_color", "deal_number", "deal_id",
    "customer_id", "dealership_location", "dealership_location_id", "vehicle_location", "status", "notes",
  ];
}

async function getVehicleFkColumns(client: PoolClient): Promise<Array<{ table: string; column: string }>> {
  const res = await client.query<{ table_name: string; column_name: string }>(
    `SELECT DISTINCT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND ccu.table_schema = 'public'
        AND ccu.table_name = 'vehicles'
        AND tc.table_name <> 'vehicles'
      ORDER BY tc.table_name, kcu.column_name`,
  );
  return res.rows.map((row: { table_name: string; column_name: string }) => ({
    table: row.table_name.replace(/[^a-z0-9_]/gi, ""),
    column: row.column_name.replace(/[^a-z0-9_]/gi, ""),
  }));
}

type MovedInput = {
  table: string;
  column?: string;
  recordId?: string | null;
  recordKey?: Record<string, unknown> | null;
  originalValue: string;
  newValue: string;
  originalVehicleId: string;
  newVehicleId: string;
};

export async function mergeVehicles(
  actor: SessionUser,
  access: AccessContext,
  body: {
    primaryId?: unknown;
    secondaryIds?: unknown;
    resolutions?: unknown;
    confirm?: unknown;
    confirmText?: unknown;
  },
): Promise<{ ok: true; mergeId: string; primaryId: string; secondaryIds: string[]; movedCounts: Record<string, number> }> {
  if (!canMergeVehicleRecords(actor.role)) {
    throw new ApiError(403, "Only authorized managers and administrators can merge vehicles.");
  }
  if (body.confirm !== true || body.confirmText !== "MERGE") {
    throw new ApiError(400, "Type MERGE and confirm the merge before continuing.");
  }
  const primaryId = typeof body.primaryId === "string" && isUuid(body.primaryId) ? body.primaryId : "";
  if (!primaryId) throw new ApiError(400, "Select a primary vehicle record.");
  if (!Array.isArray(body.secondaryIds) || body.secondaryIds.length === 0) {
    throw new ApiError(400, "Select at least one secondary duplicate vehicle record.");
  }
  const secondaryIds: string[] = [];
  for (const value of body.secondaryIds) {
    if (typeof value !== "string" || !isUuid(value)) throw new ApiError(400, "One or more secondary vehicle IDs are invalid.");
    if (value === primaryId) throw new ApiError(400, "A vehicle cannot be both primary and secondary.");
    if (!secondaryIds.includes(value)) secondaryIds.push(value);
  }
  if (secondaryIds.length > 10) throw new ApiError(400, "Merge up to 10 secondary vehicles at one time.");
  const allIds = [primaryId, ...secondaryIds].sort();

  return withTransaction(async (client) => {
    const rows = await exec<Record<string, unknown> & {
      id: string; year: number; make: string; model: string; vin: string; dealership_location_id: string | null;
      deleted_at: unknown; merged_into_vehicle_id: string | null;
    }>(
      client,
      `SELECT * FROM vehicles WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [allIds],
    );
    if (rows.length !== allIds.length) throw new ApiError(404, "Some selected vehicles were not found. No merge was performed.");
    for (const row of rows) {
      if (!locationScopeMatches(accessLocationScope(access), row.dealership_location_id)) {
        throw new ApiError(404, "Some selected vehicles are outside your dealership access. No merge was performed.");
      }
      if (row.deleted_at) throw new ApiError(409, `${label(row)} (VIN ${row.vin}) is archived. Restore it before merging.`);
      if (row.merged_into_vehicle_id) throw new ApiError(409, `${label(row)} (VIN ${row.vin}) was already merged.`);
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    const primary = byId.get(primaryId)!;
    const secondaries = secondaryIds.map((id) => byId.get(id)!);

    // Validate field resolutions against the current values of the selected records.
    const resolutionsInput = body.resolutions && typeof body.resolutions === "object" && !Array.isArray(body.resolutions)
      ? (body.resolutions as Record<string, unknown>)
      : {};
    const allowed = new Set<string>(VEHICLE_MERGE_FIELDS);
    const conflicts: Array<{ field: string; values: Array<{ vehicleId: string; value: unknown }>; chosen: unknown }> = [];
    const updates: Record<string, unknown> = {};
    const reconciled: Array<{ field: string; from: unknown; to: unknown }> = [];
    const allRows = [primary, ...secondaries];
    for (const field of VEHICLE_MERGE_FIELDS) {
      const values = allRows.map((row) => ({ vehicleId: row.id, value: row[field] ?? null }));
      const distinct = new Set(values.map((entry) => String(entry.value ?? "")));
      if (distinct.size <= 1) continue;
      conflicts.push({ field, values, chosen: primary[field] ?? null });
      if (Object.prototype.hasOwnProperty.call(resolutionsInput, field)) {
        if (!allowed.has(field)) throw new ApiError(400, `Field ${field} cannot be reconciled.`);
        const chosenRaw = resolutionsInput[field];
        const match = values.find((entry) => String(entry.value ?? "") === String(chosenRaw ?? ""));
        if (!match) {
          throw new ApiError(400, `The selected value for ${field} must come from one of the compared vehicle records.`);
        }
        let chosen: unknown = match.value;
        if (field === "year") chosen = Number(match.value);
        if (field === "dealership_location" || field === "dealership_location_id") {
          const dealerName = field === "dealership_location" ? match.value : byId.get(match.vehicleId)?.dealership_location ?? null;
          const dealerId = field === "dealership_location_id" ? match.value : byId.get(match.vehicleId)?.dealership_location_id ?? null;
          updates.dealership_location = dealerName;
          updates.dealership_location_id = dealerId;
          updates[field] = chosen;
        } else {
          updates[field] = chosen;
        }
        conflicts[conflicts.length - 1].chosen = chosen;
        if (String(chosen ?? "") !== String(primary[field] ?? "")) {
          reconciled.push({ field, from: primary[field] ?? null, to: chosen });
        }
      }
    }
    // Preserve secondary notes when the primary has none.
    if (!primary.notes) {
      const noteSource = secondaries.find((row) => typeof row.notes === "string" && row.notes.trim());
      if (noteSource && !Object.prototype.hasOwnProperty.call(updates, "notes")) {
        updates.notes = noteSource.notes;
        reconciled.push({ field: "notes", from: null, to: noteSource.notes });
        const conflict = conflicts.find((entry) => entry.field === "notes");
        if (conflict) conflict.chosen = noteSource.notes;
      }
    }
    // Keep location identifiers in sync if only the display name was resolved.
    if (Object.prototype.hasOwnProperty.call(updates, "dealership_location") && !Object.prototype.hasOwnProperty.call(updates, "dealership_location_id")) {
      const chosenName = updates.dealership_location;
      const source = allRows.find((row) => String(row.dealership_location ?? "") === String(chosenName ?? ""));
      updates.dealership_location_id = source?.dealership_location_id ?? null;
    }

    const primarySnapshot = { ...primary };
    const secondarySnapshots = secondaries.map((row) => ({ ...row }));
    const mergeRows = await client.query<{ id: string }>(
      `INSERT INTO vehicle_merges
         (primary_vehicle_id, secondary_vehicle_ids, primary_snapshot, secondary_snapshots,
          fields_reconciled, conflicts_resolved, performed_by, performed_by_name, performed_by_email)
       VALUES ($1, $2::uuid[], $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8, $9)
       RETURNING id`,
      [
        primaryId,
        secondaryIds,
        JSON.stringify(primarySnapshot),
        JSON.stringify(secondarySnapshots),
        JSON.stringify(reconciled),
        JSON.stringify(conflicts),
        actor.id,
        actor.name,
        actor.email,
      ],
    );
    const mergeId = mergeRows.rows[0].id;

    if (Object.keys(updates).length > 0) {
      const cols = Object.keys(updates).filter((key) => vehicleSnapshotFields().includes(key));
      if (cols.length > 0) {
        const sets = cols.map((col, index) => `"${col}" = $${index + 2}`);
        await client.query(
          `UPDATE vehicles SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
          [primaryId, ...cols.map((col) => updates[col])],
        );
      }
    }

    const movedCounts: Record<string, number> = {};
    const moved: MovedInput[] = [];
    const track = (entry: MovedInput) => {
      moved.push(entry);
      movedCounts[entry.table] = (movedCounts[entry.table] ?? 0) + 1;
    };

    const primaryTitleRecord = await client.query<{ id: string }>(
      "SELECT id FROM title_records WHERE vehicle_id = $1 ORDER BY created_at ASC LIMIT 1",
      [primaryId],
    );
    const primaryTitleRecordId = primaryTitleRecord.rows[0]?.id ?? null;

    const fkColumns = await getVehicleFkColumns(client);
    const handledFkTables = new Set([
      "vehicles", "title_records", "customer_vehicles", "title_document_overrides",
      "title_submission_batch_items", "deals",
    ]);

    for (const secondary of secondaries) {
      const secondaryId = secondary.id;
      const secondaryLabel = label(secondary);
      const secondaryTitleRecord = await client.query<{ id: string }>(
        "SELECT id FROM title_records WHERE vehicle_id = $1 ORDER BY created_at ASC LIMIT 1",
        [secondaryId],
      );
      const secondaryTitleRecordId = secondaryTitleRecord.rows[0]?.id ?? null;

      // Attachments: vehicle documents move unless an identical stored file already exists on the primary.
      const vehicleAttachments = await client.query<{ id: string; storage_path: string }>(
        "SELECT id, storage_path FROM attachments WHERE entity_type = 'vehicle' AND entity_id = $1",
        [secondaryId],
      );
      for (const attachment of vehicleAttachments.rows) {
        const duplicate = await client.query(
          "SELECT 1 FROM attachments WHERE entity_type = 'vehicle' AND entity_id = $1 AND storage_path = $2 LIMIT 1",
          [primaryId, attachment.storage_path],
        );
        if (duplicate.rows.length > 0) continue;
        await client.query("UPDATE attachments SET entity_id = $2 WHERE id = $1", [attachment.id, primaryId]);
        track({ table: "attachments", column: "entity_id", recordId: attachment.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
      }
      if (secondaryTitleRecordId && primaryTitleRecordId) {
        const titleAttachments = await client.query<{ id: string; storage_path: string }>(
          "SELECT id, storage_path FROM attachments WHERE entity_type = 'title_record' AND entity_id = $1",
          [secondaryTitleRecordId],
        );
        for (const attachment of titleAttachments.rows) {
          const duplicate = await client.query(
            "SELECT 1 FROM attachments WHERE entity_type = 'title_record' AND entity_id = $1 AND storage_path = $2 LIMIT 1",
            [primaryTitleRecordId, attachment.storage_path],
          );
          if (duplicate.rows.length > 0) continue;
          await client.query("UPDATE attachments SET entity_id = $2 WHERE id = $1", [attachment.id, primaryTitleRecordId]);
          track({ table: "attachments", column: "entity_id", recordId: attachment.id, originalValue: secondaryTitleRecordId, newValue: primaryTitleRecordId, originalVehicleId: secondaryId, newVehicleId: primaryId });
        }
      }

      // Duplicate customer associations stay with the secondary so no association is lost.
      const customerLinks = await client.query<{ id: string }>(
        `UPDATE customer_vehicles cv SET vehicle_id = $1
          WHERE cv.vehicle_id = $2
            AND NOT EXISTS (SELECT 1 FROM customer_vehicles p WHERE p.vehicle_id = $1 AND p.customer_id = cv.customer_id)
          RETURNING cv.id`,
        [primaryId, secondaryId],
      );
      for (const row of customerLinks.rows) {
        track({ table: "customer_vehicles", column: "vehicle_id", recordId: row.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
      }

      const overrides = await client.query<{ id: string }>(
        `UPDATE title_document_overrides o SET vehicle_id = $1
          WHERE o.vehicle_id = $2
            AND NOT EXISTS (SELECT 1 FROM title_document_overrides p WHERE p.vehicle_id = $1 AND p.requirement_id = o.requirement_id)
          RETURNING o.id`,
        [primaryId, secondaryId],
      );
      for (const row of overrides.rows) {
        track({ table: "title_document_overrides", column: "vehicle_id", recordId: row.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
      }

      const batchItems = await client.query<{ id: string }>(
        `UPDATE title_submission_batch_items b SET vehicle_id = $1
          WHERE b.vehicle_id = $2
            AND NOT EXISTS (SELECT 1 FROM title_submission_batch_items p WHERE p.vehicle_id = $1 AND p.batch_id = b.batch_id)
          RETURNING b.id`,
        [primaryId, secondaryId],
      );
      for (const row of batchItems.rows) {
        track({ table: "title_submission_batch_items", column: "vehicle_id", recordId: row.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
      }

      // Deal records: move the secondary vehicle's deal rows to the primary.
      // Never create or keep two deals with the same number on one vehicle; a
      // duplicate-number conflict is left untouched for human review.
      const secondaryDeals = await client.query<{ id: string; deal_number: string }>(
        "SELECT id, deal_number FROM deals WHERE vehicle_id = $1 FOR UPDATE",
        [secondaryId],
      );
      for (const deal of secondaryDeals.rows) {
        const duplicate = await client.query<{ id: string }>(
          "SELECT id FROM deals WHERE vehicle_id = $1 AND lower(btrim(deal_number)) = lower(btrim($2)) AND id <> $3 LIMIT 1",
          [primaryId, deal.deal_number, deal.id],
        );
        if (duplicate.rows[0]) continue;
        await client.query("UPDATE deals SET vehicle_id = $2, updated_at = now() WHERE id = $1", [deal.id, primaryId]);
        track({ table: "deals", column: "vehicle_id", recordId: deal.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
      }
      const primaryDealLink = await client.query<{ deal_id: string | null }>(
        "SELECT deal_id FROM vehicles WHERE id = $1",
        [primaryId],
      );
      if (!primaryDealLink.rows[0]?.deal_id && secondary.deal_id) {
        const moved = await client.query<{ id: string }>(
          "SELECT id FROM deals WHERE id = $1 AND vehicle_id = $2",
          [secondary.deal_id, primaryId],
        );
        if (moved.rows[0]) {
          await client.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [primaryId, secondary.deal_id]);
          reconciled.push({ field: "deal_id", from: null, to: secondary.deal_id });
        }
      } else if (primaryDealLink.rows[0]?.deal_id) {
        await client.query(
          "UPDATE deals SET vehicle_id = $2 WHERE id = $1 AND vehicle_id IS NULL",
          [primaryDealLink.rows[0].deal_id, primaryId],
        );
      }

      // All other vehicle foreign-key references move to the primary.
      for (const fk of fkColumns) {
        if (handledFkTables.has(fk.table) || fk.table === "attachments") continue;
        const updated = await client.query<{ id: string }>(
          `UPDATE "${fk.table}" SET "${fk.column}" = $1 WHERE "${fk.column}" = $2 RETURNING id`,
          [primaryId, secondaryId],
        );
        for (const row of updated.rows) {
          track({ table: fk.table, column: fk.column, recordId: row.id, originalValue: secondaryId, newValue: primaryId, originalVehicleId: secondaryId, newVehicleId: primaryId });
        }
      }

      await client.query(
        `UPDATE vehicles
            SET deleted_at = COALESCE(deleted_at, now()),
                deleted_by = COALESCE(deleted_by, $2),
                archive_reason = COALESCE(archive_reason, $3),
                merged_into_vehicle_id = $1,
                merged_at = now(),
                merged_by = $2
          WHERE id = $4`,
        [primaryId, actor.id, `Merged into ${label(primary)} (${primaryId})`, secondaryId],
      );
      await insertLifecycleAudit(client, actor, secondaryId, "vehicle.merged", null, {
        mergeId,
        primaryVehicleId: primaryId,
        secondaryVehicleId: secondaryId,
        secondaryVehicle: secondaryLabel,
        secondaryVin: secondary.vin,
        primaryVehicle: label(primary),
        primaryVin: primary.vin,
      });
    }

    for (const entry of moved) {
      await client.query(
        `INSERT INTO vehicle_merge_moved_records
           (merge_id, table_name, column_name, record_id, record_key, original_value, new_value, original_vehicle_id, moved_to_vehicle_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
        [
          mergeId,
          entry.table,
          entry.column ?? "vehicle_id",
          entry.recordId ?? null,
          entry.recordKey ? JSON.stringify(entry.recordKey) : null,
          entry.originalValue,
          entry.newValue,
          entry.originalVehicleId,
          entry.newVehicleId,
        ],
      );
    }

    await client.query(
      "UPDATE vehicle_merges SET moved_record_counts = $2::jsonb, fields_reconciled = $3::jsonb WHERE id = $1",
      [mergeId, JSON.stringify(movedCounts), JSON.stringify(reconciled)],
    );
    await insertLifecycleAudit(client, actor, primaryId, "vehicle.merged", null, {
      mergeId,
      primaryVehicleId: primaryId,
      secondaryVehicleIds: secondaryIds,
      fieldsReconciled: reconciled,
      conflictsResolved: conflicts,
      movedRecordCounts: movedCounts,
    });
    return { ok: true as const, mergeId, primaryId, secondaryIds, movedCounts };
  });
}

export async function reverseVehicleMerge(
  actor: SessionUser,
  mergeId: string,
  options: { reason?: unknown; confirm?: unknown; confirmText?: unknown } = {},
): Promise<{ ok: true; mergeId: string; restoredSecondaryIds: string[]; message: string }> {
  if (!isMasterAdminRole(actor.role)) {
    throw new ApiError(403, "Merge history review and reversal are restricted to Master Admin.");
  }
  if (!isUuid(mergeId)) throw new ApiError(400, "Select a valid merge record.");
  const reason = typeof options.reason === "string" ? options.reason.trim().slice(0, 1000) : "";
  if (reason.length < 5) throw new ApiError(400, "Enter a documented reason for reversing this merge.", { reason: "Enter at least 5 characters." });
  if (options.confirm !== true || options.confirmText !== "REVERSE") {
    throw new ApiError(400, "Type REVERSE and confirm the reversal before continuing.");
  }
  return withTransaction(async (client) => {
    const mergeRes = await client.query<{
      id: string; primary_vehicle_id: string; secondary_vehicle_ids: string[];
      primary_snapshot: Record<string, unknown>; secondary_snapshots: Array<Record<string, unknown>>;
      performed_at: string; status: string;
    }>(
      "SELECT * FROM vehicle_merges WHERE id = $1 FOR UPDATE",
      [mergeId],
    );
    const merge = mergeRes.rows[0];
    if (!merge) throw new ApiError(404, "Merge record not found.");
    if (merge.status !== "completed") throw new ApiError(409, "This merge has already been reversed.");

    const primaryRes = await client.query<Record<string, unknown> & { id: string; updated_at: string; deleted_at: unknown }>(
      "SELECT * FROM vehicles WHERE id = $1 FOR UPDATE",
      [merge.primary_vehicle_id],
    );
    const primary = primaryRes.rows[0];
    if (!primary) throw new ApiError(409, "The primary vehicle record no longer exists. Manual administrative review is required.");
    if (primary.deleted_at) throw new ApiError(409, "The primary vehicle is archived. Restore it before reviewing this merge reversal.");

    const secondaryRows = await client.query<{ id: string; merged_into_vehicle_id: string | null; deleted_at: unknown }>(
      "SELECT id, merged_into_vehicle_id, deleted_at FROM vehicles WHERE id = ANY($1::uuid[]) FOR UPDATE",
      [merge.secondary_vehicle_ids],
    );
    if (secondaryRows.rows.length !== merge.secondary_vehicle_ids.length) {
      throw new ApiError(409, "A secondary vehicle record no longer exists. Manual administrative review is required.");
    }
    for (const row of secondaryRows.rows) {
      if (!row.deleted_at || row.merged_into_vehicle_id !== merge.primary_vehicle_id) {
        throw new ApiError(409, "A secondary vehicle is no longer in the archived state created by this merge. Manual administrative review is required.");
      }
    }

    // If new activity happened on the primary after the merge, automatic reversal is unsafe.
    const activityRes = await client.query<{ c: number }>(
      `SELECT (
         (SELECT COUNT(*)::int FROM title_transactions WHERE vehicle_id = $1 AND created_at > $2) +
         (SELECT COUNT(*)::int FROM expenses WHERE vehicle_id = $1 AND created_at > $2) +
         (SELECT COUNT(*)::int FROM attachments WHERE entity_type = 'vehicle' AND entity_id = $1 AND created_at > $2) +
         (SELECT COUNT(*)::int FROM title_movements WHERE vehicle_id = $1 AND created_at > $2) +
         (SELECT COUNT(*)::int FROM customer_vehicles WHERE vehicle_id = $1 AND created_at > $2) +
         (SELECT COUNT(*)::int FROM deals WHERE vehicle_id = $1 AND created_at > $2)
       ) AS c`,
      [merge.primary_vehicle_id, merge.performed_at],
    );
    const updatedAfter = new Date(primary.updated_at).getTime() > new Date(merge.performed_at).getTime() + 1500;
    if ((activityRes.rows[0]?.c ?? 0) > 0 || updatedAfter) {
      throw new ApiError(
        409,
        "New activity or edits exist on the primary vehicle after this merge. A safe automatic reversal is not possible. Manual administrative review is required.",
        undefined,
        { code: "merge_reversal_review_required" },
      );
    }

    const moved = await client.query<{
      id: string; table_name: string; column_name: string; record_id: string | null;
      record_key: Record<string, unknown> | null; original_value: string; new_value: string;
      original_vehicle_id: string; moved_to_vehicle_id: string;
    }>(
      "SELECT * FROM vehicle_merge_moved_records WHERE merge_id = $1 ORDER BY id",
      [mergeId],
    );
    for (const entry of moved.rows) {
      const table = entry.table_name.replace(/[^a-z0-9_]/gi, "");
      const column = entry.column_name.replace(/[^a-z0-9_]/gi, "");
      if (!table || !column || !entry.record_id) continue;
      await client.query(
        `UPDATE "${table}" SET "${column}" = $1 WHERE id = $2 AND "${column}" = $3`,
        [entry.original_value, entry.record_id, entry.new_value],
      );
    }
    // Restore the primary's original field values from the snapshot.
    const snapshot = merge.primary_snapshot ?? {};
    const restoreCols = ["vin", "year", "make", "model", "trim", "body_style", "exterior_color", "deal_number", "deal_id",
      "customer_id", "dealership_location", "dealership_location_id", "vehicle_location", "status", "notes"];
    const sets = restoreCols.map((col, index) => `"${col}" = $${index + 2}`).filter((clause, index) => snapshot[restoreCols[index]] !== undefined);
    const values = restoreCols.filter((col) => snapshot[col] !== undefined).map((col) => snapshot[col] ?? null);
    if (sets.length > 0) {
      await client.query(
        `UPDATE vehicles SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
        [merge.primary_vehicle_id, ...values],
      );
    } else {
      await client.query("UPDATE vehicles SET updated_at = now() WHERE id = $1", [merge.primary_vehicle_id]);
    }

    for (const secondary of secondaryRows.rows) {
      await client.query(
        `UPDATE vehicles
            SET deleted_at = NULL, deleted_by = NULL, archive_reason = NULL,
                merged_into_vehicle_id = NULL, merged_at = NULL, merged_by = NULL,
                duplicate_exception_reason = COALESCE(duplicate_exception_reason, $3),
                duplicate_exception_by = COALESCE(duplicate_exception_by, $4),
                duplicate_exception_at = COALESCE(duplicate_exception_at, now())
          WHERE id = $1 AND merged_into_vehicle_id = $2`,
        [secondary.id, merge.primary_vehicle_id, `Restored from reversed merge ${mergeId}. ${reason}`.slice(0, 500), actor.id],
      );
      await insertLifecycleAudit(client, actor, secondary.id, "vehicle.merge_reversed_restore", reason, {
        mergeId,
        primaryVehicleId: merge.primary_vehicle_id,
        restoredVehicleId: secondary.id,
      });
    }
    await client.query(
      `UPDATE vehicle_merges
          SET status = 'reversed', reversed_at = now(), reversed_by = $2, reversed_by_name = $3, reversal_reason = $4
        WHERE id = $1`,
      [mergeId, actor.id, actor.name, reason],
    );
    await insertLifecycleAudit(client, actor, merge.primary_vehicle_id, "vehicle.merge_reversed", reason, {
      mergeId,
      primaryVehicleId: merge.primary_vehicle_id,
      restoredSecondaryIds: secondaryRows.rows.map((row) => row.id),
      movedRecordsRestored: moved.rows.length,
    });
    return {
      ok: true as const,
      mergeId,
      restoredSecondaryIds: secondaryRows.rows.map((row) => row.id),
      message: "Merge reversed. Original vehicle records and their relationships were restored.",
    };
  });
}

export async function listVehicleMerges(): Promise<VehicleMergeRecord[]> {
  const rows = await query<{
    id: string; primary_vehicle_id: string; secondary_vehicle_ids: string[];
    primary_snapshot: Record<string, unknown>; secondary_snapshots: Array<Record<string, unknown>>;
    fields_reconciled: VehicleMergeRecord["fields_reconciled"];
    conflicts_resolved: VehicleMergeRecord["conflicts_resolved"];
    moved_record_counts: Record<string, number>;
    performed_by: string | null; performed_by_name: string | null; performed_by_email: string | null;
    performed_at: string; status: "completed" | "reversed"; reversed_at: string | null;
    reversed_by_name: string | null; reversal_reason: string | null;
  }>(
    `SELECT m.*, u.name AS reversed_by_name
       FROM vehicle_merges m
       LEFT JOIN users u ON u.id = m.reversed_by
      ORDER BY m.performed_at DESC
      LIMIT 100`,
  );
  return rows.map((row) => {
    const primary = row.primary_snapshot ?? {};
    const secondaries = row.secondary_snapshots ?? [];
    return {
      ...row,
      performed_at: asIso(row.performed_at)!,
      reversed_at: asIso(row.reversed_at),
      primary_label: label({
        year: Number(primary.year ?? 0),
        make: String(primary.make ?? ""),
        model: String(primary.model ?? ""),
        trim: primary.trim ? String(primary.trim) : null,
      }),
      primary_vin: String(primary.vin ?? ""),
      secondary_labels: secondaries.map((snapshot) => ({
        id: String(snapshot.id ?? ""),
        label: label({
          year: Number(snapshot.year ?? 0),
          make: String(snapshot.make ?? ""),
          model: String(snapshot.model ?? ""),
          trim: snapshot.trim ? String(snapshot.trim) : null,
        }),
        vin: String(snapshot.vin ?? ""),
      })),
    };
  });
}

export async function listArchivedVehicles(input: {
  search?: string;
  access: AccessContext;
  locationScope?: LocationScope;
  page?: number;
}): Promise<{
  vehicles: Array<{
    id: string; vin: string; year: number; make: string; model: string; trim: string | null;
    deal_number: string | null; dealership_location: string | null; vehicle_location: string | null;
    customer_name: string | null; status: string; deleted_at: string; deleted_by_name: string | null;
    archive_reason: string | null; merged_into_vehicle_id: string | null; merged_into_label: string | null;
    duplicate_exception_reason: string | null; title_transactions: number; documents: number; expenses: number;
  }>;
  total: number;
  page: number;
  totalPages: number;
}> {
  const search = (input.search ?? "").trim().slice(0, 100);
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const pageSize = 25;
  const params: unknown[] = [];
  let where = "v.deleted_at IS NOT NULL";
  if (search) {
    params.push(`%${search}%`);
    where += ` AND (v.vin ILIKE $${params.length}
      OR regexp_replace(upper(v.vin), '[^A-Z0-9]', '', 'g') ILIKE regexp_replace(upper($${params.length}), '[^A-Z0-9]', '', 'g')
      OR concat_ws(' ', v.year, v.make, v.model, v.trim) ILIKE $${params.length}
      OR COALESCE(v.deal_number, '') ILIKE $${params.length}
      OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $${params.length}
      OR COALESCE(v.dealership_location, '') ILIKE $${params.length})`;
  }
  const scope = input.locationScope
    ? (() => {
        const clause = locationScopeClause("v.dealership_location_id", input.locationScope!, params.length + 1);
        params.push(...clause.params);
        return clause.sql;
      })()
    : (() => {
        const clause = scopeSql("v", input.access, params.length + 1);
        params.push(...clause.params);
        return clause.sql;
      })();
  const countRows = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id
      WHERE ${where} AND ${scope}`,
    params,
  );
  const total = countRows[0]?.total ?? 0;
  const limitIndex = params.length + 1;
  const offsetIndex = params.length + 2;
  const rows = await query<{
    id: string; vin: string; year: number; make: string; model: string; trim: string | null;
    deal_number: string | null; dealership_location: string | null; vehicle_location: string | null;
    customer_name: string | null; status: string; deleted_at: unknown; deleted_by_name: string | null;
    archive_reason: string | null; merged_into_vehicle_id: string | null; merged_into_label: string | null;
    duplicate_exception_reason: string | null; title_transactions: number; documents: number; expenses: number;
  }>(
    `SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.deal_number, v.dealership_location, v.vehicle_location,
            v.status, v.deleted_at, v.archive_reason, v.merged_into_vehicle_id, v.duplicate_exception_reason,
            u.name AS deleted_by_name,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            NULLIF(trim(concat_ws(' ', mv.year, mv.make, mv.model, mv.trim)), '') AS merged_into_label,
            (SELECT COUNT(*)::int FROM title_transactions tx WHERE tx.vehicle_id = v.id) AS title_transactions,
            (SELECT COUNT(*)::int FROM attachments a
              WHERE (a.entity_type = 'vehicle' AND a.entity_id = v.id)
                 OR (a.entity_type = 'title_record' AND a.entity_id IN (SELECT id FROM title_records WHERE vehicle_id = v.id))
                 OR (a.entity_type = 'title_transaction' AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = v.id))) AS documents,
            (SELECT COUNT(*)::int FROM expenses e WHERE e.vehicle_id = v.id) AS expenses
       FROM vehicles v
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN users u ON u.id = v.deleted_by
       LEFT JOIN vehicles mv ON mv.id = v.merged_into_vehicle_id
      WHERE ${where} AND ${scope}
      ORDER BY v.deleted_at DESC
      LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return {
    vehicles: rows.map((row) => ({ ...row, deleted_at: asIso(row.deleted_at)! })),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function createDuplicateVinExceptionCheck(actor: SessionUser): Promise<boolean> {
  return actor.role === "manager" || isAdminRole(actor.role);
}
