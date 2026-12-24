import type { PoolClient } from "pg";
import { ApiError } from "./api";
import {
  BULK_RECORD_META,
  canBulkArchive,
  canBulkPermanentDelete,
  canBulkRestore,
  isBulkRecordType,
  type BulkDependency,
  type BulkOperationResult,
  type BulkPreview,
  type BulkPreviewItem,
  type BulkRecordType,
  type DeletedRecordRow,
} from "./bulk-action-types";
import type { SessionUser } from "./auth";
import { isMasterAdminRole } from "./roles";
import { deleteStoredDocument } from "./blob";
import { query, withTransaction } from "./db";
import { BUSINESS_TIMEZONE } from "./timezone";
import { isUuid } from "./validation";

type LoadMode = "active" | "deleted" | "any";

type LoadedItem = {
  id: string;
  label: string;
  detail: string | null;
  deletedAt: string | null;
  vehicleId?: string | null;
  storagePath?: string | null;
  clockOut?: string | null;
};

type Analysis = {
  item: LoadedItem;
  relations: BulkDependency[];
  archiveBlock: string | null;
  deleteBlock: string | null;
  warnings: string[];
};

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function parseBulkRecordType(value: unknown): BulkRecordType {
  if (!isBulkRecordType(value)) throw new ApiError(400, "Select a valid record type for the bulk action.");
  return value;
}

export function parseBulkIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new ApiError(400, "Select at least one record.");
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !isUuid(entry)) throw new ApiError(400, "One or more selected record IDs are invalid.");
    if (!ids.includes(entry)) ids.push(entry);
  }
  if (ids.length > 1000) throw new ApiError(400, "Select 1000 records or fewer for one bulk action.");
  return ids;
}

function pushDependency(list: BulkDependency[], label: string, count: number | string | null | undefined): void {
  const n = Number(count ?? 0);
  if (Number.isFinite(n) && n > 0) list.push({ label, count: n });
}

function mergeDependencies(analyses: Analysis[]): BulkDependency[] {
  const map = new Map<string, number>();
  for (const analysis of analyses) {
    for (const relation of analysis.relations) {
      map.set(relation.label, (map.get(relation.label) ?? 0) + relation.count);
    }
  }
  return Array.from(map.entries()).map(([label, count]) => ({ label, count }));
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function recordLabel(type: BulkRecordType, count: number): string {
  const meta = BULK_RECORD_META[type];
  return count === 1 ? meta.label.toLowerCase() : meta.pluralLabel.toLowerCase();
}

async function loadItems(
  client: PoolClient,
  type: BulkRecordType,
  ids: string[],
  mode: LoadMode,
  lock = false,
): Promise<LoadedItem[]> {
  const stateFilter = (column: string) =>
    mode === "active" ? `AND ${column} IS NULL` : mode === "deleted" ? `AND ${column} IS NOT NULL` : "";
  const lockSuffix = (alias: string) => (lock ? ` FOR UPDATE OF ${alias}` : "");

  let rows: LoadedItem[] = [];
  switch (type) {
    case "vehicle": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT v.id,
                concat_ws(' ', v.year, v.make, v.model) AS label,
                v.vin AS detail,
                v.deleted_at
           FROM vehicles v
          WHERE v.id = ANY($1::uuid[]) ${stateFilter("v.deleted_at")}${lockSuffix("v")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail ? `VIN ${row.detail}` : null,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "customer": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT c.id,
                COALESCE(NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number) AS label,
                concat_ws(' · ', c.customer_number, c.phone, c.email) AS detail,
                c.archived_at AS deleted_at
           FROM customers c
          WHERE c.id = ANY($1::uuid[]) ${stateFilter("c.archived_at")}${lockSuffix("c")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "title_record": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
        vehicle_id: string;
      }>(
        `SELECT tr.id,
                concat_ws(' ', v.year, v.make, v.model) AS label,
                v.vin AS detail,
                tr.deleted_at,
                tr.vehicle_id
           FROM title_records tr
           JOIN vehicles v ON v.id = tr.vehicle_id
          WHERE tr.id = ANY($1::uuid[])
            ${
              mode === "active"
                ? "AND tr.deleted_at IS NULL AND v.deleted_at IS NULL"
                : mode === "deleted"
                  ? "AND tr.deleted_at IS NOT NULL"
                  : ""
            }${lock ? " FOR UPDATE OF tr, v" : ""}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail ? `VIN ${row.detail}` : null,
        deletedAt: isoOrNull(row.deleted_at),
        vehicleId: row.vehicle_id,
      }));
      break;
    }
    case "title_activity": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT t.id,
                concat_ws(' ', v.year, v.make, v.model) AS label,
                t.transaction_type || ' · ' || t.transaction_date::text AS detail,
                t.deleted_at
           FROM title_transactions t
           JOIN vehicles v ON v.id = t.vehicle_id
          WHERE t.id = ANY($1::uuid[]) ${stateFilter("t.deleted_at")}${lockSuffix("t")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "transfer": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT ct.id,
                COALESCE(
                  NULLIF(trim(ct.customer_name), ''),
                  NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''),
                  'Customer title transfer'
                ) AS label,
                v.vin || ' · ' || ct.status AS detail,
                ct.deleted_at
           FROM customer_transfers ct
           JOIN vehicles v ON v.id = ct.vehicle_id
           LEFT JOIN customers c ON c.id = ct.customer_id
          WHERE ct.id = ANY($1::uuid[]) ${stateFilter("ct.deleted_at")}${lockSuffix("ct")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "dealer": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT d.id,
                d.name AS label,
                NULLIF(concat_ws(', ', NULLIF(trim(concat_ws(', ', d.city, d.state)), ''), d.phone, d.email), '') AS detail,
                d.deleted_at
           FROM dealers d
          WHERE d.id = ANY($1::uuid[]) ${stateFilter("d.deleted_at")}${lockSuffix("d")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "expense": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
      }>(
        `SELECT e.id,
                e.description AS label,
                '$' || e.amount::text || ' · ' || e.expense_date::text AS detail,
                e.deleted_at
           FROM expenses e
          WHERE e.id = ANY($1::uuid[]) ${stateFilter("e.deleted_at")}${lockSuffix("e")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
      }));
      break;
    }
    case "time_entry": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
        clock_out: unknown;
      }>(
        `SELECT te.id,
                COALESCE(u.name, 'Timesheet entry') AS label,
                to_char((te.clock_in AT TIME ZONE '${BUSINESS_TIMEZONE}'), 'YYYY-MM-DD HH24:MI') AS detail,
                te.deleted_at,
                te.clock_out
           FROM time_entries te
           LEFT JOIN users u ON u.id = te.user_id
          WHERE te.id = ANY($1::uuid[]) ${stateFilter("te.deleted_at")}${lockSuffix("te")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
        clockOut: row.clock_out ? isoOrNull(row.clock_out) : null,
      }));
      break;
    }
    case "attachment": {
      const result = await client.query<{
        id: string;
        label: string;
        detail: string | null;
        deleted_at: unknown;
        storage_path: string;
      }>(
        `SELECT a.id,
                a.original_filename AS label,
                a.entity_type || ' · ' || a.category AS detail,
                a.deleted_at,
                a.storage_path
           FROM attachments a
          WHERE a.id = ANY($1::uuid[])
            AND a.entity_type NOT IN ('bmv_requirement', 'bmv_library_form', 'payment')
            ${stateFilter("a.deleted_at")}${lockSuffix("a")}`,
        [ids],
      );
      rows = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at),
        storagePath: row.storage_path,
      }));
      break;
    }
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is LoadedItem => Boolean(row));
}

async function vehicleAnalyses(client: PoolClient, vehicleIds: string[]): Promise<Map<string, Analysis>> {
  const result = await client.query<{
    id: string;
    title_activities: number;
    expenses: number;
    transfers: number;
    attachments: number;
    title_completions: number;
    deals: number;
    customer_links: number;
    title_records: number;
  }>(
    `SELECT v.id,
            (SELECT COUNT(*)::int FROM title_records tr WHERE tr.vehicle_id = v.id) AS title_records,
            (SELECT COUNT(*)::int FROM title_transactions tt WHERE tt.vehicle_id = v.id) AS title_activities,
            (SELECT COUNT(*)::int FROM expenses e WHERE e.vehicle_id = v.id) AS expenses,
            (SELECT COUNT(*)::int FROM customer_transfers ct WHERE ct.vehicle_id = v.id) AS transfers,
            (SELECT COUNT(*)::int FROM attachments a
              WHERE (a.entity_type = 'vehicle' AND a.entity_id = v.id)
                 OR (a.entity_type = 'title_record' AND a.entity_id IN (
                       SELECT tr.id FROM title_records tr WHERE tr.vehicle_id = v.id
                     ))
                 OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                       SELECT tt.id FROM title_transactions tt WHERE tt.vehicle_id = v.id
                     ))) AS attachments,
            (SELECT COUNT(*)::int FROM title_completions tc WHERE tc.vehicle_id = v.id) AS title_completions,
            (SELECT COUNT(*)::int FROM deals d WHERE d.vehicle_id = v.id) AS deals,
            (SELECT COUNT(*)::int FROM customer_vehicles cv WHERE cv.vehicle_id = v.id) AS customer_links
       FROM vehicles v
      WHERE v.id = ANY($1::uuid[])`,
    [vehicleIds],
  );
  const map = new Map<string, Analysis>();
  for (const row of result.rows) {
    const relations: BulkDependency[] = [];
    pushDependency(relations, "Current title record", row.title_records);
    pushDependency(relations, "Title activities", row.title_activities);
    pushDependency(relations, "Expenses", row.expenses);
    pushDependency(relations, "Customer title transfers", row.transfers);
    pushDependency(relations, "Receipts & documents", row.attachments);
    pushDependency(relations, "Title completions", row.title_completions);
    pushDependency(relations, "Deals", row.deals);
    pushDependency(relations, "Customer links", row.customer_links);
    const dependencyCount = relations.reduce((sum, entry) => sum + entry.count, 0);
    map.set(row.id, {
      item: { id: row.id, label: "", detail: null, deletedAt: null },
      relations,
      archiveBlock: null,
      deleteBlock:
        dependencyCount > 0
          ? "Cannot permanently delete because linked records exist. Archive it instead to preserve its history."
          : null,
      warnings: [
        ...(dependencyCount > 0
          ? ["Archiving keeps linked title history, expenses, transfers, attachments and submitted reports intact."]
          : []),
        "Permanent deletion also removes the vehicle's current title record, if present. Archiving keeps it recoverable.",
      ],
    });
  }
  return map;
}

async function analyzeItems(client: PoolClient, type: BulkRecordType, items: LoadedItem[]): Promise<Analysis[]> {
  const ids = items.map((item) => item.id);

  switch (type) {
    case "vehicle": {
      const map = await vehicleAnalyses(client, ids);
      return items.map((item) => {
        const analysis = map.get(item.id);
        return {
          item,
          relations: analysis?.relations ?? [],
          archiveBlock: null,
          deleteBlock: analysis?.deleteBlock ?? null,
          warnings: analysis?.warnings ?? [],
        };
      });
    }
    case "title_record": {
      const vehicleIds = items.map((item) => item.vehicleId).filter((value): value is string => Boolean(value));
      const map = await vehicleAnalyses(client, vehicleIds);
      return items.map((item) => {
        const vehicleAnalysis = item.vehicleId ? map.get(item.vehicleId) : undefined;
        const relations: BulkDependency[] = [{ label: "Linked vehicle", count: 1 }, ...(vehicleAnalysis?.relations ?? [])];
        return {
          item,
          relations,
          archiveBlock: null,
          deleteBlock:
            "Title records cannot be permanently deleted separately from their vehicle. Archive it (which archives the linked vehicle) or permanently delete the linked vehicle after resolving dependencies.",
          warnings: [
            "Archiving a title record also archives its linked vehicle. Title history, expenses, transfers, attachments and submitted reports are preserved.",
          ],
        };
      });
    }
    case "customer": {
      const result = await client.query<{
        id: string;
        active_vehicles: number;
        linked_vehicles: number;
        open_title_records: number;
        transfers: number;
        deals: number;
        expenses: number;
        attachments: number;
        activities: number;
        title_activities: number;
      }>(
        `SELECT c.id,
                (SELECT COUNT(DISTINCT v.id)::int FROM vehicles v
                  WHERE v.deleted_at IS NULL
                    AND (v.customer_id = c.id OR EXISTS (
                          SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id AND cv.is_current = true
                        ))) AS active_vehicles,
                (SELECT COUNT(DISTINCT v.id)::int FROM vehicles v
                  WHERE v.customer_id = c.id OR EXISTS (
                          SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id AND cv.is_current = true
                        )) AS linked_vehicles,
                (SELECT COUNT(*)::int FROM title_records t JOIN vehicles v ON v.id = t.vehicle_id
                  WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND t.title_status <> 'completed'
                    AND (v.customer_id = c.id OR EXISTS (
                          SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id AND cv.is_current = true
                        ))) AS open_title_records,
                (SELECT COUNT(*)::int FROM customer_transfers ct
                  WHERE ct.customer_id = c.id OR ct.vehicle_id IN (
                    SELECT v.id FROM vehicles v WHERE v.customer_id = c.id OR EXISTS (
                      SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id AND cv.is_current = true
                    )
                  )) AS transfers,
                (SELECT COUNT(*)::int FROM deals d WHERE d.customer_id = c.id) AS deals,
                (SELECT COUNT(*)::int FROM expenses e WHERE e.customer_id = c.id) AS expenses,
                (SELECT COUNT(*)::int FROM attachments a WHERE a.entity_type = 'customer' AND a.entity_id = c.id) AS attachments,
                (SELECT COUNT(*)::int FROM customer_activities ca WHERE ca.customer_id = c.id) AS activities,
                (SELECT COUNT(*)::int FROM title_transactions tt
                  WHERE tt.customer_id = c.id OR tt.vehicle_id IN (
                    SELECT v.id FROM vehicles v WHERE v.customer_id = c.id OR EXISTS (
                      SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id AND cv.is_current = true
                    )
                  )) AS title_activities
           FROM customers c
          WHERE c.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Active vehicles", row?.active_vehicles);
        pushDependency(relations, "Open title records", row?.open_title_records);
        pushDependency(relations, "Linked vehicles", row?.linked_vehicles);
        pushDependency(relations, "Customer title transfers", row?.transfers);
        pushDependency(relations, "Title activities", row?.title_activities);
        pushDependency(relations, "Deals", row?.deals);
        pushDependency(relations, "Expenses", row?.expenses);
        pushDependency(relations, "Receipts & documents", row?.attachments);
        pushDependency(relations, "Customer activity history", row?.activities);

        const activeVehicles = Number(row?.active_vehicles ?? 0);
        const openTitles = Number(row?.open_title_records ?? 0);
        const archiveBlock =
          activeVehicles > 0 || openTitles > 0
            ? `Customer has ${activeVehicles} active vehicle${activeVehicles === 1 ? "" : "s"} and ${openTitles} open title record${openTitles === 1 ? "" : "s"}. Reassign or archive those records before deleting this customer.`
            : null;
        const historyCount =
          Number(row?.linked_vehicles ?? 0) +
          Number(row?.transfers ?? 0) +
          Number(row?.deals ?? 0) +
          Number(row?.expenses ?? 0) +
          Number(row?.attachments ?? 0) +
          Number(row?.title_activities ?? 0) +
          Number(row?.activities ?? 0);
        const deleteBlock =
          archiveBlock ??
          (historyCount > 0
            ? "Permanent deletion is blocked because linked records or customer history exist. Keep the customer archived instead."
            : null);
        return {
          item,
          relations,
          archiveBlock,
          deleteBlock,
          warnings:
            archiveBlock === null
              ? ["Archiving keeps all linked vehicles, title records, transfers, expenses and documents."]
              : [],
        };
      });
    }
    case "dealer": {
      const result = await client.query<{
        id: string;
        title_activities: number;
        expenses: number;
      }>(
        `SELECT d.id,
                (SELECT COUNT(*)::int FROM title_transactions t WHERE t.dealer_id = d.id) AS title_activities,
                (SELECT COUNT(*)::int FROM expenses e WHERE e.dealer_id = d.id) AS expenses
           FROM dealers d
          WHERE d.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const titleActivities = Number(row?.title_activities ?? 0);
        const expenses = Number(row?.expenses ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Title activities", titleActivities);
        pushDependency(relations, "Expenses", expenses);
        const block =
          titleActivities + expenses > 0
            ? `Dealer is still referenced by ${titleActivities} title activit${titleActivities === 1 ? "y" : "ies"} and ${expenses} expense${expenses === 1 ? "" : "s"}. Reassign those records before removing this dealer from the directory.`
            : null;
        return {
          item,
          relations,
          archiveBlock: block,
          deleteBlock: block,
          warnings: [],
        };
      });
    }
    case "expense": {
      const result = await client.query<{
        id: string;
        attachments: number;
        weekly_reports: number;
      }>(
        `SELECT e.id,
                (SELECT COUNT(*)::int FROM attachments a
                  WHERE a.entity_type = 'expense' AND a.entity_id = e.id) AS attachments,
                (SELECT COUNT(*)::int FROM weekly_report_revisions r
                  WHERE r.week_start <= e.expense_date AND r.week_end >= e.expense_date) AS weekly_reports
           FROM expenses e
          WHERE e.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const attachments = Number(row?.attachments ?? 0);
        const weeklyReports = Number(row?.weekly_reports ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Receipts & documents", attachments);
        pushDependency(relations, "Submitted weekly reports", weeklyReports);
        const deleteBlock =
          attachments + weeklyReports > 0
            ? "This expense has receipts or is included in a submitted weekly report. Archive it instead to preserve those records."
            : null;
        return {
          item,
          relations,
          archiveBlock: null,
          deleteBlock,
          warnings: [
            "Archiving removes the expense from live lists and weekly summaries. Receipts and submitted report snapshots stay unchanged.",
          ],
        };
      });
    }
    case "transfer": {
      const result = await client.query<{
        id: string;
        title_activities: number;
        attachments: number;
        weekly_reports: number;
      }>(
        `SELECT ct.id,
                (SELECT COUNT(*)::int FROM title_transactions t WHERE t.customer_transfer_id = ct.id) AS title_activities,
                (SELECT COUNT(*)::int FROM attachments a
                  WHERE a.entity_type = 'customer_transfer' AND a.entity_id = ct.id) AS attachments,
                (SELECT COUNT(*)::int FROM weekly_report_revisions r
                  WHERE r.week_start <= COALESCE(ct.date_completed, ct.date_requested)
                    AND r.week_end >= COALESCE(ct.date_completed, ct.date_requested)) AS weekly_reports
           FROM customer_transfers ct
          WHERE ct.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const titleActivities = Number(row?.title_activities ?? 0);
        const attachments = Number(row?.attachments ?? 0);
        const weeklyReports = Number(row?.weekly_reports ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Linked title activities", titleActivities);
        pushDependency(relations, "Receipts & documents", attachments);
        pushDependency(relations, "Submitted weekly reports", weeklyReports);
        const deleteBlock =
          titleActivities + attachments + weeklyReports > 0
            ? "This transfer has linked title history, attachments or submitted weekly reports. Archive it instead to preserve connected records."
            : null;
        return {
          item,
          relations,
          archiveBlock: null,
          deleteBlock,
          warnings: [
            "Archiving keeps linked title history, attachments and submitted weekly reports intact.",
          ],
        };
      });
    }
    case "title_activity": {
      const result = await client.query<{
        id: string;
        attachments: number;
        weekly_reports: number;
        linked_expenses: number;
      }>(
        `SELECT t.id,
                (SELECT COUNT(*)::int FROM attachments a
                  WHERE a.entity_type = 'title_transaction' AND a.entity_id = t.id) AS attachments,
                (SELECT COUNT(*)::int FROM weekly_report_revisions r
                  WHERE r.week_start <= t.transaction_date AND r.week_end >= t.transaction_date) AS weekly_reports,
                (SELECT COUNT(*)::int FROM expenses e WHERE e.title_transaction_id = t.id) AS linked_expenses
           FROM title_transactions t
          WHERE t.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const attachments = Number(row?.attachments ?? 0);
        const weeklyReports = Number(row?.weekly_reports ?? 0);
        const linkedExpenses = Number(row?.linked_expenses ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Receipts & documents", attachments);
        pushDependency(relations, "Linked expenses", linkedExpenses);
        pushDependency(relations, "Submitted weekly reports", weeklyReports);
        const deleteBlock =
          attachments + weeklyReports + linkedExpenses > 0
            ? "This title activity has attachments, linked expenses or submitted weekly reports. Archive it instead to preserve history."
            : null;
        return {
          item,
          relations,
          archiveBlock: null,
          deleteBlock,
          warnings: [
            "Archiving hides the activity from live lists and weekly summaries. Submitted report snapshots stay unchanged.",
          ],
        };
      });
    }
    case "time_entry": {
      const result = await client.query<{
        id: string;
        weekly_reports: number;
        audits: number;
      }>(
        `SELECT te.id,
                (SELECT COUNT(*)::int FROM weekly_report_revisions r
                  WHERE r.user_id = te.user_id
                    AND r.week_start <= (te.clock_in AT TIME ZONE '${BUSINESS_TIMEZONE}')::date
                    AND r.week_end >= (te.clock_in AT TIME ZONE '${BUSINESS_TIMEZONE}')::date) AS weekly_reports,
                (SELECT COUNT(*)::int FROM time_entry_audits a WHERE a.time_entry_id = te.id) AS audits
           FROM time_entries te
          WHERE te.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        const weeklyReports = Number(row?.weekly_reports ?? 0);
        const audits = Number(row?.audits ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Submitted weekly reports", weeklyReports);
        pushDependency(relations, "Audit history entries", audits);
        const warnings = [
          "Archiving removes the entry from active timesheets and live weekly summaries. Audit history is preserved.",
        ];
        if (!item.clockOut) warnings.push("This entry is an open shift. Archiving it removes the active clock status.");
        return {
          item,
          relations,
          archiveBlock: null,
          deleteBlock:
            weeklyReports > 0
              ? "This time entry is included in a submitted weekly report and cannot be permanently deleted. Archive it instead."
              : null,
          warnings,
        };
      });
    }
    case "attachment": {
      const result = await client.query<{ id: string; weekly_reports: number }>(
        `SELECT a.id,
                (SELECT COUNT(*)::int FROM weekly_report_revisions r
                   JOIN expenses e ON e.id = a.entity_id
                  WHERE a.entity_type = 'expense'
                    AND r.week_start <= e.expense_date AND r.week_end >= e.expense_date) AS weekly_reports
           FROM attachments a
          WHERE a.id = ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(result.rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const weeklyReports = Number(byId.get(item.id)?.weekly_reports ?? 0);
        const relations: BulkDependency[] = [];
        pushDependency(relations, "Submitted weekly reports", weeklyReports);
        const block =
          weeklyReports > 0
            ? "This receipt belongs to a submitted weekly report and must stay on file. Submit a correction instead."
            : null;
        return {
          item,
          relations,
          archiveBlock: block,
          deleteBlock: block,
          warnings: block
            ? []
            : ["Archiving keeps the stored file in private storage and restores it with the record."],
        };
      });
    }
  }
}

export async function previewBulkAction(
  actor: SessionUser,
  rawType: unknown,
  rawIds: unknown,
  options: { includeDeleted?: boolean } = {},
): Promise<BulkPreview> {
  const type = parseBulkRecordType(rawType);
  const ids = parseBulkIds(rawIds);
  const meta = BULK_RECORD_META[type];
  const mode: LoadMode = options.includeDeleted ? "deleted" : "active";

  return withTransaction(async (client) => {
    const items = await loadItems(client, type, ids, mode);
    if (items.length !== ids.length) {
      throw new ApiError(
        404,
        options.includeDeleted
          ? "Some selected records were not found in Recently Deleted."
          : "Some selected records were not found or are already archived.",
      );
    }
    const analyses = await analyzeItems(client, type, items);
    const archiveAllowed = canBulkArchive(actor.role, type);
    const adminCanDelete = canBulkPermanentDelete(actor.role);
    const aggregateDependencies = mergeDependencies(analyses);
    const archiveBlockReasons = uniqueStrings(
      analyses.filter((analysis) => analysis.archiveBlock).map((analysis) => `${analysis.item.label}: ${analysis.archiveBlock}`),
    );
    const deleteBlockReasons = uniqueStrings(
      analyses.filter((analysis) => analysis.deleteBlock).map((analysis) => `${analysis.item.label}: ${analysis.deleteBlock}`),
    );

    const previewItems: BulkPreviewItem[] = analyses.map((analysis) => ({
      id: analysis.item.id,
      label: analysis.item.label,
      detail: analysis.item.detail,
      relations: analysis.relations,
      canArchive: !analysis.archiveBlock,
      archiveBlock: analysis.archiveBlock,
      canDelete: !analysis.deleteBlock,
      deleteBlock: analysis.deleteBlock,
      deleted: analysis.item.deletedAt !== null,
    }));

    return {
      recordType: type,
      label: meta.label,
      pluralLabel: meta.pluralLabel,
      archiveLabel: meta.archiveLabel,
      count: ids.length,
      canArchive: archiveAllowed,
      canArchiveAll: archiveAllowed && archiveBlockReasons.length === 0,
      canDelete: adminCanDelete,
      canDeleteAll: adminCanDelete && deleteBlockReasons.length === 0,
      adminCanDelete,
      archiveBlockReasons,
      deleteBlockReasons,
      dependencies: aggregateDependencies,
      warnings: uniqueStrings(analyses.flatMap((analysis) => analysis.warnings)),
      items: previewItems,
    };
  });
}

async function insertBulkAudit(
  client: PoolClient,
  actor: SessionUser,
  eventType: string,
  type: BulkRecordType,
  action: string,
  items: LoadedItem[],
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (event_type, actor_id, actor_email, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [
      eventType,
      actor.id,
      actor.email,
      JSON.stringify({
        recordType: type,
        action,
        count: items.length,
        records: items.map((item) => ({ id: item.id, label: item.label, detail: item.detail })),
      }),
    ],
  );
}

async function applyArchive(
  client: PoolClient,
  type: BulkRecordType,
  ids: string[],
  actor: SessionUser,
): Promise<void> {
  switch (type) {
    case "vehicle":
      await client.query(
        "UPDATE vehicles SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      await client.query(
        `INSERT INTO vehicle_lifecycle_audit (vehicle_id, event_type, actor_id, actor_name, actor_email, reason, details)
         SELECT v.id, 'vehicle.archived', $2, $3, $4, NULL, jsonb_build_object('source', 'bulk', 'vehicle', concat_ws(' ', v.year, v.make, v.model), 'vin', v.vin)
           FROM vehicles v WHERE v.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name, actor.email],
      );
      break;
    case "customer":
      await client.query(
        "UPDATE customers SET archived_at = now(), archived_by = $2 WHERE id = ANY($1::uuid[]) AND archived_at IS NULL",
        [ids, actor.id],
      );
      await client.query(
        `INSERT INTO customer_activities (customer_id, activity_type, description, actor_id, actor_name, metadata)
         SELECT c.id, 'customer.archived', 'Customer archived in bulk. Linked records were preserved.', $2, $3, '{"source":"bulk"}'::jsonb
           FROM customers c
          WHERE c.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name],
      );
      break;
    case "title_record":
      await client.query(
        "UPDATE title_records SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      await client.query(
        `UPDATE vehicles v
            SET deleted_at = now(), deleted_by = $2
           FROM title_records tr
          WHERE tr.id = ANY($1::uuid[]) AND tr.vehicle_id = v.id AND v.deleted_at IS NULL`,
        [ids, actor.id],
      );
      break;
    case "title_activity":
      await client.query(
        "UPDATE title_transactions SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
    case "transfer":
      await client.query(
        "UPDATE customer_transfers SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
    case "dealer":
      await client.query(
        "UPDATE dealers SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
    case "expense":
      await client.query(
        "UPDATE expenses SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
    case "time_entry":
      await client.query(
        `INSERT INTO time_entry_audits
           (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
         SELECT te.id, te.user_id, $2, $3, 'Archived in bulk', 'deletion', to_jsonb(te), NULL
           FROM time_entries te
          WHERE te.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name],
      );
      await client.query(
        "UPDATE time_entries SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
    case "attachment":
      await client.query(
        "UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
        [ids, actor.id],
      );
      break;
  }
}

async function applyRestore(
  client: PoolClient,
  type: BulkRecordType,
  ids: string[],
  actor: SessionUser,
): Promise<void> {
  switch (type) {
    case "vehicle":
      await client.query(
        "UPDATE vehicles SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
    case "customer":
      await client.query(
        "UPDATE customers SET archived_at = NULL, archived_by = NULL WHERE id = ANY($1::uuid[]) AND archived_at IS NOT NULL",
        [ids],
      );
      await client.query(
        `INSERT INTO customer_activities (customer_id, activity_type, description, actor_id, actor_name, metadata)
         SELECT c.id, 'customer.restored', 'Customer restored from Recently Deleted.', $2, $3, '{"source":"bulk"}'::jsonb
           FROM customers c
          WHERE c.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name],
      );
      break;
    case "title_record":
      await client.query(
        "UPDATE title_records SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      await client.query(
        `UPDATE vehicles v
            SET deleted_at = NULL, deleted_by = NULL
           FROM title_records tr
          WHERE tr.id = ANY($1::uuid[]) AND tr.vehicle_id = v.id`,
        [ids],
      );
      break;
    case "title_activity":
      await client.query(
        "UPDATE title_transactions SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
    case "transfer":
      await client.query(
        "UPDATE customer_transfers SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
    case "dealer":
      await client.query(
        "UPDATE dealers SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
    case "expense":
      await client.query(
        "UPDATE expenses SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
    case "time_entry":
      await client.query(
        "UPDATE time_entries SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      await client.query(
        `INSERT INTO time_entry_audits
           (time_entry_id, user_id, changed_by, changed_by_name, reason, action, previous_values, new_values)
         SELECT te.id, te.user_id, $2, $3, 'Restored from Recently Deleted', 'restoration', NULL, to_jsonb(te)
           FROM time_entries te
          WHERE te.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name],
      );
      break;
    case "attachment":
      await client.query(
        "UPDATE attachments SET deleted_at = NULL, deleted_by = NULL WHERE id = ANY($1::uuid[]) AND deleted_at IS NOT NULL",
        [ids],
      );
      break;
  }
}

export async function archiveBulkRecords(
  actor: SessionUser,
  rawType: unknown,
  rawIds: unknown,
): Promise<BulkOperationResult> {
  const type = parseBulkRecordType(rawType);
  const ids = parseBulkIds(rawIds);
  if (!canBulkArchive(actor.role, type)) {
    throw new ApiError(403, "Your role cannot delete these records. Managers and administrators can archive this record type.");
  }

  return withTransaction(async (client) => {
    const items = await loadItems(client, type, ids, "active", true);
    if (items.length !== ids.length) {
      throw new ApiError(
        409,
        `No records were archived (0 of ${ids.length}). Some selected records were not found or were already archived.`,
      );
    }
    const analyses = await analyzeItems(client, type, items);
    const blocked = analyses.filter((analysis) => analysis.archiveBlock);
    if (blocked.length > 0) {
      throw new ApiError(
        409,
        `No records were archived (0 of ${ids.length}). ${blocked
          .map((analysis) => `${analysis.item.label}: ${analysis.archiveBlock}`)
          .join(" ")}`,
      );
    }
    await applyArchive(client, type, ids, actor);
    await insertBulkAudit(client, actor, "bulk.archive", type, "archive", items);
    const count = items.length;
    return {
      ok: true as const,
      action: "archive" as const,
      recordType: type,
      processed: count,
      requested: ids.length,
      ids,
      message: `Archived ${count} ${recordLabel(type, count)}. ${count} of ${ids.length} records processed. An administrator can restore them from Recently Deleted.`,
    };
  });
}

export async function restoreBulkRecords(
  actor: SessionUser,
  rawType: unknown,
  rawIds: unknown,
): Promise<BulkOperationResult> {
  if (!canBulkRestore(actor.role)) {
    throw new ApiError(403, "Only administrators can restore deleted records.");
  }
  const type = parseBulkRecordType(rawType);
  const ids = parseBulkIds(rawIds);

  return withTransaction(async (client) => {
    const items = await loadItems(client, type, ids, "deleted", true);
    if (items.length !== ids.length) {
      throw new ApiError(
        409,
        `No records were restored (0 of ${ids.length}). Some selected records were not found in Recently Deleted.`,
      );
    }
    if (type === "vehicle") {
      const duplicate = await client.query<{ id: string; vin: string }>(
        `SELECT v.id, v.vin FROM vehicles v
          WHERE v.id = ANY($1::uuid[]) AND v.merged_into_vehicle_id IS NOT NULL LIMIT 1`,
        [ids],
      );
      if (duplicate.rows[0]) {
        throw new ApiError(409, "A vehicle archived by merging cannot be restored here. Use Merge History reversal in Vehicle Management.");
      }
      const vinClash = await client.query<{ id: string }>(
        `SELECT b.id FROM vehicles a JOIN vehicles b
            ON b.id <> a.id AND b.deleted_at IS NULL
           AND regexp_replace(upper(b.vin), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(a.vin), '[^A-Z0-9]', '', 'g')
          WHERE a.id = ANY($1::uuid[]) AND a.duplicate_exception_reason IS NULL
          LIMIT 1`,
        [ids],
      );
      if (vinClash.rows[0]) {
        throw new ApiError(409, "Another active vehicle has the same VIN. Restore it from Archived Vehicles after duplicate review.");
      }
    }
    let affectedIds: string[] | undefined;
    if (type === "title_record") {
      const linked = await client.query<{ vehicle_id: string }>(
        "SELECT vehicle_id FROM title_records WHERE id = ANY($1::uuid[])",
        [ids],
      );
      affectedIds = Array.from(new Set([...ids, ...linked.rows.map((row) => row.vehicle_id)]));
    }
    await applyRestore(client, type, ids, actor);
    if (type === "vehicle") {
      await client.query(
        `INSERT INTO vehicle_lifecycle_audit (vehicle_id, event_type, actor_id, actor_name, actor_email, reason, details)
         SELECT v.id, 'vehicle.restored', $2, $3, $4, NULL, jsonb_build_object('source', 'bulk', 'vehicle', concat_ws(' ', v.year, v.make, v.model), 'vin', v.vin)
           FROM vehicles v WHERE v.id = ANY($1::uuid[])`,
        [ids, actor.id, actor.name, actor.email],
      );
    }
    await insertBulkAudit(client, actor, "bulk.restore", type, "restore", items);
    const count = items.length;
    return {
      ok: true as const,
      action: "restore" as const,
      recordType: type,
      processed: count,
      requested: ids.length,
      ids,
      ...(affectedIds ? { affectedIds } : {}),
      message: `Restored ${count} ${recordLabel(type, count)}. ${count} of ${ids.length} records processed.`,
    };
  });
}

export async function permanentDeleteBulkRecords(
  actor: SessionUser,
  rawType: unknown,
  rawIds: unknown,
  options: { confirm?: unknown; deletedOnly?: unknown } = {},
): Promise<BulkOperationResult> {
  if (!canBulkPermanentDelete(actor.role)) {
    throw new ApiError(403, "Only administrators can permanently delete records.");
  }
  if (options.confirm !== true) {
    throw new ApiError(400, "Confirm permanent deletion before continuing.");
  }
  const type = parseBulkRecordType(rawType);
  if (type === "vehicle" && !isMasterAdminRole(actor.role)) {
    throw new ApiError(403, "Permanent vehicle deletion is restricted to Master Admin.");
  }
  const ids = parseBulkIds(rawIds);
  const deletedOnly = options.deletedOnly === true;

  const outcome = await withTransaction(async (client) => {
    const items = await loadItems(client, type, ids, deletedOnly ? "deleted" : "any", true);
    if (items.length !== ids.length) {
      throw new ApiError(
        409,
        `No records were deleted (0 of ${ids.length}). ${
          deletedOnly
            ? "Some selected records were not found in Recently Deleted or are no longer archived."
            : "Some selected records were not found."
        } The database was not changed.`,
      );
    }
    const analyses = await analyzeItems(client, type, items);
    const blocked = analyses.filter((analysis) => analysis.deleteBlock);
    if (blocked.length > 0) {
      throw new ApiError(
        409,
        `No records were deleted (0 of ${ids.length}). ${blocked
          .map((analysis) => `${analysis.item.label}: ${analysis.deleteBlock}`)
          .join(" ")} The database was not changed.`,
      );
    }

    const storagePaths: string[] = [];
    switch (type) {
      case "vehicle":
        await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "customer":
        await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "title_record":
        throw new ApiError(409, "Title records cannot be permanently deleted separately from their vehicle.");
      case "title_activity":
        await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "transfer":
        await client.query("DELETE FROM customer_transfers WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "dealer":
        await client.query("DELETE FROM dealers WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "expense":
        await client.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "time_entry":
        await client.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [ids]);
        break;
      case "attachment":
        for (const item of items) {
          if (item.storagePath) storagePaths.push(item.storagePath);
        }
        await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [ids]);
        break;
    }
    await insertBulkAudit(client, actor, "bulk.purge", type, "permanent_delete", items);
    return { count: items.length, storagePaths };
  });

  // Storage cleanup runs after the database commit. A storage failure cannot
  // leave the database half-updated; it only leaves an unreferenced private file.
  for (const path of outcome.storagePaths) {
    try {
      await deleteStoredDocument(path);
    } catch (error) {
      console.error("[bulk-actions] stored file cleanup failed", path, error);
    }
  }

  const count = outcome.count;
  return {
    ok: true as const,
    action: "delete" as const,
    recordType: type,
    processed: count,
    requested: ids.length,
    ids,
    message: `Permanently deleted ${count} ${recordLabel(type, count)}. ${count} of ${ids.length} records processed.`,
  };
}

export async function listDeletedRecords(actor: SessionUser): Promise<DeletedRecordRow[]> {
  if (!canBulkRestore(actor.role)) {
    throw new ApiError(403, "Only administrators can view Recently Deleted.");
  }

  const [vehicles, customers, titleRecords, titleActivities, transfers, dealers, expenses, timeEntries, attachments] =
    await Promise.all([
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT v.id, concat_ws(' ', v.year, v.make, v.model) AS label, 'VIN ' || v.vin AS detail,
                v.deleted_at, u.name AS deleted_by_name
           FROM vehicles v LEFT JOIN users u ON u.id = v.deleted_by
          WHERE v.deleted_at IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM title_records tr WHERE tr.vehicle_id = v.id AND tr.deleted_at IS NOT NULL
            )`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT c.id,
                COALESCE(NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number) AS label,
                concat_ws(' · ', c.customer_number, c.phone, c.email) AS detail,
                c.archived_at AS deleted_at, u.name AS deleted_by_name
           FROM customers c LEFT JOIN users u ON u.id = c.archived_by
          WHERE c.archived_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT tr.id, concat_ws(' ', v.year, v.make, v.model) AS label, 'VIN ' || v.vin AS detail,
                tr.deleted_at, u.name AS deleted_by_name
           FROM title_records tr
           JOIN vehicles v ON v.id = tr.vehicle_id
           LEFT JOIN users u ON u.id = tr.deleted_by
          WHERE tr.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT t.id, concat_ws(' ', v.year, v.make, v.model) AS label,
                t.transaction_type || ' · ' || t.transaction_date::text AS detail,
                t.deleted_at, u.name AS deleted_by_name
           FROM title_transactions t
           JOIN vehicles v ON v.id = t.vehicle_id
           LEFT JOIN users u ON u.id = t.deleted_by
          WHERE t.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT ct.id,
                COALESCE(NULLIF(trim(ct.customer_name), ''), NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''), 'Customer title transfer') AS label,
                v.vin || ' · ' || ct.status AS detail,
                ct.deleted_at, u.name AS deleted_by_name
           FROM customer_transfers ct
           JOIN vehicles v ON v.id = ct.vehicle_id
           LEFT JOIN customers c ON c.id = ct.customer_id
           LEFT JOIN users u ON u.id = ct.deleted_by
          WHERE ct.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT d.id, d.name AS label,
                NULLIF(concat_ws(', ', NULLIF(trim(concat_ws(', ', d.city, d.state)), ''), d.phone, d.email), '') AS detail,
                d.deleted_at, u.name AS deleted_by_name
           FROM dealers d LEFT JOIN users u ON u.id = d.deleted_by
          WHERE d.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT e.id, e.description AS label, '$' || e.amount::text || ' · ' || e.expense_date::text AS detail,
                e.deleted_at, u.name AS deleted_by_name
           FROM expenses e LEFT JOIN users u ON u.id = e.deleted_by
          WHERE e.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT te.id, COALESCE(owner.name, 'Timesheet entry') AS label,
                to_char((te.clock_in AT TIME ZONE '${BUSINESS_TIMEZONE}'), 'YYYY-MM-DD HH24:MI') AS detail,
                te.deleted_at, u.name AS deleted_by_name
           FROM time_entries te
           LEFT JOIN users owner ON owner.id = te.user_id
           LEFT JOIN users u ON u.id = te.deleted_by
          WHERE te.deleted_at IS NOT NULL`,
      ),
      query<{ id: string; label: string; detail: string | null; deleted_at: unknown; deleted_by_name: string | null }>(
        `SELECT a.id, a.original_filename AS label, a.entity_type || ' · ' || a.category AS detail,
                a.deleted_at, u.name AS deleted_by_name
           FROM attachments a LEFT JOIN users u ON u.id = a.deleted_by
          WHERE a.deleted_at IS NOT NULL
            AND a.entity_type NOT IN ('bmv_requirement', 'bmv_library_form', 'payment')`,
      ),
    ]);

  const groups: Array<{ type: BulkRecordType; rows: typeof vehicles }> = [
    { type: "vehicle", rows: vehicles },
    { type: "customer", rows: customers },
    { type: "title_record", rows: titleRecords },
    { type: "title_activity", rows: titleActivities },
    { type: "transfer", rows: transfers },
    { type: "dealer", rows: dealers },
    { type: "expense", rows: expenses },
    { type: "time_entry", rows: timeEntries },
    { type: "attachment", rows: attachments },
  ];

  return groups
    .flatMap(({ type, rows }) =>
      rows.map((row) => ({
        id: row.id,
        recordType: type,
        label: row.label,
        detail: row.detail,
        deletedAt: isoOrNull(row.deleted_at) ?? new Date(0).toISOString(),
        deletedByName: row.deleted_by_name,
      })),
    )
    .sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime())
    .slice(0, 300);
}

