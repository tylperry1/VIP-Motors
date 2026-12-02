import { query } from "../db";
import { providers } from "./providers";
import type {
  CandidateEvent,
  ProviderStatus,
  RegistrationConflict,
  RegistrationEvent,
  RegistrationLookupRecord,
  RegistrationRecordStatus,
  RegistrationSourceType,
  RegistrationVerification,
} from "./types";

export type EventFilters = { state?: string; from?: string; to?: string };

export type ManualEventInput = {
  stateCode: string;
  registrationDate: string | null;
  expirationDate: string | null;
  plateNumber: string | null;
  plateType: string | null;
  plateYear: number | null;
  registrationType: string | null;
  recordStatus: RegistrationRecordStatus;
  reference: string | null;
};

const EVENT_SELECT = `
  SELECT e.*, p.display_name AS provider_label, u.name AS created_by_name
    FROM registration_events e
    LEFT JOIN registration_providers p ON p.code = e.provider_code
    LEFT JOIN users u ON u.id = e.created_by
`;

export async function listEvents(vehicleId: string, filters: EventFilters = {}): Promise<RegistrationEvent[]> {
  const state = (filters.state ?? "").toUpperCase().slice(0, 2);
  return query<RegistrationEvent>(
    `${EVENT_SELECT}
      WHERE e.vehicle_id = $1
        AND ($2 = '' OR e.state_code = $2)
        AND ($3::date IS NULL OR e.registration_date >= $3::date)
        AND ($4::date IS NULL OR e.registration_date <= $4::date)
      ORDER BY e.registration_date DESC NULLS LAST, e.retrieved_at DESC`,
    [vehicleId, state, filters.from || null, filters.to || null],
  );
}

export async function latestEvent(events: RegistrationEvent[]): Promise<RegistrationEvent | null> {
  if (events.length === 0) return null;
  const sorted = [...events].sort((a, b) => {
    const aDate = a.registration_date ?? "";
    const bDate = b.registration_date ?? "";
    if (aDate !== bDate) return bDate.localeCompare(aDate);
    return new Date(b.retrieved_at).getTime() - new Date(a.retrieved_at).getTime();
  });
  return sorted[0];
}

/**
 * Flags events that describe the same registration date but disagree on plate or
 * state. Nothing is overwritten: the events stay separate and are surfaced for
 * staff review.
 */
export function findConflicts(events: RegistrationEvent[]): RegistrationConflict[] {
  const groups = new Map<string, RegistrationEvent[]>();
  for (const event of events) {
    if (!event.registration_date) continue;
    const key = event.registration_date;
    const bucket = groups.get(key) ?? [];
    bucket.push(event);
    groups.set(key, bucket);
  }

  const conflicts: RegistrationConflict[] = [];
  for (const [key, bucket] of groups) {
    if (bucket.length < 2) continue;
    const states = new Set(bucket.map((event) => event.state_code));
    const plates = new Set(bucket.map((event) => event.plate_number).filter((plate): plate is string => Boolean(plate)));
    if (states.size <= 1 && plates.size <= 1) continue;
    const details: string[] = [];
    if (states.size > 1) details.push(`states ${[...states].join(" / ")}`);
    if (plates.size > 1) details.push(`plates ${[...plates].join(" / ")}`);
    conflicts.push({
      key,
      eventIds: bucket.map((event) => event.id),
      detail: `Records disagree on ${details.join(" and ")} for ${key}.`,
    });
  }
  return conflicts;
}

/** Inserts provider records without ever overwriting existing history. */
export async function saveEvents(
  vehicleId: string,
  providerCode: string,
  events: CandidateEvent[],
  userId: string | null,
): Promise<RegistrationEvent[]> {
  const inserted: RegistrationEvent[] = [];
  for (const event of events) {
    const rows = await query<RegistrationEvent>(
      `INSERT INTO registration_events
         (vehicle_id, state_code, registration_date, expiration_date, plate_number, plate_type, plate_year,
          registration_type, record_status, source_type, provider_code, verification_status, verification_date,
          source_reference, raw_summary, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CURRENT_DATE,$13,$14,$15)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        vehicleId,
        event.stateCode,
        event.registrationDate,
        event.expirationDate,
        event.plateNumber,
        event.plateType,
        event.plateYear,
        event.registrationType,
        event.recordStatus,
        event.sourceType,
        providerCode,
        event.verificationStatus,
        event.sourceReference,
        event.rawSummary ? JSON.stringify(event.rawSummary) : null,
        userId,
      ],
    );
    if (rows[0]) inserted.push(rows[0]);
  }
  return inserted;
}

export async function getEvent(id: string): Promise<RegistrationEvent | null> {
  const rows = await query<RegistrationEvent>(`${EVENT_SELECT} WHERE e.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function createManualEvent(
  vehicleId: string,
  input: ManualEventInput,
  userId: string,
): Promise<RegistrationEvent> {
  const rows = await query<RegistrationEvent>(
    `INSERT INTO registration_events
       (vehicle_id, state_code, registration_date, expiration_date, plate_number, plate_type, plate_year,
        registration_type, record_status, source_type, provider_code, verification_status, verification_date,
        source_reference, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'manual','manual','unverified',NULL,$10,$11)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [
      vehicleId,
      input.stateCode,
      input.registrationDate,
      input.expirationDate,
      input.plateNumber,
      input.plateType,
      input.plateYear,
      input.registrationType,
      input.recordStatus,
      input.reference,
      userId,
    ],
  );
  if (rows[0]) return rows[0];
  const existing = await query<RegistrationEvent>(
    `${EVENT_SELECT} WHERE e.vehicle_id = $1 AND e.provider_code = 'manual' AND e.state_code = $2
       AND COALESCE(e.registration_date, DATE '0001-01-01') = COALESCE($3::date, DATE '0001-01-01')
       AND COALESCE(e.plate_number, '') = COALESCE($4, '') LIMIT 1`,
    [vehicleId, input.stateCode, input.registrationDate, input.plateNumber],
  );
  return existing[0];
}

export async function updateManualEvent(
  id: string,
  input: ManualEventInput,
): Promise<RegistrationEvent | null> {
  const rows = await query<RegistrationEvent>(
    `UPDATE registration_events SET
       state_code = $2, registration_date = $3, expiration_date = $4, plate_number = $5,
       plate_type = $6, plate_year = $7, registration_type = $8, record_status = $9,
       source_reference = $10, updated_at = now()
     WHERE id = $1 AND source_type = 'manual'
     RETURNING *`,
    [
      id,
      input.stateCode,
      input.registrationDate,
      input.expirationDate,
      input.plateNumber,
      input.plateType,
      input.plateYear,
      input.registrationType,
      input.recordStatus,
      input.reference,
    ],
  );
  return rows[0] ?? null;
}

export async function deleteManualEvent(id: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    "DELETE FROM registration_events WHERE id = $1 AND source_type = 'manual' RETURNING id",
    [id],
  );
  return rows.length > 0;
}

export async function recordLookup(entry: {
  vehicleId: string | null;
  vin: string | null;
  plateNumber: string | null;
  providerCode: string;
  outcome: "success" | "no_records" | "not_configured" | "error";
  httpStatus?: number | null;
  durationMs?: number | null;
  message: string | null;
  recordsFound: number;
  requestedBy: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO registration_lookups
       (vehicle_id, vin, plate_number, provider_code, outcome, http_status, duration_ms, message, records_found, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      entry.vehicleId,
      entry.vin,
      entry.plateNumber,
      entry.providerCode,
      entry.outcome,
      entry.httpStatus ?? null,
      entry.durationMs ?? null,
      entry.message,
      entry.recordsFound,
      entry.requestedBy,
    ],
  );
}

export async function listLookupsForVehicle(
  vehicleId: string,
  limit = 10,
): Promise<RegistrationLookupRecord[]> {
  return query<RegistrationLookupRecord>(
    `SELECT l.*, u.name AS requested_by_name
       FROM registration_lookups l
       LEFT JOIN users u ON u.id = l.requested_by
      WHERE l.vehicle_id = $1
      ORDER BY l.requested_at DESC
      LIMIT $2`,
    [vehicleId, limit],
  );
}

export async function providerStatuses(): Promise<ProviderStatus[]> {
  const rows = await query<{
    code: string;
    display_name: string;
    kind: "state" | "commercial" | "nmvtis";
    state_code: string | null;
    is_enabled: boolean;
    last_status: string;
    last_status_message: string | null;
    last_checked_at: string | null;
    supports_plate_search: boolean;
    supports_history: boolean;
  }>(
    `SELECT code, display_name, kind, state_code, is_enabled, last_status, last_status_message,
            last_checked_at, supports_plate_search, supports_history
       FROM registration_providers
      ORDER BY kind, display_name`,
  );

  return rows.map((row) => {
    const adapter = providers.find((provider) => provider.code === row.code);
    const config = adapter?.describeConfiguration() ?? { configured: false, missingEnv: [], env: [] };
    return {
      code: row.code,
      label: row.display_name,
      kind: row.kind,
      stateCode: row.state_code,
      enabled: row.is_enabled,
      configured: config.configured,
      missingEnv: config.missingEnv,
      supportsPlateSearch: row.supports_plate_search,
      supportsHistory: row.supports_history,
      titleHistory: row.kind === "nmvtis",
      lastStatus: row.last_status,
      lastStatusMessage: row.last_status_message,
      lastCheckedAt: row.last_checked_at,
    };
  });
}

export async function markProviderStatus(
  code: string,
  status: "unknown" | "configured" | "not_configured" | "error",
  message: string | null,
): Promise<void> {
  await query(
    `UPDATE registration_providers
        SET last_status = $2, last_status_message = $3, last_checked_at = now()
      WHERE code = $1`,
    [code, status, message],
  );
}

export async function lookupStats(): Promise<{
  totals: { provider_code: string; outcome: string; count: number }[];
  lastRun: string | null;
  failed: number;
}> {
  const [totals, lastRun, failed] = await Promise.all([
    query<{ provider_code: string; outcome: string; count: number }>(
      `SELECT provider_code, outcome, COUNT(*)::int AS count
         FROM registration_lookups
        GROUP BY provider_code, outcome
        ORDER BY provider_code`,
    ),
    query<{ last: string | null }>("SELECT MAX(requested_at)::text AS last FROM registration_lookups"),
    query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM registration_lookups WHERE outcome = 'error'",
    ),
  ]);
  return { totals, lastRun: lastRun[0]?.last ?? null, failed: failed[0]?.count ?? 0 };
}

export async function recentLookups(limit = 50): Promise<RegistrationLookupRecord[]> {
  return query<RegistrationLookupRecord>(
    `SELECT l.*, u.name AS requested_by_name
       FROM registration_lookups l
       LEFT JOIN users u ON u.id = l.requested_by
      ORDER BY l.requested_at DESC
      LIMIT $1`,
    [limit],
  );
}

export function isManualSource(source: RegistrationSourceType): boolean {
  return source === "manual";
}

export function verificationLabel(status: RegistrationVerification): string {
  if (status === "verified") return "Verified";
  if (status === "conflict") return "Conflict";
  return "Unverified";
}
