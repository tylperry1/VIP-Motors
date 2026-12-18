import type { PoolClient } from "pg";
import { ApiError } from "./api";
import type { SessionUser } from "./auth";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { loadAccessContext, accessHas } from "./access";
import { BUSINESS_TIMEZONE, zonedDateTimeInputToIso } from "./timezone";
import { isUuid, optionalText, text } from "./validation";

export type TimeEntry = {
  id: string;
  user_id: string;
  user_name: string | null;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  break_started_at?: string | null;
  total_hours: number | null;
  notes: string | null;
  original_clock_in: string;
  original_clock_out: string | null;
  location_id: string | null;
  location_name: string | null;
  location_name_snapshot?: string | null;
  work_date: string;
  created_at: string;
  updated_at: string;
  approved_at?: string | null;
  approved_by?: string | null;
  approved_by_name?: string | null;
  approval_note?: string | null;
};

/** True when the user may work on another employee's time entries. */
export async function canManageOthersTimesheet(user: { id: string; role: string }, need: "view" | "edit" | "manage" | "export"): Promise<boolean> {
  const access = await loadAccessContext(user);
  if (access.master) return true;
  if (need === "view") return accessHas(access, "timesheets:approve") || accessHas(access, "timesheets:manage");
  if (need === "edit") return accessHas(access, "timesheets:manage");
  if (need === "export") return accessHas(access, "timesheets:approve") || accessHas(access, "timesheets:export");
  return accessHas(access, "timesheets:manage");
}

/** True when this employee's entries are inside the caller's assigned locations. */
export async function canWorkWithEmployeeTimesheet(
  actor: { id: string; role: string },
  targetUserId: string,
  need: "view" | "edit" | "manage" | "export",
): Promise<boolean> {
  if (actor.id === targetUserId) return true;
  const access = await loadAccessContext(actor);
  if (!(await canManageOthersTimesheet(actor, need))) return false;
  if (access.allLocations) return true;
  if (access.locationIds.length === 0) return false;
  // The employee must belong to at least one of the caller's locations.
  const rows = await query<{ ok: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM user_locations WHERE user_id = $1 AND location_id = ANY($2::uuid[])) AS ok",
    [targetUserId, access.locationIds],
  );
  return Boolean(rows[0]?.ok);
}

/** True when the caller can manage the entry's location. */
async function canManageEntryLocation(
  actor: { id: string; role: string },
  locationId: string | null,
  ownerId: string,
): Promise<boolean> {
  if (ownerId === actor.id) return true;
  const access = await loadAccessContext(actor);
  if (!accessHas(access, "timesheets:manage")) return false;
  if (access.allLocations) return true;
  return Boolean(locationId && access.locationIds.includes(locationId));
}

type RawTimeEntry = Omit<TimeEntry, "total_hours" | "break_minutes"> & {
  total_hours: string | number | null;
  break_minutes: number | string;
};

const TIMEZONE = BUSINESS_TIMEZONE;

const SELECT = `
  SELECT e.*, u.name AS user_name,
         COALESCE(e.location_name_snapshot, l.name) AS location_name,
         (e.clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date,
         e.approved_at, e.approved_by, e.approved_by_name, e.approval_note
    FROM time_entries e
    LEFT JOIN users u ON u.id = e.user_id
    LEFT JOIN locations l ON l.id = e.location_id
`;

function normalize(row: RawTimeEntry): TimeEntry {
  return {
    ...row,
    break_minutes: Number(row.break_minutes),
    total_hours: row.total_hours === null || row.total_hours === undefined ? null : Number(row.total_hours),
  };
}

async function completeEntry(row: RawTimeEntry, client?: PoolClient): Promise<TimeEntry> {
  const entry = normalize(row);
  if (!entry.location_id) {
    entry.location_name = null;
    return entry;
  }
  if (entry.location_name) return entry;
  const sql = "SELECT name FROM locations WHERE id = $1 LIMIT 1";
  const found = client
    ? (await client.query<{ name: string }>(sql, [entry.location_id])).rows
    : await query<{ name: string }>(sql, [entry.location_id]);
  entry.location_name = found[0]?.name ?? null;
  return entry;
}

async function resolveTimeEntryLocation(
  raw: unknown,
  existingId: string | null = null,
): Promise<{ id: string; name: string } | null> {
  const id = optionalText(raw);
  if (!id) return null;
  if (!isUuid(id)) {
    throw new ApiError(400, "Select a valid dealership location.", { location_id: "Select a valid dealership location." });
  }
  const rows = await query<{ id: string; name: string; active: boolean; is_dealership: boolean }>(
    "SELECT id, name, active, is_dealership FROM locations WHERE id = $1 LIMIT 1",
    [id],
  );
  const row = rows[0];
  if (!row) {
    throw new ApiError(400, "Selected dealership location not found.", {
      location_id: "Select a dealership location from the directory.",
    });
  }
  if (!row.is_dealership) {
    throw new ApiError(400, "Time tracking uses dealership locations only.", {
      location_id: "Select a dealership location. BMV and other directory entries cannot be used for time tracking.",
    });
  }
  if (!row.active && row.id !== existingId) {
    throw new ApiError(400, "Selected dealership location is inactive.", {
      location_id: "Select an active dealership location.",
    });
  }
  return { id: row.id, name: row.name };
}

export function computeTotalHours(clockIn: string, clockOut: string | null, breakMinutes: number): number | null {
  if (!clockOut) return null;
  const start = new Date(clockIn).getTime();
  const end = new Date(clockOut).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  const hours = (end - start) / 3_600_000 - breakMinutes / 60;
  return Math.round(Math.max(0, hours) * 100) / 100;
}

export async function getActiveEntry(userId: string): Promise<TimeEntry | null> {
  const rows = await query<RawTimeEntry>(
    `${SELECT} WHERE e.user_id = $1 AND e.clock_out IS NULL AND e.deleted_at IS NULL ORDER BY e.clock_in DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ? normalize(rows[0]) : null;
}

export async function listEntries(params: {
  userId: string;
  from?: string;
  to?: string;
  locationScope?: LocationScope;
  approvedOnly?: boolean;
}): Promise<TimeEntry[]> {
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : null;
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : null;
  const queryParams: unknown[] = [params.userId, from, to];
  let scopeClause = "";
  queryParams.push(Boolean(params.approvedOnly));
  const approvedClause = `AND ($4 = false OR e.approved_at IS NOT NULL)`;
  if (params.locationScope) {
    const scope = locationScopeClause("e.location_id", params.locationScope, queryParams.length + 1);
    queryParams.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  const rows = await query<RawTimeEntry>(
    `${SELECT}
      WHERE e.user_id = $1
        AND e.deleted_at IS NULL
        ${approvedClause}
        AND ($2::date IS NULL OR (e.clock_in AT TIME ZONE '${TIMEZONE}')::date >= $2::date)
        AND ($3::date IS NULL OR (e.clock_in AT TIME ZONE '${TIMEZONE}')::date <= $3::date)
        ${scopeClause}
      ORDER BY e.clock_in DESC
      LIMIT 1000`,
    queryParams,
  );
  return rows.map(normalize);
}

export type TimeSummary = {
  today: number;
  week: number;
  month: number;
  range: number;
  activeCount: number;
};

export async function getTimesheetSummary(params: {
  userId: string;
  from?: string;
  to?: string;
  locationScope?: LocationScope;
}): Promise<TimeSummary> {
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : null;
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : null;
  const queryParams: unknown[] = [params.userId, from, to];
  let scopeClause = "";
  if (params.locationScope) {
    const scope = locationScopeClause("e.location_id", params.locationScope, queryParams.length + 1);
    queryParams.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  const rows = await query<TimeSummary>(
    `WITH e AS (
       SELECT e.*,
              COALESCE(
                e.total_hours,
                GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(e.clock_out, now()) - e.clock_in)) / 3600.0
                            - e.break_minutes / 60.0)
              ) AS hours,
              (e.clock_in AT TIME ZONE '${TIMEZONE}')::date AS work_date
         FROM time_entries e
        WHERE e.user_id = $1 AND e.deleted_at IS NULL ${scopeClause}
     )
     SELECT
       COALESCE(SUM(hours) FILTER (WHERE work_date = (now() AT TIME ZONE '${TIMEZONE}')::date), 0)::float AS today,
       COALESCE(SUM(hours) FILTER (
         WHERE work_date >= date_trunc('week', now() AT TIME ZONE '${TIMEZONE}')::date
           AND work_date <= (now() AT TIME ZONE '${TIMEZONE}')::date
       ), 0)::float AS week,
       COALESCE(SUM(hours) FILTER (
         WHERE date_trunc('month', work_date) = date_trunc('month', now() AT TIME ZONE '${TIMEZONE}')::date
       ), 0)::float AS month,
       COALESCE(SUM(hours) FILTER (
         WHERE ($2::date IS NULL OR work_date >= $2::date)
           AND ($3::date IS NULL OR work_date <= $3::date)
       ), 0)::float AS range,
       COUNT(*) FILTER (WHERE clock_out IS NULL)::int AS "activeCount"
     FROM e`,
    queryParams,
  );
  return rows[0] ?? { today: 0, week: 0, month: 0, range: 0, activeCount: 0 };
}

export async function clockIn(userId: string, notes: string | null, rawLocationId?: unknown): Promise<TimeEntry> {
  const location = await resolveTimeEntryLocation(rawLocationId);
  if (!location) {
    throw new ApiError(400, "Select a dealership location before clocking in.", {
      location_id: "Select a dealership location before clocking in.",
    });
  }
  try {
    return await withTransaction(async (client) => {
      const active = await client.query<{ id: string }>(
        "SELECT id FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL LIMIT 1",
        [userId],
      );
      if (active.rows[0]) {
        throw new ApiError(409, "You already have an active clock-in. Clock out before starting another.");
      }
      const inserted = await client.query<RawTimeEntry>(
        `INSERT INTO time_entries (user_id, clock_in, notes, original_clock_in, created_by, location_id, location_name_snapshot)
         VALUES ($1, now(), $2, now(), $1, $3, $4)
         RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
        [userId, notes, location.id, location.name],
      );
      return completeEntry(inserted.rows[0], client);
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "You already have an active clock-in. Clock out before starting another.");
    }
    throw error;
  }
}

export async function clockOut(
  userId: string,
  input: { break_minutes?: unknown; notes?: unknown },
): Promise<TimeEntry> {
  const breakMinutes = Number(input.break_minutes ?? 0);
  if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440) {
    throw new ApiError(400, "Break minutes must be between 0 and 1440.", {
      break_minutes: "Enter break minutes between 0 and 1440.",
    });
  }
  const notes = optionalText(input.notes);
  return withTransaction(async (client) => {
    const active = await client.query<{ id: string; break_minutes: number; break_started_at: string | null }>(
      "SELECT id, break_minutes, break_started_at FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL FOR UPDATE",
      [userId],
    );
    if (!active.rows[0]) {
      throw new ApiError(409, "You are not clocked in.");
    }
    const ongoingBreakMinutes = active.rows[0].break_started_at
      ? Math.max(0, Math.round((Date.now() - new Date(active.rows[0].break_started_at).getTime()) / 60_000))
      : 0;
    const totalBreakMinutes = Math.max(0, Math.round(Number(active.rows[0].break_minutes ?? 0) + breakMinutes + ongoingBreakMinutes));
    if (totalBreakMinutes > 1440) {
      throw new ApiError(400, "Break minutes must be between 0 and 1440.", {
        break_minutes: "Total break time cannot exceed 1440 minutes.",
      });
    }
    const updated = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET clock_out = now(),
              original_clock_out = COALESCE(original_clock_out, now()),
              break_minutes = $2::int,
              break_started_at = NULL,
              total_hours = ROUND(GREATEST(0, EXTRACT(EPOCH FROM (now() - clock_in)) / 3600.0 - $2::numeric / 60.0)::numeric, 2),
              notes = COALESCE($3, notes)
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [active.rows[0].id, totalBreakMinutes, notes],
    );
    return completeEntry(updated.rows[0], client);
  });
}

/** Starts an unpaid break on the employee's active shift. */
export async function startBreak(userId: string): Promise<TimeEntry> {
  return withTransaction(async (client) => {
    const active = await client.query<{ id: string; break_started_at: string | null }>(
      "SELECT id, break_started_at FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL FOR UPDATE",
      [userId],
    );
    if (!active.rows[0]) {
      throw new ApiError(409, "Clock in before starting a break.");
    }
    if (active.rows[0].break_started_at) {
      throw new ApiError(409, "A break is already in progress. End the current break first.");
    }
    const updated = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET break_started_at = now()
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [active.rows[0].id],
    );
    return completeEntry(updated.rows[0], client);
  });
}

/** Ends the active break and adds its minutes to the shift's break total. */
export async function endBreak(userId: string): Promise<TimeEntry> {
  return withTransaction(async (client) => {
    const active = await client.query<{ id: string; break_started_at: string | null }>(
      "SELECT id, break_started_at FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL FOR UPDATE",
      [userId],
    );
    if (!active.rows[0]) {
      throw new ApiError(409, "You are not clocked in.");
    }
    if (!active.rows[0].break_started_at) {
      throw new ApiError(409, "You are not on a break.");
    }
    const minutes = Math.max(0, Math.round((Date.now() - new Date(active.rows[0].break_started_at).getTime()) / 60_000));
    const updated = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET break_minutes = break_minutes + $2::int,
              break_started_at = NULL
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [active.rows[0].id, minutes],
    );
    return completeEntry(updated.rows[0], client);
  });
}

function parseIso(value: unknown, field: string, errors: Record<string, string>): string | null {
  const raw = text(value);
  if (!raw) return null;
  // A datetime-local value has no offset, so interpret it in the business
  // timezone instead of the server's or browser's local timezone.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(raw)) {
    const zoned = zonedDateTimeInputToIso(raw);
    if (!zoned) {
      errors[field] = "Enter a valid date and time.";
      return null;
    }
    return zoned;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    errors[field] = "Enter a valid date and time.";
    return null;
  }
  return parsed.toISOString();
}

function validateShiftLength(
  clockInIso: string | null,
  clockOutIso: string | null,
  breakMinutes: number,
  errors: Record<string, string>,
): void {
  if (!errors.break_minutes && clockInIso && clockOutIso && Number.isFinite(breakMinutes) && breakMinutes >= 0) {
    const shiftMinutes = (new Date(clockOutIso).getTime() - new Date(clockInIso).getTime()) / 60_000;
    if (shiftMinutes > 0 && breakMinutes > shiftMinutes) {
      errors.break_minutes = "Break cannot be longer than the shift.";
    }
  }
}

export async function createManualEntry(
  input: Record<string, unknown>,
  actor: SessionUser,
  targetUserId?: string,
): Promise<string> {
  const errors: Record<string, string> = {};
  const clockInIso = parseIso(input.clock_in, "clock_in", errors);
  const clockOutIso = parseIso(input.clock_out, "clock_out", errors);
  if (!clockInIso) errors.clock_in = errors.clock_in ?? "Start time is required.";
  if (!clockOutIso) errors.clock_out = errors.clock_out ?? "End time is required.";
  if (clockInIso && clockOutIso && new Date(clockOutIso) <= new Date(clockInIso)) {
    errors.clock_out = "End time must be after the start time.";
  }
  const breakMinutes = Number(input.break_minutes ?? 0);
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440) {
    errors.break_minutes = "Break minutes must be a whole number between 0 and 1440.";
  }
  validateShiftLength(clockInIso, clockOutIso, breakMinutes, errors);
  const notes = optionalText(input.notes);
  if (!notes) errors.notes = "Enter notes explaining this manual time entry.";
  else if (notes.length > 2000) errors.notes = "Notes must be 2000 characters or fewer.";
  const location = await resolveTimeEntryLocation(input.location_id);
  if (!location) errors.location_id = "Select a dealership location.";

  const userId = targetUserId ?? actor.id;
  if (userId !== actor.id && !(await canWorkWithEmployeeTimesheet(actor, userId, "edit"))) {
    throw new ApiError(403, "You can only add time entries for yourself.");
  }
  if (userId === actor.id && !(await actorCanCreateOwn(actor))) {
    throw new ApiError(403, "You do not have permission to add time entries.");
  }
  if (!isUuid(userId)) throw new ApiError(400, "Select a user.");

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  const totalHours = computeTotalHours(clockInIso as string, clockOutIso, breakMinutes);

  return withTransaction(async (client) => {
    const target = await client.query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1", [
      userId,
    ]);
    if (!target.rows[0]) throw new ApiError(400, "Selected user not found.");
    const duplicate = await client.query<{ id: string }>(
      `SELECT id FROM time_entries
        WHERE user_id = $1 AND deleted_at IS NULL AND clock_in = $2 AND clock_out IS NOT DISTINCT FROM $3::timestamptz
        LIMIT 1`,
      [userId, clockInIso, clockOutIso],
    );
    if (duplicate.rows[0]) {
      throw new ApiError(409, "An identical time entry already exists for this user.");
    }
    const inserted = await client.query<RawTimeEntry>(
      `INSERT INTO time_entries
         (user_id, clock_in, clock_out, break_minutes, total_hours, notes,
          original_clock_in, original_clock_out, created_by, location_id, location_name_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$2,$3,$7,$8,$9)
       RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [userId, clockInIso, clockOutIso, Math.round(breakMinutes), totalHours, notes, actor.id, location?.id ?? null, location?.name ?? null],
    );
    const entry = { ...normalize(inserted.rows[0]), location_name: location?.name ?? null };
    await client.query(
      `INSERT INTO time_entry_audits
         (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, 'creation', NULL, $6::jsonb)`,
      [
        entry.id,
        userId,
        actor.id,
        actor.name,
        userId === actor.id ? "Manual entry" : "Manual entry added by supervisor",
        JSON.stringify(entry),
      ],
    );
    return entry.id;
  });
}

export async function updateEntry(
  id: string,
  input: Record<string, unknown>,
  actor: SessionUser,
): Promise<TimeEntry> {
  if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");
  // Owners may correct their own entries before submitting a weekly report;
  // managers and administrators may correct any entry.
  const ownerRows = await query<{ user_id: string }>(
    "SELECT user_id FROM time_entries WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
    [id],
  );
  if (!ownerRows[0]) throw new ApiError(404, "Time entry not found.");
  if (ownerRows[0].user_id !== actor.id && !(await canWorkWithEmployeeTimesheet(actor, ownerRows[0].user_id, "edit"))) {
    throw new ApiError(403, "You can only correct your own time entries.");
  }

  const errors: Record<string, string> = {};
  const clockInIso = parseIso(input.clock_in, "clock_in", errors);
  const allowOpen = input.clock_out === null || input.clock_out === "";
  const clockOutIso = allowOpen ? null : parseIso(input.clock_out, "clock_out", errors);
  if (!clockInIso) errors.clock_in = errors.clock_in ?? "Start time is required.";
  if (!allowOpen && !clockOutIso) errors.clock_out = errors.clock_out ?? "End time is required.";
  if (clockInIso && clockOutIso && new Date(clockOutIso) <= new Date(clockInIso)) {
    errors.clock_out = "End time must be after the start time.";
  }
  const breakMinutes = Number(input.break_minutes ?? 0);
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440) {
    errors.break_minutes = "Break minutes must be a whole number between 0 and 1440.";
  }
  validateShiftLength(clockInIso, clockOutIso, breakMinutes, errors);
  const notes = optionalText(input.notes);
  if (notes && notes.length > 2000) errors.notes = "Notes must be 2000 characters or fewer.";
  const reason = text(input.reason);
  if (!reason) errors.reason = "Enter a reason for this correction.";
  else if (reason.length > 500) errors.reason = "Reason must be 500 characters or fewer.";
  const locationProvided = Object.prototype.hasOwnProperty.call(input, "location_id");
  const requestedLocation = locationProvided ? await resolveTimeEntryLocation(input.location_id) : null;
  if (locationProvided && !requestedLocation) errors.location_id = "Select a dealership location.";

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  const totalHours = computeTotalHours(clockInIso as string, clockOutIso, breakMinutes);

  return withTransaction(async (client) => {
    const existingRows = await client.query<RawTimeEntry>(
      `SELECT *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
         FROM time_entries WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!existingRows.rows[0]) throw new ApiError(404, "Time entry not found.");
    const previous = await completeEntry(existingRows.rows[0], client);
    if (previous.user_id !== actor.id && !(await canManageEntryLocation(actor, previous.location_id, previous.user_id))) {
      throw new ApiError(403, "You can only correct your own time entries.");
    }
    if (!requestedLocation && !previous.location_id) {
      throw new ApiError(400, "Select a dealership location for this correction.", {
        location_id: "Select a dealership location.",
      });
    }
    if (!clockOutIso) {
      const otherOpen = await client.query<{ id: string }>(
        "SELECT id FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL AND id <> $2 LIMIT 1",
        [previous.user_id, id],
      );
      if (otherOpen.rows[0]) {
        throw new ApiError(409, "This user already has another open shift. Complete that shift first.");
      }
    }
    const duplicate = await client.query<{ id: string }>(
      `SELECT id FROM time_entries
        WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2
          AND clock_in = $3 AND clock_out IS NOT DISTINCT FROM $4::timestamptz
        LIMIT 1`,
      [previous.user_id, id, clockInIso, clockOutIso],
    );
    if (duplicate.rows[0]) {
      throw new ApiError(409, "An identical time entry already exists for this user.");
    }

    const nextLocationId = requestedLocation?.id ?? previous.location_id;
    const nextLocationName = requestedLocation?.name ?? previous.location_name_snapshot ?? previous.location_name ?? null;
    const updatedRows = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET clock_in = $2, clock_out = $3, break_minutes = $4, total_hours = $5, notes = $6,
              location_id = $7, location_name_snapshot = $8,
              approved_at = NULL, approved_by = NULL, approved_by_name = NULL, approval_note = NULL
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [
        id,
        clockInIso,
        clockOutIso,
        Math.round(breakMinutes),
        totalHours,
        notes,
        nextLocationId,
        nextLocationName,
      ],
    );
    const updated = await completeEntry(updatedRows.rows[0], client);

    await client.query(
      `INSERT INTO time_entry_audits
         (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, 'correction', $6::jsonb, $7::jsonb)`,
      [
        id,
        updated.user_id,
        actor.id,
        actor.name,
        reason,
        JSON.stringify(previous),
        JSON.stringify(updated),
      ],
    );
    return updated;
  });
}

export async function listEntryAudits(entryId: string): Promise<
  Array<{
    id: string;
    action: string;
    reason: string | null;
    changed_by_name: string | null;
    changed_at: string;
    previous_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>
> {
  if (!isUuid(entryId)) return [];
  return query(
    `SELECT id, action, reason, changed_by_name, changed_at, previous_values, new_values
       FROM time_entry_audits
      WHERE time_entry_id = $1
      ORDER BY changed_at DESC`,
    [entryId],
  );
}

export async function deleteEntry(id: string, input: { reason?: unknown }, actor: SessionUser): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");
  const allowed = await canManageOthersTimesheet(actor, "manage");
  if (!allowed) {
    throw new ApiError(403, "Only authorized managers and administrators can delete time entries.");
  }
  const reason = text(input.reason).slice(0, 500) || "Deleted by supervisor";

  await withTransaction(async (client) => {
    const existingRows = await client.query<RawTimeEntry>(
      `SELECT *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
         FROM time_entries WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!existingRows.rows[0]) throw new ApiError(404, "Time entry not found.");
    const previous = normalize(existingRows.rows[0]);
    if (!(await canManageEntryLocation(actor, previous.location_id, previous.user_id))) {
      throw new ApiError(403, "You can only delete time entries at your assigned locations.");
    }

    await client.query(
      `INSERT INTO time_entry_audits
         (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, 'deletion', $6::jsonb, NULL)`,
      [id, previous.user_id, actor.id, actor.name, reason, JSON.stringify(previous)],
    );
    await client.query("UPDATE time_entries SET deleted_at = now(), deleted_by = $2 WHERE id = $1", [id, actor.id]);
  });
}


async function actorCanCreateOwn(actor: { id: string; role: string }): Promise<boolean> {
  const access = await loadAccessContext(actor);
  return access.master || accessHas(access, "timesheets:create") || accessHas(access, "*");
}

/**
 * Approves or removes approval for a time entry. Approval is an audited action
 * limited to users with the timesheet approve/manage permission (or Master Admin).
 */
export async function setEntryApproval(
  id: string,
  approved: boolean,
  note: string | null,
  actor: SessionUser,
): Promise<TimeEntry> {
  if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");
  return withTransaction(async (client) => {
    const rows = await client.query<RawTimeEntry>(
      `SELECT *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
         FROM time_entries WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!rows.rows[0]) throw new ApiError(404, "Time entry not found.");
    const previous = await completeEntry(rows.rows[0], client);
    const access = await loadAccessContext(actor);
    const canApprove = access.master || accessHas(access, "timesheets:approve") || accessHas(access, "timesheets:manage");
    if (!canApprove) throw new ApiError(403, "You do not have permission to approve time entries.");
    if (previous.user_id === actor.id && !access.master) {
      throw new ApiError(403, "You cannot approve your own time entries.");
    }
    if (!access.allLocations && previous.location_id && !access.locationIds.includes(previous.location_id)) {
      throw new ApiError(403, "This time entry is outside your assigned dealership locations.");
    }
    if (!previous.clock_out) throw new ApiError(409, "Only completed shifts can be approved.");
    const before = { approved_at: previous.approved_at ?? null, approved_by_name: previous.approved_by_name ?? null, approval_note: previous.approval_note ?? null };
    const updated = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET approved_at = ${approved ? "now()" : "NULL"},
              approved_by = ${approved ? "$2" : "NULL"},
              approved_by_name = ${approved ? "$3" : "NULL"},
              approval_note = ${approved ? "$4" : "NULL"}
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      approved ? [id, actor.id, actor.name, note] : [id],
    );
    const entry = await completeEntry(updated.rows[0], client);
    await client.query(
      `INSERT INTO time_entry_audits
         (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [
        id,
        previous.user_id,
        actor.id,
        actor.name,
        note || (approved ? "Time entry approved" : "Time entry approval removed"),
        approved ? "approval" : "approval_removed",
        JSON.stringify(before),
        JSON.stringify({ approved_at: entry.approved_at ?? null, approved_by_name: entry.approved_by_name ?? null, approval_note: entry.approval_note ?? null }),
      ],
    );
    return entry;
  });
}
