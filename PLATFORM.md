# VIP Motors Platform Guide

Shared reference for agents and developers. Read this before you change the app.
For user-facing feature details, see `README.md`.

## What this is

A small internal web app for VIP Motors. It tracks vehicles, titles, title
history, dealer handoffs, customer title transfers, timesheets and expenses.
Keep it simple. Do not add new modules unless the user asks.

## Stack

- Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS
- PostgreSQL through `pg` (Neon in production, pooled `DATABASE_URL` for runtime)
- Vercel Blob (private) for uploaded files, through server routes only
- Auth: email + password (`bcryptjs`), signed HTTP-only cookie (`jose`), optional TOTP 2FA
- VIN decode: NHTSA vPIC API (no key)
- Excel export: `exceljs`
- Hosting: Vercel. Production branch: `main`.

## Commands

```bash
npm install
npm run dev            # local dev server
npm run typecheck      # tsc --noEmit
npm run test:file-headers
npm run build          # production build
npm run db:migrate     # apply db/migrations in order
npm run db:backup      # pg_dump custom-format backup to backups/
```

`vercel-build` runs `node scripts/migrate.mjs && next build`. Migrations run
automatically on deploy. Always back up production before a schema change.

## Environment variables

| Name | Use |
| --- | --- |
| `DATABASE_URL` | Pooled runtime connection string |
| `DATABASE_URL_UNPOOLED` | Direct connection for migrations and backups (falls back to `DATABASE_URL`) |
| `AUTH_SECRET` | 32+ characters; signs sessions and reset tokens, encrypts 2FA secrets |
| `BLOB_READ_WRITE_TOKEN` | Private Blob token. Uploads need it; the rest of the app works without it. |
| `INITIAL_ADMIN_EMAIL` | Only email allowed to run first-time `/setup` |

Do not commit secrets. Do not read real values into logs or replies.

## Repo map

- `app/(app)/` — signed-in pages: `dashboard`, `vehicles`, `transfers`, `dealers`, `timesheet`, `expenses`, `settings/account`, `settings/admin`, `account/security`, `admin/security`
- `app/api/` — route handlers grouped by resource (`vehicles`, `vehicles/[id]/title`, `vehicles/[id]/transactions`, `dealers`, `customers`, `transfers`, `timesheet`, `timesheet/clock`, `timesheet/entries/[id]`, `expenses`, `attachments`, `attachments/[id]/file`, `export/timesheet`, `export/expenses`, `vin/decode`, `users`, `auth/*`, `account/2fa/*`, `admin/security/*`, `setup`)
- `app/login`, `app/setup`, `app/forgot-password`, `app/reset-password` — public auth pages
- `components/` — client UI (`AppShell`, `VehicleForm`, `TitleRecordForm`, `TransactionForm`, `TransferForm`, `TimesheetClient`, `ExpenseForm`, `DealersManager`, `AttachmentManager`, pickers, `Badge`)
- `lib/` — domain logic and helpers (see table below)
- `db/migrations/` — ordered SQL migrations; `schema_migrations` records applied files
- `scripts/` — `migrate.mjs`, `backup.mjs`, `test-file-headers.mjs`
- `legacy` schema — old tables kept after migration 016. The app never reads them. Do not drop them without the owner's approval.

Key `lib/` modules:

| File | Owns |
| --- | --- |
| `db.ts` | `query()`, `withTransaction()`, `getPool()`; parses SQL `date` as `YYYY-MM-DD` strings and `bigint` as numbers |
| `api.ts` | `ApiError`, `apiHandler()`, `readJson()`, rate limiting |
| `auth.ts` | Session, `getCurrentUser()`, `requireUser()`, `requireAdmin()`, `requireMasterAdmin()`, page guards |
| `roles.ts` | Role checks (`canSupervise` = manager/admin/master_admin) |
| `constants.ts` | Allowed values, labels, statuses, categories, US states |
| `validation.ts` | Text, date, UUID, VIN helpers |
| `vehicles.ts`, `titles.ts`, `transfers.ts`, `dealers.ts`, `customers.ts`, `expenses.ts`, `timesheet.ts`, `dashboard.ts` | Domain queries and rules |
| `attachments.ts`, `blob.ts`, `document-paths.ts`, `file-response.ts` | Upload, metadata, download headers, delete |
| `audit.ts`, `two-factor.ts`, `security-policy.ts`, `password.ts` | Preserved security features |

## Data model (public schema)

- `users`, `password_reset_tokens`, `user_recovery_codes`, `auth_challenges`, `auth_attempts`, `security_settings`, `audit_log` — auth and security; keep compatible.
- `customers` — id, `customer_number` (`CUS-######`), `first_name`, `last_name`, phone, email, address fields, notes. API and `lib/customers.ts` expose a combined `name`.
- `dealers` — unique case-insensitive name, contact, phone, email, address fields, notes.
- `vehicles` — unique VIN, year, make, model, trim, body style, exterior color, optional deal number, optional customer, `dealership_location`, `vehicle_location`, status, notes. Vehicle location is separate from title location.
- `title_records` — exactly one per vehicle (`vehicle_id` unique). Status, state, number, holder, location, received/sent/returned dates, tracking number, notes.
- `title_transactions` — append-only history. One row per event. Never update or delete existing rows to "fix" history; record a new transaction.
- `customer_transfers` — vehicle, customer, customer name/phone, deal number, current/destination title state, date requested/submitted, BMV receipt, date completed, status, notes.
- `time_entries` — one per shift; `original_clock_in` / `original_clock_out` stay fixed. Partial unique index allows one open shift (`clock_out IS NULL`) per user.
- `time_entry_audits` — creation, correction and deletion snapshots with reason and actor.
- `expenses` — date, description, category, amount, payment method, optional vehicle, `vin_text`, optional dealer, optional title transaction, notes.
- `attachments` — polymorphic (`entity_type`, `entity_id`) for `vehicle`, `title_record`, `title_transaction`, `customer_transfer`, `expense`. File bytes stay in Blob; `storage_path` is the Blob pathname.

Allowed values live in `lib/constants.ts`. Change them there, not in pages.

## Domain rules (do not break)

1. **Title history is permanent.** `createTitleTransaction()` inserts a new row, reads the current title record under `FOR UPDATE`, stores `previous_holder`/`previous_location`, and then updates the title record. Status mapping is in `lib/titles.ts` (`titleStatusFor`) and `TRANSACTION_TITLE_STATUS`.
2. **Dealer handoff auto-saves dealers.** `findOrCreateDealer()` saves a new dealer (matched by case-insensitive name) and links `dealer_id` on the transaction. Selecting a saved dealer fills location as `Name — City, ST` when city is present.
3. **Completing a customer transfer is idempotent.** `applyCustomerTransferCompletion()` checks for an existing transaction with that `customer_transfer_id`. It adds one `customer_title_transfer` row and sets the title record to holder/location `Customer`, status `with_customer`, destination state, and a return date if empty.
4. **Timesheets:** staff see only their own entries. `canSupervise()` roles can list any user, view totals, add entries for others, correct and delete entries. Every correction and deletion requires a reason and writes `time_entry_audits`. Never change `original_clock_in` / `original_clock_out`. Never auto-close an open shift. Timesheet dates and totals use `America/New_York` (`TIMEZONE` in `lib/timesheet.ts`).
5. **Expenses:** any signed-in user can add and edit. Delete is limited to `canSupervise()` roles and writes an audit event. Deleting an expense deletes its Blob receipts first.
6. **Attachments:** upload through `POST /api/attachments` (multipart: `entityType`, `entityId`, `category`, `file`). Server checks owner row exists, MIME type (PDF, JPG, PNG, HEIC, XLSX, XLS, CSV), size ≤ 25 MB. Downloads go through `GET /api/attachments/:id/file` with auth and `fileRouteHeaders()`. Never expose Blob paths publicly.
7. **Vehicles:** VIN is normalized and unique per standard VIN; duplicates return 409. Only `canOverrideDuplicate()` roles (manager+) may confirm a separate vehicle for the same VIN if that flow is used. VIN decoding only fills empty fields or fields that still hold the previous decoded value.
8. **Legacy data:** migration 016 copied what it could safely and left the rest in `legacy.*`. Do not delete or modify `legacy` tables in app code.

## Roles and access

| Role | Access |
| --- | --- |
| `user` (Staff) | All main modules, own timesheet, add/edit expenses |
| `manager` | Staff plus view/correct/delete any timesheet, delete expenses, duplicate-VIN override |
| `admin` | Manager plus user admin (`/settings/admin`, `/api/users`), reset links |
| `master_admin` | Admin plus security policy, security console and audit (`/admin/security`, `/api/admin/security/*`) |

Helpers: `isAdminRole()`, `isMasterAdminRole()`, `canSupervise()`, `canManageRole()` in `lib/roles.ts`. Server routes call `requireUser()` / `requireAdmin()` / `requireMasterAdmin()` and wrap work in `apiHandler()`. Pages use `requirePageUser()` / `requirePageAdmin()` / `requirePageMasterAdmin()`. Always enforce permissions on the server, not only in the UI.

New user accounts default to role `user`; only master admins can create admin-level accounts. Do not weaken password rules, 2FA enforcement, login rate limits or audit logging.

## API and UI conventions

- Route handlers return JSON `{ error, fields? }` on failure through `apiHandler()` and `ApiError`. Success responses use resource keys (`vehicle`, `vehicles`, `transaction`, `transactions`, `dealer`, `dealers`, `transfer`, `transfers`, `expense`, `expenses`, `entry`, `entries`, etc.).
- Client components call `fetch()` against `/api/...` and show `fields` errors next to inputs.
- Pages are server components under `app/(app)/`; interactive forms are client components in `components/`. `AppShell` provides navigation and the current user.
- Use the existing `SearchSelect`, `VehiclePicker`, `CustomerPicker`, `DealerPicker`, `Badge`, `AttachmentManager` components. Do not add a UI library.
- Keep the visual style plain: neutral cards, small badges, no charts or heavy animation.
- Dates sent to `<input type="date">` are `YYYY-MM-DD` strings (handled by `lib/db.ts`). Timestamps are ISO strings.
- All dynamic route parameters and IDs are validated with `isUuid()` before SQL. Use parameterized queries only.

## Migrations

- Add a new numbered file under `db/migrations/`, for example `017_<short_name>.sql`. Never edit an applied migration.
- Migrations run in file-name order, each inside a transaction (`scripts/migrate.mjs`).
- For destructive or restructuring changes, first back up, and keep old data in `legacy` or a named archive table instead of dropping it.
- Production applies migrations during `vercel-build`. Run `npm run db:backup` before deploying a migration.

## Verification checklist

Use the smallest check that covers the change:

- Type or logic change: `npm run typecheck`
- API/file route change: `npm run build` and `npm run test:file-headers`
- Schema change: run `npm run db:migrate` on a local PostgreSQL instance seeded with old data, and check copied rows
- Permission change: sign in as a staff user and confirm 403 / redirect on restricted routes
- UI change: start `npm run dev` and view the page; the build alone does not prove the UI works

Useful local test facts: Postgres 19 with `DATABASE_URL` pointing at a local database; uploads need `BLOB_READ_WRITE_TOKEN` or return 503; backup needs `pg_dump`; VIN decode needs outbound network access to NHTSA.

## Deployment notes

- Push to `main` to deploy to production on Vercel. Do not deploy unverified changes.
- The build runs migrations automatically. Confirm a backup exists first.
- After deploy, test one real file upload and download, since local runs without a Blob token cannot exercise Blob storage.
- Do not reset the production database or delete user accounts.
- Legacy old app routes and tables are gone from `main`; do not restore them without a clear request.
