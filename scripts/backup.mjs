#!/usr/bin/env node
/**
 * Creates a PostgreSQL custom-format backup and records safe metadata in
 * system_backup_runs for System Health. It never restores or deletes backups.
 * Usage: npm run db:backup
 * Needs pg_dump on PATH and DATABASE_URL_UNPOOLED (or DATABASE_URL).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set.");
  process.exit(1);
}

const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
let runId = null;

async function recordFailed(reason) {
  if (!runId) return;
  await client
    .query(
      `UPDATE system_backup_runs
          SET status = 'failed', completed_at = now(), failure_reason = $2
        WHERE id = $1`,
      [runId, String(reason).slice(0, 500)],
    )
    .catch(() => undefined);
}

try {
  await client.connect();
} catch (error) {
  console.error("Could not connect to record backup status:", error instanceof Error ? error.message : error);
  process.exit(1);
}

const dir = path.join(process.cwd(), "backups");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const fileName = `vip-motors-${stamp}.dump`;
const file = path.join(dir, fileName);

try {
  const started = await client.query(
    `INSERT INTO system_backup_runs (status, destination, file_name, started_at)
     VALUES ('running', $1, $2, now()) RETURNING id`,
    [process.env.BACKUP_DESTINATION_LABEL || "Local backup directory", fileName],
  );
  runId = started.rows[0].id;
} catch (error) {
  // Older databases without migration 049 can still run backups; metadata is best effort.
  console.warn("Backup metadata table is unavailable; continuing without health record.", error instanceof Error ? error.message : error);
}

const result = spawnSync(
  "pg_dump",
  [connectionString, "--format=custom", "--no-owner", "--file", file],
  { stdio: "inherit" },
);

if (result.error) {
  console.error("Could not run pg_dump:", result.error.message);
  console.error("Install the PostgreSQL client tools, or use Neon point-in-time restore, then retry.");
  await recordFailed(`pg_dump could not start: ${result.error.message}`);
  await client.end().catch(() => undefined);
  process.exit(1);
}
if (result.status !== 0) {
  console.error("pg_dump failed with exit code", result.status);
  await recordFailed(`pg_dump exited with code ${result.status}`);
  await client.end().catch(() => undefined);
  process.exit(result.status ?? 1);
}

// Integrity verification only checks that the archive is readable/listable.
// It is NOT a restore test and must not be displayed as one.
let sha256 = null;
let fileSize = 0;
let integrityVerifiedAt = null;
let verificationNotes = null;
try {
  const data = readFileSync(file);
  fileSize = statSync(file).size;
  sha256 = createHash("sha256").update(data).digest("hex");
  const restoreList = spawnSync("pg_restore", ["--list", file], { encoding: "utf8" });
  if (restoreList.status === 0) {
    integrityVerifiedAt = new Date().toISOString();
    verificationNotes = "pg_restore --list succeeded (archive readable). Restore not tested.";
  } else {
    verificationNotes = "Backup created, but pg_restore --list could not verify the archive.";
  }
} catch (error) {
  verificationNotes = `Backup created, but integrity verification failed: ${error instanceof Error ? error.message : error}`;
}

if (runId) {
  await client
    .query(
      `UPDATE system_backup_runs
          SET status = 'created', completed_at = now(), file_size_bytes = $2, sha256 = $3,
              integrity_verified_at = $4::timestamptz, verification_notes = $5, failure_reason = NULL
        WHERE id = $1`,
      [runId, fileSize, sha256, integrityVerifiedAt, verificationNotes],
    )
    .catch((error) => console.warn("Could not update backup health record:", error instanceof Error ? error.message : error));
}
await client.end().catch(() => undefined);

console.log(`Backup written to ${file}`);
console.log(integrityVerifiedAt ? "Archive integrity verified (listing only; restore not tested)." : "Backup created; archive integrity not verified.");
