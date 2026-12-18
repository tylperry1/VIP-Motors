# VIP Motors Title Tracker

Simple vehicle and title tracking for VIP Motors.

- **Framework:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS
- **Database:** PostgreSQL (Neon)
- **File storage:** Vercel Blob (private). Files are served only through authenticated routes.
- **Auth:** email + password (bcrypt), signed HTTP-only session cookie, optional 2FA (TOTP), password reset links
- **VIN decoding:** NHTSA vPIC API (server-side, no API key)
- **Hosting:** Vercel

## Screens

Main navigation:

1. **Dashboard** (`/dashboard`) — vehicle count, titles held by VIP Motors, titles with another dealer, titles waiting to be received, outstanding customer transfers, recent title transactions, recent activity, clock-in status, hours this week and expenses this month.
2. **Vehicles & Titles** (`/vehicles`, `/vehicles/new`, `/vehicles/:id`) — the primary module. Add a vehicle by VIN; the VIN decoder fills year, make, model, trim, body style and shows extra decoded details. Correct or complete fields, save, then edit the title record and record title transactions from the vehicle page. Vehicle location and title location are separate fields.
3. **Customer Title Transfers** (`/transfers`, `/transfers/new`, `/transfers/:id`) — track title transfers to customers. Filter by outstanding transfers. A completed transfer updates the vehicle's title record (holder and location "Customer") and adds a Customer Title Transfer entry to the title history.
4. **Dealers** (`/dealers`) — saved dealer directory. Dealers entered during a title handoff are saved automatically.
5. **Timesheet** (`/timesheet`) — clock in/out, manual entries, break minutes, daily/weekly/monthly/range totals, history, manager corrections with an audit history, Excel export.
6. **Expenses** (`/expenses`, `/expenses/new`, `/expenses/:id`) — expense tracker with receipts, optional vehicle/VIN and dealer links, filters, monthly and year-to-date totals, Excel export. Delete is limited to managers and administrators and is recorded in the audit trail.

Settings:

7. **Account Settings** (`/settings/account`) — profile, link to Security & 2FA (`/account/security`).
8. **Administration** (`/settings/admin`, administrators only) — users, password reset links; master admins also get Security & 2FA policy/audit (`/admin/security`).

Auth pages: `/login`, `/setup` (first-run only), `/forgot-password`, `/reset-password`.

## What was kept and what was replaced

**Kept (working functionality preserved):**

- User accounts, passwords, bcrypt hashing, login/logout, password reset links, first-run setup.
- Session cookies (`lib/auth.ts`), role checks (`lib/roles.ts`), 2FA (`lib/two-factor.ts`, `/account/security`, `/api/account/2fa/*`), security policy (`lib/security-policy.ts`, `/admin/security`, `/api/admin/security/*`), audit log (`lib/audit.ts`, `audit_log`).
- Users API (`/api/users`, password reset links) and the users manager UI.
- VIN decoder (`/api/vin/decode`), extended to return trim, body style and extra decoded details (drive type, fuel type, engine, doors, series, manufacturer, plant country).
- Private Vercel Blob storage (`lib/blob.ts`) and secure streamed file route headers (`lib/file-response.ts`).
- Database/transaction helpers (`lib/db.ts`), API helpers (`lib/api.ts`), PWA files in `public/`.

**Replaced or removed:**

- Old tables were moved, not deleted, to the `legacy` schema (see migration 016). Old navigation and modules (customers, deals, total loss, titles out, documents library, reports, import, resources, checklists, registration history, platform dashboard, system health) were removed.
- Old tables: `vehicles`, `locations`, `customers`, `customer_notes`, `customer_vehicles`, `deals`, `deal_vehicles`, `documents`, `status_history`, `title_submissions`, `expenses`, `expense_vehicles`, `total_loss_cases`, `total_loss_followups`, `record_notes`, `import_batches`, `import_reference_rows`, `resources`, `resource_versions`, `vehicle_resources`, `checklist_*`, `registration_*` now live in `legacy.*` for manual review.

## Data model (new public tables)

| Table | Purpose |
| --- | --- |
| `users` | Existing accounts (unchanged). |
| `customers` | id, `CUS-######`, name, phone, email, address, city, state, ZIP, notes. |
| `dealers` | Dealer business name (unique, case-insensitive), contact name, phone, email, address, city, state, ZIP, notes. |
| `vehicles` | Unique VIN, year, make, model, trim, body style, exterior color, optional deal number, optional customer, dealership location, vehicle location, vehicle status, notes. |
| `title_records` | One per vehicle: title status, title state, title number, current title holder, current title location, date received/sent/returned, tracking number, notes. |
| `title_transactions` | Permanent history. Never overwritten. Vehicle, type, date, previous/new holder, previous/new location, given by, received by, party type/name, dealer, customer, transfer link, tracking number, receipt/return dates, notes, created by. |
| `customer_transfers` | Vehicle, customer, customer name/phone, deal number, current/destination title state, date requested/submitted, BMV receipt, date completed, status, notes. |
| `time_entries` | User, clock in/out, break minutes, total hours, notes, original clock in/out (never changed), timestamps. Partial unique index allows only one open shift per user. |
| `time_entry_audits` | Every manual entry, correction and deletion: previous and new values, reason, who changed it, when. |
| `expenses` | Date, description, category, amount, payment method, optional vehicle, VIN text, dealer, title transaction, notes. |
| `attachments` | File metadata linked to a vehicle, title record, title transaction, customer transfer or expense. Files stay in private Blob storage. |

### Title transactions and automatic updates

Transaction types: Title Received, Title Sent, Dealer Handoff, BMV Submission, BMV Return, Customer Title Transfer, Title Correction, Title Reassignment, Other.

Saving a transaction always inserts a new row. The previous holder and location are read from the title record at save time. When the transaction moves the title, the title record's holder, location, status, dates and tracking number update automatically:

- Title Received → holder VIP Motors, status in house, date received
- Title Sent / Dealer Handoff → status sent out / with another dealer, date sent; holder defaults to Another dealer for a handoff
- BMV Submission → holder BMV, location BMV, status at BMV, date sent
- BMV Return → holder VIP Motors, status in house, date returned
- Customer Title Transfer → holder/location Customer, status with customer, date sent
- Title Correction / Other → holder and location stay unless a new value is entered
- Title Reassignment → uses the selected new holder and location

For a Dealer Handoff, select an existing dealer or choose "Add new dealer" and type the dealer details. A new dealer is saved to the directory automatically. Selecting a saved dealer shows its contact information and fills the title location with the dealer name.

### Permissions

- Staff: manage vehicles, titles, transactions, dealers, customers, transfers, expenses, own timesheet.
- Managers and administrators: also view any user's timesheet, correct or delete time entries (with reason), delete expenses, and reset user passwords (administrators).
- Only Master Admins manage security policy and view the security console.

## Migration, backup and legacy data

- Migration `db/migrations/016_simple_title_manager.sql` is additive for auth data and preserves old data:
  1. Moves the old tables to schema `legacy` (no rows deleted).
  2. Creates the new tables.
  3. Copies customers (same ids), vehicles (same ids, VIN conflicts skipped and left in `legacy.vehicles`), title records, title transaction history from recorded received/submitted/issued dates, expenses (same ids), and vehicle/expense document links into `attachments`.
  4. Rows that cannot be copied reliably stay in `legacy.*` for manual review.
- `users`, `password_reset_tokens`, `user_recovery_codes`, `auth_challenges`, `auth_attempts`, `security_settings`, `audit_log` and platform tables are not touched.
- **Backup before migrating:** run `npm run db:backup` (needs `pg_dump` and `DATABASE_URL_UNPOOLED` or `DATABASE_URL`). It writes `backups/vip-motors-<timestamp>.dump`. Neon point-in-time restore also works.
- Apply migrations with `npm run db:migrate` (or `vercel-build` on deployment).
- To review old data after migration: `SELECT * FROM legacy.vehicles;` etc.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (runtime) |
| `DATABASE_URL_UNPOOLED` | Direct connection string for migrations/backups |
| `AUTH_SECRET` | 32+ character secret signing sessions and encrypting 2FA secrets |
| `BLOB_READ_WRITE_TOKEN` | Private Vercel Blob token. Uploads need it; the rest of the app works without it. |
| `INITIAL_ADMIN_EMAIL` | Only email allowed to run first-time setup |

## Local development

```bash
npm install
cp .env.example .env.local     # fill in DATABASE_URL, AUTH_SECRET, BLOB_READ_WRITE_TOKEN
npm run db:backup              # when a database already has data
npm run db:migrate
npm run dev
```

## VIN decoder

`POST /api/vin/decode` requires a session, asks NHTSA vPIC for a complete 17-character VIN and caches the answer per server instance. The Add Vehicle form calls it when a 17-character VIN is entered (debounced, never twice for the same VIN). Decoded values only fill fields that are empty or still hold the previous decoded value, so manual corrections are never overwritten. If NHTSA does not respond or does not recognise the VIN, the form shows a notice and every field stays editable.

## Document storage

Attachments are uploaded through `POST /api/attachments` (multipart form), stored in the private Blob store under `vip-motors/attachments/<entityType>/<entityId>/`, and streamed back through `GET /api/attachments/:id/file`. PDF, JPG, PNG, HEIC, XLSX, XLS and CSV up to 25 MB are accepted. Uploads and deletes are written to the audit log. Expense deletion removes its receipts and records an audit event.

## Testing

```bash
npm run typecheck
npm run test:file-headers
npm run build
```

An end-to-end HTTP check was run against a local PostgreSQL 19 instance using a copy of the migration path (legacy tables seeded first, then migration 016): existing migrated user sign in, VIN decode, vehicle create and duplicate VIN rejection, vehicle location change, title record edit, multiple title transactions, dealer handoff updating holder/location and auto-saving a new dealer, customer transfer completion updating the title record without duplicating history, clock in/out with duplicate clock-in prevention, manual time entry, manager correction and deletion with audit rows, expense create/edit/filter/delete, both Excel exports, staff permission blocks and administrator-only pages.

Receipt upload and retrieval needs `BLOB_READ_WRITE_TOKEN`. Without the token the upload endpoint returns a clear 503 error, so test a real upload and preview in the deployed environment (or locally with a Blob token).

## Notes

- Timesheets are kept per user. Managers and administrators can view and correct any user's entries. Corrections never change `original_clock_in` / `original_clock_out`, and every change is stored in `time_entry_audits` with previous and new values and a reason.
- Active shifts are never closed automatically.
- The dashboard uses simple counts and lists; there are no charts or heavy animations.

## Platform completion (2026-12-17)

The platform-completion work is documented in `VIP_MOTORS_COMPLETION_REPORT.md` and in the addenda in `PLATFORM.md`, `VIP_MOTORS_QA_SECURITY_AUDIT.md` and `VIP_MOTORS_COMPLETION_ROADMAP.md`. Key additions:

- Per-user dealership assignments and server-side location isolation across pages, APIs, exports, attachments, dashboard and reports.
- Complete employee administration: create/edit, role changes, location assignment, activate/deactivate/reactivate, password reset links, MFA reset, session revocation and audit trail.
- Attachment authorization by parent record/location; private file downloads; payment-proof protections; audited deletions.
- Per-title earnings trigger on saved BMV submissions; duplicate submission rejection; audited reverse/restore; fixed historical earnings across rate changes.
- Durable rate limiting (`rate_limit_counters`), canonical reset-link origin (`APP_URL`), timing-safe recovery-code comparison, CSRF/origin validation on state-changing APIs.
- Break tracking on the time clock, expense receipt security, Excel + PDF exports for timesheets, expenses, weekly summaries and earnings.
- Shared global refresh control (desktop header, sidebar, mobile More) using Next.js router refresh without discarding page state.
- Additive migrations `038`–`041`; QA evidence: 966 checks passed across 11 suites, passing `tsc --noEmit` and production build. Production migration, Vercel Blob and interactive browser checks remain conditional on credentials/authorization (see completion report).
