import { ApiError } from "./api";
import type { SessionUser } from "./auth";
import { query, withTransaction } from "./db";
import { canSupervise } from "./roles";
import { isUuid, optionalText, text } from "./validation";

export type TimeEntry = {
  id: string;
  user_id: string;
  user_name: string | null;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  total_hours: number | null;
  notes: string | null;
  original_clock_in: string;
  original_clock_out: string | null;
  work_date: string;
  created_at: string;
  updated_at: string;
};

type RawTimeEntry = Omit<TimeEntry, "total_hours" | "break_minutes"> & {
  total_hours: string | number | null;
  break_minutes: number | string;
};

const TIMEZONE = "America/New_York";

const SELECT = `
  SELECT e.*, u.name AS user_name,
         (e.clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
    FROM time_entries e
    LEFT JOIN users u ON u.id = e.user_id
`;

function normalize(row: RawTimeEntry): TimeEntry {
  return {
    ...row,
    break_minutes: Number(row.break_minutes),
    total_hours: row.total_hours === null || row.total_hours === undefined ? null : Number(row.total_hours),
  };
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
    `${SELECT} WHERE e.user_id = $1 AND e.clock_out IS NULL ORDER BY e.clock_in DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ? normalize(rows[0]) : null;
}

export async function listEntries(params: {
  userId: string;
  from?: string;
  to?: string;
}): Promise<TimeEntry[]> {
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : null;
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : null;
  const rows = await query<RawTimeEntry>(
    `${SELECT}
      WHERE e.user_id = $1
        AND ($2::date IS NULL OR (e.clock_in AT TIME ZONE '${TIMEZONE}')::date >= $2::date)
        AND ($3::date IS NULL OR (e.clock_in AT TIME ZONE '${TIMEZONE}')::date <= $3::date)
      ORDER BY e.clock_in DESC
      LIMIT 1000`,
    [params.userId, from, to],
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
}): Promise<TimeSummary> {
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : null;
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : null;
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
        WHERE e.user_id = $1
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
    [params.userId, from, to],
  );
  return rows[0] ?? { today: 0, week: 0, month: 0, range: 0, activeCount: 0 };
}

export async function clockIn(userId: string, notes: string | null): Promise<TimeEntry> {
  try {
    return await withTransaction(async (client) => {
      const active = await client.query<{ id: string }>(
        "SELECT id FROM time_entries WHERE user_id = $1 AND clock_out IS NULL LIMIT 1",
        [userId],
      );
      if (active.rows[0]) {
        throw new ApiError(409, "You already have an active clock-in. Clock out before starting another.");
      }
      const inserted = await client.query<RawTimeEntry>(
        `INSERT INTO time_entries (user_id, clock_in, notes, original_clock_in, created_by)
         VALUES ($1, now(), $2, now(), $1)
         RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
        [userId, notes],
      );
      return normalize(inserted.rows[0]);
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
    const active = await client.query<{ id: string }>(
      "SELECT id FROM time_entries WHERE user_id = $1 AND clock_out IS NULL FOR UPDATE",
      [userId],
    );
    if (!active.rows[0]) {
      throw new ApiError(409, "You are not clocked in.");
    }
    const updated = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET clock_out = now(),
              original_clock_out = COALESCE(original_clock_out, now()),
              break_minutes = $2::int,
              total_hours = ROUND(GREATEST(0, EXTRACT(EPOCH FROM (now() - clock_in)) / 3600.0 - $2::numeric / 60.0)::numeric, 2),
              notes = COALESCE($3, notes)
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [active.rows[0].id, Math.round(breakMinutes), notes],
    );
    return normalize(updated.rows[0]);
  });
}

function parseIso(value: unknown, field: string, errors: Record<string, string>): string | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    errors[field] = "Enter a valid date and time.";
    return null;
  }
  return parsed.toISOString();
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
  const notes = optionalText(input.notes);
  if (notes && notes.length > 2000) errors.notes = "Notes must be 2000 characters or fewer.";

  const userId = targetUserId ?? actor.id;
  if (userId !== actor.id && !canSupervise(actor.role)) {
    throw new ApiError(403, "You can only add time entries for yourself.");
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
    const inserted = await client.query<RawTimeEntry>(
      `INSERT INTO time_entries
         (user_id, clock_in, clock_out, break_minutes, total_hours, notes,
          original_clock_in, original_clock_out, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$2,$3,$7)
       RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [userId, clockInIso, clockOutIso, Math.round(breakMinutes), totalHours, notes, actor.id],
    );
    const entry = normalize(inserted.rows[0]);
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
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can correct time entries.");
  }
  if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");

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
  const notes = optionalText(input.notes);
  if (notes && notes.length > 2000) errors.notes = "Notes must be 2000 characters or fewer.";
  const reason = text(input.reason);
  if (!reason) errors.reason = "Enter a reason for this correction.";
  else if (reason.length > 500) errors.reason = "Reason must be 500 characters or fewer.";

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  const totalHours = computeTotalHours(clockInIso as string, clockOutIso, breakMinutes);

  return withTransaction(async (client) => {
    const existingRows = await client.query<RawTimeEntry>(
      `SELECT *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
         FROM time_entries WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingRows.rows[0]) throw new ApiError(404, "Time entry not found.");
    const previous = normalize(existingRows.rows[0]);

    const updatedRows = await client.query<RawTimeEntry>(
      `UPDATE time_entries
          SET clock_in = $2, clock_out = $3, break_minutes = $4, total_hours = $5, notes = $6
        WHERE id = $1
        RETURNING *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date`,
      [id, clockInIso, clockOutIso, Math.round(breakMinutes), totalHours, notes],
    );
    const updated = normalize(updatedRows.rows[0]);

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

export async function deleteEntry(id: string, input: { reason?: unknown }, actor: SessionUser): Promise<void> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can delete time entries.");
  }
  if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");
  const reason = text(input.reason).slice(0, 500) || "Deleted by supervisor";

  await withTransaction(async (client) => {
    const existingRows = await client.query<RawTimeEntry>(
      `SELECT *, (clock_in AT TIME ZONE '${TIMEZONE}')::date::text AS work_date
         FROM time_entries WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingRows.rows[0]) throw new ApiError(404, "Time entry not found.");
    const previous = normalize(existingRows.rows[0]);

    await client.query(
      `INSERT INTO time_entry_audits
         (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, 'deletion', $6::jsonb, NULL)`,
      [id, previous.user_id, actor.id, actor.name, reason, JSON.stringify(previous)],
    );
    await client.query("DELETE FROM time_entries WHERE id = $1", [id]);
  });
}
