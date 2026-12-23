# VIP Motors — Production Data Validation Execution Plan

Date: 2026-12-23
Status: **STOPPED — no suitable production copy or read replica is available to this session.**
Results file: **not created** (see section 3).
Script prepared and tested on synthetic QA data: `VIP_MOTORS_TITLE_PRE_MIGRATION_CHECKS.sql` (22 read-only `SELECT` statements). Synthetic QA evidence: `VIP_MOTORS_TITLE_PRE_MIGRATION_CHECKS_RESULTS.md`.

No production connection was opened. No credentials or secret values were read, decrypted, printed, or written to any file. No data was changed. No migration, deploy, merge, or delete was made.

---

## 1. Production deployment and database connection (non-secret facts)

Checked through the connected Vercel account (`tperry09@gmail.com`) and the repository code.

| Item | Value |
|---|---|
| Hosting project | `vip-motors` (Vercel project `prj_4CaTS8D0aBQ9jp1GQqHwI2j37nzA`, team `Tyler Perry's projects`, team id `team_Ao6Vyc18fTnSJvq1ibZUp1uP`) |
| Public domain | `viptitles.vercel.app` |
| Current production deployment | `dpl_5HkvJuiYdbrZ6FpRLpNj51WLr9ZZ`, state READY, promoted to production |
| Source of current production deployment | branch `feature/navigation-redesign`, commit `edf9478e3b8f9f5b647ceac666ecf421798fa105` (GitHub repo `tylperry1/VIP-Motors`) |
| Database engine | PostgreSQL on Neon (README: "Database: PostgreSQL (Neon)") |
| How the DB is attached | Neon integration for Vercel. Integration store `store_Z2ZolQK2F5SoQFu2`, integration id `icfg_iHPrZIQ1VOkTzJtI55QfLPao` |
| Runtime connection path | Single `pg.Pool` in `lib/db.ts`, using environment variable `DATABASE_URL`. No second pool or alternate runtime path exists. |
| Migration/backup connection path | `scripts/migrate.mjs` and `scripts/backup.mjs` use `DATABASE_URL_UNPOOLED`, then `DATABASE_URL` as fallback |
| Env keys present in the Vercel production environment (values are encrypted; not read) | `DATABASE_URL_UNPOOLED`, `NEON_PROJECT_ID`, `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_PRISMA_URL`, `POSTGRES_DATABASE`, `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `PGDATABASE`, `PGHOST`, `PGUSER`, `PGPASSWORD`, `BLOB_READ_WRITE_TOKEN` |

Notes:

- The exact host name, database name, user, and password are stored only as encrypted Vercel environment values (marked `encrypted` / `integration-store-secret`). They were not decrypted. The exact endpoint can be read in the Neon console or the Vercel project's Environment Variables page by the owner.
- The repository is a **public** GitHub repository. The audit branch is therefore public. This matters for the report content; see section 7.
- The local `.env.local` in this workspace points to `127.0.0.1` (the local QA PostgreSQL instance). It is not the production connection.

## 2. Is a production backup, read replica, or secure copy available?

**No, not available to this session.** Evidence:

1. **No backup file in the workspace.** No `.dump` or SQL backup file exists in the project. `backups/` is created only by `npm run db:backup` and is not present.
2. **No access to the Neon console or Neon API.** The only connected integration is Vercel. Vercel exposes the encrypted application env vars, not Neon branches, backups, or point-in-time restore windows.
3. **No read replica or copy endpoint in the environment inventory.** The production env holds one primary Neon connection set (pooled and unpooled URLs plus the `PG*` parts). No separate replica or validation-copy variable is configured.
4. **Backup status cannot be checked without DB access.** The app records backup runs in `system_backup_runs` and shows them on System Health, and README says `npm run db:backup` and Neon point-in-time restore both work. Whether a backup ran recently, and whether a restore was tested, is not visible from Vercel or the repository.
5. **The only way to reach production data from here would be to decrypt the production `DATABASE_URL`** and connect directly to the live database. That is excluded by the assignment rules: it exposes a production secret to tool output, and it is not an isolated copy or read replica. I did not do it.

Per the assignment ("If a suitable production copy or read replica is not available, STOP"), the run stops here. `VIP_MOTORS_PRODUCTION_DATA_VALIDATION_RESULTS.md` is not created. All counts from previous testing remain **synthetic QA fixture** results, not dealership data.

## 3. What is required to continue (owner action)

Choose **one** of these. Option A is preferred.

### Option A (preferred) — Neon branch of production

1. In the Neon console, open the project linked to `vip-motors` (integration store `store_Z2ZolQK2F5SoQFu2`).
2. Create a branch from the production branch `main` at the current time (or at a recent point in time you accept as the review snapshot). Note the branch name and the snapshot timestamp.
3. On that branch, create (or use) a role with **read-only access**:
   `CREATE ROLE validation_ro LOGIN PASSWORD '<generated>'; GRANT CONNECT ON DATABASE <db> TO validation_ro; GRANT USAGE ON SCHEMA public TO validation_ro; GRANT SELECT ON ALL TABLES IN SCHEMA public TO validation_ro;`
4. Copy the **branch** connection string (host contains the branch endpoint, not production). Do not use the production connection string.
5. Save it in Freebuff under **Settings → Project settings → Secrets** as a new secret named `PROD_VALIDATION_DATABASE_URL`. Do **not** paste it in chat and do not put it in a file in the repository.

### Option B — Restore a recent production backup into an isolated database

1. Take or locate the newest Neon backup / point-in-time restore and restore it into a **new, separate** Neon project or branch (never over production).
2. Confirm the restore time and that key tables have expected row counts.
3. Create a read-only role as in Option A and save its connection string as `PROD_VALIDATION_DATABASE_URL` in Freebuff project secrets.

### Option C — Neon read replica

1. If the Neon plan supports read replicas, create or identify the read replica endpoint.
2. Create a read-only role on it and save that connection string as `PROD_VALIDATION_DATABASE_URL` in Freebuff project secrets.

### Minimum conditions for the copy

- It is **isolated** from production: a Neon branch, restored copy, or replica — never the primary with a write-capable role.
- It was created from production **at or after** a known date. State the snapshot date/time. A copy older than about 24 hours should be refreshed first.
- The connection uses a role with **only** `SELECT` rights, or at minimum the connection is made inside `BEGIN TRANSACTION READ ONLY` (the runner already does this).
- The host accepts TLS connections from the Freebuff runner and the role can log in.
- The secret is stored only in Freebuff project secrets (or another secret manager), never in GitHub, chat, or a file in the repo.
- The owner confirms in writing that the copy is ready and gives the snapshot timestamp.

What I need from you to start: confirmation that one of the above is ready, the snapshot date/time, and the secret name `PROD_VALIDATION_DATABASE_URL` saved in Freebuff project secrets (only the name, not the value).

## 4. Execution steps once access is provided

1. **Preflight (no writes):** confirm `PROD_VALIDATION_DATABASE_URL` exists, connect, and check:
   - `current_database()`, `inet_server_addr()` (or host), `current_user`, and whether the role is superuser or read-only.
   - `SHOW transaction_read_only` inside a read-only transaction.
   - `schema_migrations` list and count: confirm which migrations are applied to the snapshot. Record the newest migration name.
2. **Stop checks:**
   - Stop if the host equals the production endpoint shown in the Neon console, or if the role can write and the target is not isolated.
   - Stop if the database fails to prove read-only (`BEGIN TRANSACTION READ ONLY` succeeds, and a `CREATE TEMP TABLE` probe is not needed or fails by policy).
   - If a statement fails with a missing column or table, record it as a schema mismatch and continue with the remaining statements (savepoint per statement).
3. **Run the validation script:** execute `VIP_MOTORS_TITLE_PRE_MIGRATION_CHECKS.sql` against the copy inside `BEGIN TRANSACTION READ ONLY ... ROLLBACK`. The runner splits statements correctly (string literals and comments respected), runs a savepoint per statement, and records every result set and error.
4. **Record:** every summary count and every detail row returned, the snapshot timestamp, the migration level of the snapshot, and the runtime.
5. **Compare:** show the synthetic QA fixture results beside the real counts, clearly labelled, so no synthetic number is mistaken for a dealership fact.
6. **Stop if anything looks like production:** do not write, fix, merge, delete, migrate, or deploy. Any corrective action waits for owner approval.

Expected runtime: under one minute for the 22 statements on a dealership-sized database.

## 5. What will be checked

The existing script, unchanged:

| Section | Check | Queries |
|---|---|---|
| 1 | Duplicate deal numbers (same location and any location), with listing of every row in each duplicate group | 1A, 1B, 1C |
| 2 | Unassigned / unverified title locations: empty, placeholder "Unknown / Needs Verification", or `physical_location_verified = false`; summary by dealership and detail rows | 2A, 2B, 2C, 2D |
| 3 | Legacy role accounts (`role = 'user'` and/or `role_key` NULL): summary, role distribution, account listing | 3A, 3B, 3C |
| 4 | Active vehicles with no linked deal (`deal_id` NULL): summary, by dealership, listing with free-text deal number check | 4A, 4B, 4C |
| 5 | Inconsistent deal relationships: both pointers disagree, vehicle→deal and deal→vehicle; deals pointing at missing or soft-deleted vehicles; duplicate relationships (one vehicle ↔ many deals, one deal ↔ many active vehicles) | 5A–5I |

### Additional integrity issues (item 8 of the assignment)

Section 5 was added for this purpose. The run will also surface, without extra queries:

- deals pointing to soft-deleted vehicles (5E/5F);
- one vehicle with several deals and one deal with several vehicles (5G–5I);
- deals with an empty `vehicle_id` even when a vehicle points back to them (5C/5D);
- title records with `physical_location` set but never verified (2C/2D).

Schema facts that already shape the result: `deals.vehicle_id` and `vehicles.deal_id` are foreign keys (`ON DELETE SET NULL`), so "missing row" pointers cannot exist while the keys are in place; those checks return 0 unless the schema differs on production.

If the snapshot has a different schema, the reported mismatch list becomes part of the result and no assumptions about production schema are made.

## 6. Report contents (when the run happens)

`VIP_MOTORS_PRODUCTION_DATA_VALIDATION_RESULTS.md` will contain:

1. Snapshot identity: Neon branch / restored copy / replica, snapshot timestamp, migration level, database size, run time. No connection strings, hosts, user names, or secrets.
2. Method: read-only transaction, `ROLLBACK`, savepoint handling, statement count, errors, schema mismatches.
3. **Actual production counts** for every summary query, in a table with clear column names.
4. **Affected records** for every detail query: record IDs, VIN, vehicle label, deal number, location name, title status, user name/email/role (as needed), with a plain explanation of each finding.
5. The additional integrity issues from section 5.
6. A separate "Synthetic QA reference" table (from `VIP_MOTORS_TITLE_PRE_MIGRATION_CHECKS_RESULTS.md`), clearly marked as synthetic, never mixed with actual counts.
7. Limits and items not checked.

## 7. Handling of sensitive results

- The GitHub repo `tylperry1/VIP-Motors` is public. Pushing real customer names, emails, VINs, or employee details there would publish personal data.
- Therefore the **full** results report with production identifiers will be delivered as a private report (Freebuff artifact or a private location you choose), not committed to the public branch.
- The audit branch will get a **redacted** results summary (aggregate counts and per-finding explanations, with names, emails, VINs, and IDs removed or replaced by counts) only if you approve. Alternatively, you may change repo visibility or give a private repository for the full report.
- No credentials, connection strings, or password material go into any report.

## 8. Approval and next steps

1. Owner chooses Option A, B, or C and prepares the isolated copy.
2. Owner saves the read-only connection string as `PROD_VALIDATION_DATABASE_URL` in Freebuff project secrets and confirms the snapshot date/time.
3. I run preflight, then the script, then write the private results report and the redacted branch summary.
4. Owner reviews actual findings and decides any corrective action separately. No merge, delete, migration, or code change happens from this plan.

**Blocked now on:** an isolated production copy / read replica and its read-only connection secret. Without them, the actual state of dealership data remains unknown; this report makes no claim about it.
