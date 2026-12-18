import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { createTitleTransaction } from "./titles";
import { isUuid, optionalText, text, validDateString } from "./validation";
import type { TitleOpsActor } from "./title-operations";

function iso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function todayEastern(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type MyWorkToday = {
  assigned: Array<Record<string, unknown>>;
  next_actions: Array<Record<string, unknown>>;
  upcoming_deadlines: Array<Record<string, unknown>>;
  follow_ups: Array<Record<string, unknown>>;
  overdue_follow_ups: Array<Record<string, unknown>>;
  open_exceptions: Array<Record<string, unknown>>;
  recent_completed: Array<Record<string, unknown>>;
  earnings_today: { count: number; amount: number };
  counts: { assigned: number; unresolved_exceptions: number; due_today: number; overdue_follow_ups: number };
};

export async function getMyWorkToday(actor: TitleOpsActor, scope: LocationScope = { mode: "all" }): Promise<MyWorkToday> {
  const today = todayEastern();
  const weekAhead = addDaysIso(today, 7);
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const items = await query<Record<string, unknown>>(
    `SELECT v.id AS vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            v.dealership_location_id, COALESCE(l.name, v.dealership_location) AS dealership_location,
            tr.id AS title_record_id, tr.processing_status, tr.title_transaction_type,
            tr.assigned_employee_id, tr.next_required_action, tr.action_due_date::text AS action_due_date,
            tr.waiting_on, tr.waiting_reason, tr.follow_up_date::text AS follow_up_date,
            tr.last_follow_up_at, tr.status_entered_at, tr.physical_location,
            COALESCE(u.name, '') AS assigned_employee_name,
            (SELECT COUNT(*)::int FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') AS open_exceptions
       FROM title_records tr
       JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
        AND tr.assigned_employee_id = $1 AND ${scoped.sql}
        AND tr.processing_status NOT IN ('completed', 'filed_stored')
      ORDER BY COALESCE(tr.action_due_date, '9999-12-31') ASC, COALESCE(tr.follow_up_date, '9999-12-31') ASC
      LIMIT 200`,
    [actor.id, ...scoped.params],
  );
  const normalized: Array<Record<string, unknown>> = items.map((item) => ({ ...item, is_overdue: Boolean(item.follow_up_date && String(item.follow_up_date) < today) }));
  const openExceptions = await query<Record<string, unknown>>(
    `SELECT x.id, x.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            x.exception_type, x.description, x.priority, x.opened_at, x.assigned_employee_id
       FROM title_exceptions x
       JOIN vehicles v ON v.id = x.vehicle_id
       LEFT JOIN title_records tr ON tr.vehicle_id = v.id
      WHERE x.status = 'open' AND (x.assigned_employee_id = $1 OR tr.assigned_employee_id = $1) AND ${scoped.sql}
      ORDER BY CASE x.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, x.opened_at ASC
      LIMIT 50`,
    [actor.id, ...scoped.params],
  );
  const scopedCompleted = locationScopeClause("v.dealership_location_id", scope, 2);
  const completed = await query<Record<string, unknown>>(
    `SELECT v.id AS vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            h.to_status, h.changed_at, h.note
       FROM title_processing_history h
       JOIN title_records tr ON tr.id = h.title_record_id
       JOIN vehicles v ON v.id = h.vehicle_id
      WHERE h.changed_by = $1 AND h.to_status IN ('completed', 'filed_stored')
        AND h.changed_at >= now() - interval '7 days' AND ${scopedCompleted.sql}
      ORDER BY h.changed_at DESC LIMIT 20`,
    [actor.id, ...scopedCompleted.params],
  );
  const earningsRow = await query<{ count: number; amount: string }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(e.amount + COALESCE(e.adjustment_total, 0)), 0) AS amount
       FROM employee_title_earnings e
      WHERE e.user_id = $1 AND e.status = 'active' AND e.created_at >= date_trunc('day', now())`,
    [actor.id],
  );
  return {
    assigned: normalized,
    next_actions: normalized,
    upcoming_deadlines: normalized.filter((item) => item.action_due_date && String(item.action_due_date) >= today && String(item.action_due_date) <= weekAhead),
    follow_ups: normalized.filter((item) => item.follow_up_date && String(item.follow_up_date) <= weekAhead),
    overdue_follow_ups: normalized.filter((item) => item.is_overdue),
    open_exceptions: openExceptions,
    recent_completed: completed.map((row) => ({ ...row, changed_at: iso(row.changed_at) })),
    earnings_today: { count: Number(earningsRow[0]?.count ?? 0), amount: Number(earningsRow[0]?.amount ?? 0) },
    counts: {
      assigned: normalized.length,
      unresolved_exceptions: openExceptions.length,
      due_today: normalized.filter((item) => item.action_due_date === today).length,
      overdue_follow_ups: normalized.filter((item) => item.is_overdue).length,
    },
  };
}

export type SubmissionBatch = {
  id: string;
  batch_number: string;
  bmv_location_id: string | null;
  bmv_location_name: string | null;
  status: string;
  submission_date: string | null;
  notes: string | null;
  created_by_name: string | null;
  submitted_by_name: string | null;
  submitted_at: string | null;
  created_at: string;
  attachments_count: number;
  items: Array<{
    id: string;
    vehicle_id: string;
    title_record_id: string | null;
    title_transaction_id: string | null;
    submission_id: string | null;
    vin: string;
    vehicle_label: string | null;
    processing_status: string | null;
    status: string;
    error: string | null;
    bmv_status: string | null;
    earnings_id: string | null;
    earnings_status: string | null;
  }>;
};

export async function getSubmissionBatch(batchId: string, scope: LocationScope): Promise<SubmissionBatch | null> {
  if (!isUuid(batchId)) return null;
  const batches = await query<{
    id: string; batch_number: string; bmv_location_id: string | null; bmv_location_name: string | null; status: string;
    submission_date: string | null; notes: string | null; created_by_name: string | null; submitted_by_name: string | null;
    submitted_at: unknown; created_at: unknown;
  }>(
    `SELECT id, batch_number, bmv_location_id, bmv_location_name, status, submission_date::text AS submission_date, notes,
            created_by_name, submitted_by_name, submitted_at, created_at
       FROM title_submission_batches WHERE id = $1 LIMIT 1`,
    [batchId],
  );
  const batch = batches[0];
  if (!batch) return null;
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const items = await query<{
    id: string; vehicle_id: string; title_record_id: string | null; title_transaction_id: string | null; submission_id: string | null;
    vin: string; vehicle_label: string | null; processing_status: string | null; status: string; error: string | null;
    bmv_status: string | null; earnings_id: string | null; earnings_status: string | null;
  }>(
    `SELECT i.id, i.vehicle_id, i.title_record_id, i.title_transaction_id, i.submission_id, i.vin,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            tr.processing_status, i.status, i.error, s.bmv_status, e.id AS earnings_id, e.status AS earnings_status
       FROM title_submission_batch_items i
       JOIN vehicles v ON v.id = i.vehicle_id
       LEFT JOIN title_records tr ON tr.vehicle_id = i.vehicle_id
       LEFT JOIN title_bmv_submissions s ON s.id = i.submission_id
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
      WHERE i.batch_id = $1 AND ${scoped.sql}
      ORDER BY i.created_at ASC`,
    [batchId, ...scoped.params],
  );
  if (items.length === 0) return null;
  const attachments = await query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM attachments WHERE deleted_at IS NULL AND entity_type = 'title_submission_batch' AND entity_id = $1",
    [batchId],
  );
  return {
    ...batch,
    submitted_at: iso(batch.submitted_at),
    created_at: iso(batch.created_at) as string,
    attachments_count: Number(attachments[0]?.count ?? 0),
    items,
  } as SubmissionBatch;
}

export async function listSubmissionBatches(scope: LocationScope = { mode: "all" }, limit = 25): Promise<Array<Record<string, unknown>>> {
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);
  return query<Record<string, unknown>>(
    `SELECT b.id, b.batch_number, b.bmv_location_name, b.status, b.submission_date::text AS submission_date,
            b.notes, b.submitted_by_name, b.created_at, b.updated_at,
            COUNT(i.id)::int AS item_count,
            COUNT(i.id) FILTER (WHERE i.status = 'submitted')::int AS submitted_count,
            COUNT(i.id) FILTER (WHERE i.status = 'failed')::int AS failed_count
       FROM title_submission_batches b
       JOIN title_submission_batch_items i ON i.batch_id = b.id
       JOIN vehicles v ON v.id = i.vehicle_id
      WHERE ${scoped.sql}
      GROUP BY b.id
      ORDER BY b.created_at DESC LIMIT ${Math.max(1, Math.min(100, Math.trunc(limit)))}`,
    scoped.params,
  );
}

export async function createSubmissionBatch(
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<SubmissionBatch> {
  const rawIds = input.vehicleIds ?? input.vehicle_ids;
  const ids = Array.isArray(rawIds) ? Array.from(new Set((rawIds as unknown[]).filter((id): id is string => typeof id === "string" && isUuid(id)))) : [];
  if (ids.length === 0) throw new ApiError(400, "Select at least one title transaction.");
  if (ids.length > 100) throw new ApiError(400, "Select 100 titles or fewer per batch.");
  const bmvLocationId = text(input.bmv_location_id);
  if (!isUuid(bmvLocationId)) throw new ApiError(400, "Select a valid BMV location.", { bmv_location_id: "BMV location is required." });
  const bmv = (await query<{ id: string; name: string }>("SELECT id, name FROM bmv_locations WHERE id = $1 AND active = true LIMIT 1", [bmvLocationId]))[0];
  if (!bmv) throw new ApiError(400, "Select an active BMV location.");
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const eligible = await query<{ vehicle_id: string; title_record_id: string; vin: string; processing_status: string; title_transaction_type: string | null }>(
    `SELECT v.id AS vehicle_id, tr.id AS title_record_id, v.vin, tr.processing_status, tr.title_transaction_type
       FROM vehicles v JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
      WHERE v.id = ANY($1::uuid[]) AND v.deleted_at IS NULL AND ${scoped.sql}
      ORDER BY v.created_at ASC`,
    [ids, ...scoped.params],
  );
  if (eligible.length === 0) throw new ApiError(404, "No selected titles are inside your assigned dealership locations.");
  if (!eligible.some((row) => row.processing_status === "ready_for_bmv")) {
    throw new ApiError(400, "Select at least one title that is Ready for BMV.");
  }
  const ready = eligible.filter((row) => row.processing_status === "ready_for_bmv");
  const batchNumber = `TB-${todayEastern().replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const notes = input.notes === undefined ? null : (optionalText(input.notes)?.slice(0, 2000) ?? null);
  const batchId = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO title_submission_batches (batch_number, bmv_location_id, bmv_location_name, status, notes, created_by, created_by_name)
       VALUES ($1,$2,$3,'draft',$4,$5,$6) RETURNING id`,
      [batchNumber, bmv.id, bmv.name, notes, actor.id, actor.name],
    );
    const id = inserted.rows[0].id;
    for (const row of ready) {
      await client.query(
        `INSERT INTO title_submission_batch_items (batch_id, vehicle_id, title_record_id, vin, processing_status, status)
         VALUES ($1,$2,$3,$4,$5,'pending') ON CONFLICT (batch_id, vehicle_id) DO NOTHING`,
        [id, row.vehicle_id, row.title_record_id, row.vin, row.processing_status],
      );
    }
    return id;
  });
  const batch = await getSubmissionBatch(batchId, scope);
  if (!batch) throw new ApiError(404, "Batch not found.");
  return batch;
}

export async function submitSubmissionBatch(
  batchId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<SubmissionBatch> {
  if (!isUuid(batchId)) throw new ApiError(404, "Batch not found.");
  const current = await getSubmissionBatch(batchId, scope);
  if (!current) throw new ApiError(404, "Batch not found or outside your locations.");
  const bmvLocationId = text(input.bmv_location_id) || current.bmv_location_id || "";
  if (!isUuid(bmvLocationId)) throw new ApiError(400, "Select a valid BMV location.");
  const bmv = (await query<{ id: string; name: string }>("SELECT id, name FROM bmv_locations WHERE id = $1 AND active = true LIMIT 1", [bmvLocationId]))[0];
  if (!bmv) throw new ApiError(400, "Select an active BMV location.");
  const submissionDate = text(input.submission_date) || todayEastern();
  if (!validDateString(submissionDate)) throw new ApiError(400, "Select a valid submission date.");
  const notes = input.notes === undefined ? current.notes : (optionalText(input.notes)?.slice(0, 2000) ?? null);
  for (const item of current.items) {
    if (item.status === "submitted" || item.submission_id) continue;
    try {
      const rows = await query<{ title_transaction_type: string | null; processing_status: string }>(
        "SELECT title_transaction_type, processing_status FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL LIMIT 1",
        [item.vehicle_id],
      );
      const tr = rows[0];
      if (!tr) throw new ApiError(404, "Title record not found.");
      if (tr.processing_status !== "ready_for_bmv") throw new ApiError(409, `Title is not Ready for BMV (${tr.processing_status}).`);
      if (!tr.title_transaction_type) throw new ApiError(400, "Set Title Transaction Type before submission.");
      const tx = (await createTitleTransaction(
        item.vehicle_id,
        {
          transaction_type: "bmv_submission",
          title_transaction_type: tr.title_transaction_type,
          transaction_date: submissionDate,
          submission_date: submissionDate,
          bmv_location_id: bmv.id,
          submitted_by: actor.id,
          notes: `BMV batch ${current.batch_number}${notes ? `: ${notes}` : ""}`,
        },
        actor.id,
        { idempotencyKey: `batch:${current.id}:${item.vehicle_id}`, allowNewTransaction: true },
      )) as { id: string; earning_generation_failed?: boolean; earning_generation_error?: string };
      if (tx.earning_generation_failed) throw new ApiError(500, tx.earning_generation_error || "Earning generation failed.");
      const submissions = await query<{ id: string }>("SELECT id FROM title_bmv_submissions WHERE title_transaction_id = $1 LIMIT 1", [tx.id]);
      await query(
        `UPDATE title_submission_batch_items SET status = 'submitted', submission_id = $2, title_transaction_id = $3, error = NULL, updated_at = now() WHERE id = $1`,
        [item.id, submissions[0]?.id ?? null, tx.id],
      );
    } catch (error) {
      await query(
        "UPDATE title_submission_batch_items SET status = 'failed', error = $2, updated_at = now() WHERE id = $1",
        [item.id, error instanceof Error ? error.message.slice(0, 500) : "Submission failed."],
      );
    }
  }
  const afterItems = await query<{ status: string }>("SELECT status FROM title_submission_batch_items WHERE batch_id = $1", [batchId]);
  const submittedCount = afterItems.filter((row) => row.status === "submitted").length;
  const failedCount = afterItems.filter((row) => row.status !== "submitted").length;
  const status = submittedCount === 0 ? "draft" : failedCount > 0 ? "partially_completed" : "submitted";
  await query(
    `UPDATE title_submission_batches
        SET status = $2, bmv_location_id = $3, bmv_location_name = $4, submission_date = $5, notes = $6,
            submitted_by = CASE WHEN $2 = 'draft' THEN submitted_by ELSE $7 END,
            submitted_by_name = CASE WHEN $2 = 'draft' THEN submitted_by_name ELSE $8 END,
            submitted_at = CASE WHEN $2 = 'draft' THEN submitted_at ELSE now() END,
            updated_at = now()
      WHERE id = $1`,
    [batchId, status, bmv.id, bmv.name, submissionDate, notes, actor.id, actor.name],
  );
  const updated = await getSubmissionBatch(batchId, scope);
  if (!updated) throw new ApiError(404, "Batch not found.");
  return updated;
}

export async function getTitleOperationsPerformance(
  params: {
    employeeId?: string;
    dealershipId?: string;
    transactionType?: string;
    state?: string;
    processingStatus?: string;
    from?: string;
    to?: string;
  } = {},
  scope: LocationScope = { mode: "all" },
): Promise<{
  metrics: {
    total_titles: number;
    avg_acquisition_to_receipt_days: number | null;
    avg_receipt_to_submission_days: number | null;
    avg_bmv_processing_days: number | null;
    avg_return_to_filing_days: number | null;
    avg_internal_processing_days: number | null;
    avg_external_wait_days: number | null;
    qualifying_submissions: number;
    bmv_rejection_rate: number;
    missing_document_titles: number;
    outstanding_titles: number;
    compensation_generated: number;
    titles_processed_per_employee: Array<{ employee_id: string | null; employee_name: string; titles: number; qualifying_submissions: number; compensation_generated: number; rejection_rate: number }>;
  };
  filters: Record<string, string>;
}> {
  const values: unknown[] = [];
  const clauses: string[] = ["tr.deleted_at IS NULL", "v.deleted_at IS NULL"];
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);
  if (scoped.sql !== "TRUE") {
    clauses.push(scoped.sql);
    values.push(...scoped.params);
  }
  const add = (sql: string, value: string | undefined, cast = "::text") => {
    if (!value) return;
    values.push(value);
    clauses.push(sql.replace("?", `$${values.length}${cast}`));
  };
  add("tr.assigned_employee_id = ?", params.employeeId, "::uuid");
  add("v.dealership_location_id = ?", params.dealershipId, "::uuid");
  add("tr.title_transaction_type = ?", params.transactionType);
  add("tr.title_state = ?", params.state);
  add("tr.processing_status = ?", params.processingStatus);
  if (params.from && validDateString(params.from)) add("COALESCE(tr.date_received, v.created_at::date) >= ?", params.from, "::date");
  if (params.to && validDateString(params.to)) add("COALESCE(tr.date_received, v.created_at::date) <= ?", params.to, "::date");
  const rows = await query<Record<string, unknown>>(
    `SELECT tr.id, tr.processing_status, tr.title_transaction_type, tr.title_state, tr.assigned_employee_id,
            COALESCE(u.name, 'Unassigned') AS employee_name, tr.waiting_on,
            v.created_at::date::text AS acquisition_date, tr.date_received::text AS receipt_date,
            tr.date_returned::text AS return_date, tr.status_entered_at::text AS stage_entered_at,
            (SELECT MIN(s.submission_date) FILTER (WHERE s.status = 'qualifying')::text FROM title_bmv_submissions s WHERE s.vehicle_id = v.id) AS first_submission_date,
            (SELECT MIN(h.changed_at) FILTER (WHERE h.to_status IN ('filed_stored', 'completed'))::date::text FROM title_processing_history h WHERE h.vehicle_id = v.id) AS filed_date,
            EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.bmv_status = 'rejected') AS has_rejection,
            EXISTS (SELECT 1 FROM title_document_requirements r
                     WHERE r.active = true AND r.required = true
                       AND (r.state_code = COALESCE(tr.title_state, '') OR r.state_code IN ('ALL','*'))
                       AND (r.transaction_type IS NULL OR r.transaction_type = tr.title_transaction_type)
                       AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
                       AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id AND a.original_filename ILIKE '%' || r.name || '%')) AS missing_doc,
            (SELECT COUNT(*)::int FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.status = 'qualifying') AS qualifying_submissions,
            (SELECT COALESCE(SUM(e.amount + COALESCE(e.adjustment_total, 0)), 0) FROM employee_title_earnings e WHERE e.vehicle_id = v.id AND e.status = 'active') AS compensation
       FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
      WHERE ${clauses.join(" AND ")}
      LIMIT 2000`,
    values,
  );
  const today = todayEastern();
  const daysBetween = (a: unknown, b: unknown): number | null => {
    if (!a || !b) return null;
    const start = Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
    const end = Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    return Math.round((end - start) / 86_400_000);
  };
  const avg = (items: Array<number | null>): number | null => {
    const nums = items.filter((item): item is number => item !== null);
    return nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;
  };
  const externalStatuses = new Set(["awaiting_original_title", "awaiting_documents", "submitted_to_bmv", "bmv_pending", "bmv_approved", "awaiting_return"]);
  const internalDays: number[] = [];
  const externalDays: number[] = [];
  for (const row of rows) {
    const age = daysBetween(row.stage_entered_at, today);
    if (age === null || ["completed", "filed_stored"].includes(String(row.processing_status))) continue;
    if (row.waiting_on || externalStatuses.has(String(row.processing_status))) externalDays.push(age);
    else internalDays.push(age);
  }
  const byEmployee = new Map<string, { employee_id: string | null; employee_name: string; titles: number; qualifying_submissions: number; compensation_generated: number; rejected: number }>();
  let qualifying = 0;
  let rejectedTitles = 0;
  let missingDocs = 0;
  let outstanding = 0;
  let compensation = 0;
  for (const row of rows) {
    qualifying += Number(row.qualifying_submissions || 0);
    if (row.has_rejection) rejectedTitles += 1;
    if (row.missing_doc) missingDocs += 1;
    if (!["completed", "filed_stored"].includes(String(row.processing_status))) outstanding += 1;
    compensation += Number(row.compensation || 0);
    const key = String(row.assigned_employee_id ?? "unassigned");
    const current = byEmployee.get(key) ?? { employee_id: (row.assigned_employee_id as string | null) ?? null, employee_name: String(row.employee_name || "Unassigned"), titles: 0, qualifying_submissions: 0, compensation_generated: 0, rejected: 0 };
    current.titles += 1;
    current.qualifying_submissions += Number(row.qualifying_submissions || 0);
    current.compensation_generated += Number(row.compensation || 0);
    if (row.has_rejection) current.rejected += 1;
    byEmployee.set(key, current);
  }
  return {
    metrics: {
      total_titles: rows.length,
      avg_acquisition_to_receipt_days: avg(rows.map((row) => daysBetween(row.acquisition_date, row.receipt_date))),
      avg_receipt_to_submission_days: avg(rows.map((row) => daysBetween(row.receipt_date, row.first_submission_date))),
      avg_bmv_processing_days: avg(rows.map((row) => daysBetween(row.first_submission_date, row.return_date))),
      avg_return_to_filing_days: avg(rows.map((row) => daysBetween(row.return_date, row.filed_date))),
      avg_internal_processing_days: internalDays.length ? Math.round((internalDays.reduce((a, b) => a + b, 0) / internalDays.length) * 10) / 10 : null,
      avg_external_wait_days: externalDays.length ? Math.round((externalDays.reduce((a, b) => a + b, 0) / externalDays.length) * 10) / 10 : null,
      qualifying_submissions: qualifying,
      bmv_rejection_rate: rows.length ? Math.round((rejectedTitles / rows.length) * 1000) / 10 : 0,
      missing_document_titles: missingDocs,
      outstanding_titles: outstanding,
      compensation_generated: Math.round(compensation * 100) / 100,
      titles_processed_per_employee: Array.from(byEmployee.values())
        .map((entry) => ({
          employee_id: entry.employee_id,
          employee_name: entry.employee_name,
          titles: entry.titles,
          qualifying_submissions: entry.qualifying_submissions,
          compensation_generated: Math.round(entry.compensation_generated * 100) / 100,
          rejection_rate: entry.titles ? Math.round((entry.rejected / entry.titles) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.titles - a.titles),
    },
    filters: {
      employeeId: params.employeeId ?? "",
      dealershipId: params.dealershipId ?? "",
      transactionType: params.transactionType ?? "",
      state: params.state ?? "",
      processingStatus: params.processingStatus ?? "",
      from: params.from ?? "",
      to: params.to ?? "",
    },
  };
}
