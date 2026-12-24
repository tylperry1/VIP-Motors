/**
 * Read-only document reconciliation audit.
 * Prints counts only and writes a local JSON report outside version control.
 * Never deletes, merges or updates records.
 */
import pg from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const storageDir = process.env.LOCAL_FILE_STORAGE_DIR?.trim() || "";
const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const reportPath = process.env.DOCUMENT_AUDIT_REPORT || "/tmp/vip-document-reconciliation.json";

async function q(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}

async function main() {
  const totals = (await q(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS active,
            COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS archived
       FROM attachments`,
  ))[0] ?? { total: 0, active: 0, archived: 0 };
  const byEntity = await q(
    `SELECT entity_type, COUNT(*)::int AS count
       FROM attachments
      WHERE deleted_at IS NULL
      GROUP BY entity_type
      ORDER BY entity_type`,
  );
  const ownership = (await q(
    `SELECT COUNT(*) FILTER (WHERE entity_type IN ('title_transaction','title_record','vehicle') AND vehicle_id IS NULL)::int AS missing_vehicle_link,
            COUNT(*) FILTER (WHERE vehicle_id IS NULL)::int AS no_vehicle_id_any_type,
            COUNT(*) FILTER (WHERE content_sha256 IS NULL)::int AS missing_content_hash,
            COUNT(*) FILTER (WHERE superseded_at IS NOT NULL)::int AS replaced_versions,
            COUNT(*) FILTER (WHERE parent_attachment_id IS NOT NULL)::int AS versioned_documents
       FROM attachments
      WHERE deleted_at IS NULL`,
  ))[0] ?? {};
  const links = (await q(
    `SELECT COUNT(*)::int AS active_links,
            COUNT(DISTINCT attachment_id)::int AS linked_documents
       FROM attachment_transaction_links
      WHERE unlinked_at IS NULL`,
  ))[0] ?? {};
  const sharedViaLink = await q(
    `SELECT a.id, COUNT(l.id)::int AS link_count
       FROM attachments a
       JOIN attachment_transaction_links l ON l.attachment_id = a.id AND l.unlinked_at IS NULL
      WHERE a.deleted_at IS NULL
      GROUP BY a.id
     HAVING COUNT(l.id) > 1`,
  );
  const history = await q(
    `SELECT action, COUNT(*)::int AS count
       FROM attachment_history
      GROUP BY action
      ORDER BY action`,
  );
  const storagePathDuplicates = await q(
    `SELECT storage_path, COUNT(*)::int AS count
       FROM attachments
      GROUP BY storage_path
     HAVING COUNT(*) > 1`,
  );
  const possibleFilenameDuplicates = await q(
    `SELECT lower(original_filename) AS filename, COUNT(*)::int AS count
       FROM attachments
      WHERE deleted_at IS NULL
      GROUP BY lower(original_filename)
     HAVING COUNT(*) > 1
      ORDER BY count DESC
      LIMIT 20`,
  );
  const dbHashDuplicates = await q(
    `SELECT content_sha256, COUNT(*)::int AS count
       FROM attachments
      WHERE deleted_at IS NULL AND content_sha256 IS NOT NULL
      GROUP BY content_sha256
     HAVING COUNT(*) > 1`,
  );

  const tableForEntity = {
    vehicle: "vehicles",
    title_record: "title_records",
    title_transaction: "title_transactions",
    title_submission_batch: "title_submission_batches",
    customer_transfer: "customer_transfers",
    expense: "expenses",
    customer: "customers",
    bmv_requirement: "bmv_workflow_requirements",
    bmv_library_form: "bmv_library_forms",
    payment: "employee_payments",
    dealer: "dealers",
    deal: "deals",
    contact: "contacts",
    bmv_office: "bmv_locations",
  };
  const orphans = [];
  for (const row of byEntity) {
    const table = tableForEntity[row.entity_type];
    if (!table) continue;
    const countRows = await q(
      `SELECT COUNT(*)::int AS count
         FROM attachments a
        WHERE a.deleted_at IS NULL
          AND a.entity_type = $1
          AND NOT EXISTS (SELECT 1 FROM public.${table} t WHERE t.id = a.entity_id)`,
      [row.entity_type],
    );
    const count = Number(countRows[0]?.count ?? 0);
    if (count > 0) orphans.push({ entity_type: row.entity_type, count });
  }

  let storage = { checked: false, mode: hasBlobToken ? "remote_blob_not_opened" : storageDir ? "local" : "not_configured", missing_files: 0, files_hashed: 0, unreadable_files: 0 };
  const hashGroups = new Map();
  if (storageDir && !hasBlobToken) {
    storage.checked = true;
    const rows = await q("SELECT id, storage_path FROM attachments WHERE deleted_at IS NULL");
    for (const row of rows) {
      const filePath = path.join(storageDir, row.storage_path);
      try {
        const data = await fs.readFile(filePath);
        storage.files_hashed += 1;
        const digest = crypto.createHash("sha256").update(data).digest("hex");
        const group = hashGroups.get(digest) ?? [];
        group.push({ attachment_id: row.id, storage_path: row.storage_path });
        hashGroups.set(digest, group);
      } catch (error) {
        if (error?.code === "ENOENT") storage.missing_files += 1;
        else storage.unreadable_files += 1;
      }
    }
  }
  const localHashDuplicates = Array.from(hashGroups.entries())
    .filter(([, items]) => items.length > 1)
    .map(([sha256, items]) => ({ sha256, count: items.length, attachment_ids: items.map((item) => item.attachment_id) }));

  const report = {
    generated_at: new Date().toISOString(),
    totals,
    by_entity_type: byEntity,
    ownership,
    transaction_links: { ...links, multi_transaction_documents: sharedViaLink.length },
    history,
    storage,
    reconciliation: {
      orphaned_documents: orphans,
      duplicate_storage_paths: storagePathDuplicates,
      exact_content_duplicates_from_db: dbHashDuplicates.map((row) => ({ count: row.count })),
      exact_content_duplicates_from_local_files: localHashDuplicates.map((row) => ({ count: row.count })),
      possible_filename_duplicates: possibleFilenameDuplicates.map((row) => ({ filename: row.filename, count: row.count })),
    },
  };
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

try {
  await main();
} finally {
  await pool.end();
}
