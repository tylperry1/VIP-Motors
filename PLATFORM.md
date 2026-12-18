# VIP Motors Platform Guide

Canonical reference for agents and developers. Read this before changing the app.
For the release-readiness audit evidence and findings, see
`VIP_MOTORS_QA_SECURITY_AUDIT.md`. For the platform-completion evidence, see
`VIP_MOTORS_COMPLETION_REPORT.md`. For the prioritized work queue, see
`VIP_MOTORS_COMPLETION_ROADMAP.md`.

**Audit date:** 2026-12-17
**Audited baseline commit:** `d33dc60` (branch `freebuff/669dab805a795b428fc803f4`)
**Audit branch:** `audit/release-readiness`
**Audit fixes:** `9f16d84` (security fixes + QA), `9390383` (2FA security tests); documentation is in the final branch commit.
**Audit baseline automated results (migrations `001`–`033`):** 762 QA checks passed, 0 failed across 9 API/DB/page suites, plus 4 file-header checks and a passing `tsc --noEmit` and production `next build` (see Section 10). These results are the audit baseline and were not run on the later code.
**Post-baseline code covered by this guide:**
- `9ebc605` (shared dropdown UI and mobile form layout).
- `b6484f9` (migrations `034`–`037`: per-title pay from BMV submissions, user management, roles and permissions, location scope, employee privacy, timesheet approvals).
- `2239521` (migrations `038`–`041`: platform completion — restore/duplicate protection, durable rate limiting, break tracking, self-service permissions, attachment authorization, exports, refresh control, security hardening).

**Completion pass evidence (committed in `2239521`, recorded in `VIP_MOTORS_COMPLETION_REPORT.md`):** 966 QA checks passed, 0 failed across 11 suites, with `tsc --noEmit` and production `next build` passing on migrations `001`–`041` (see Section 10). Those results come from the completion report and were not re-executed for this documentation update. The 2026-12-17 audit results and findings below remain labelled as the audit baseline.

## Status labels

| Label | Meaning |
| --- | --- |
| **VERIFIED WORKING** | Executed against the application and database in the 2026-12-17 audit baseline, with passing checks. Applies to the audit baseline code only. |
| **VERIFIED BY COMPLETION PASS (reported)** | Executed by the platform-completion pass on commit `2239521` / migrations `001`–`041`, as recorded in `VIP_MOTORS_COMPLETION_REPORT.md`. Not re-executed for this guide update. |
| **IMPLEMENTED BUT NOT YET VERIFIED** | Code exists and was inspected, but no executed test has been recorded for it. |
| **IMPLEMENTED BUT NOT FULLY VERIFIED** | Code exists and was inspected, but no complete executed test covered it in the audit baseline. |
| **PARTIALLY IMPLEMENTED** | Some of the workflow exists; required parts are missing or incomplete. |
| **BROKEN** | Executed and failed with no fix applied. |
| **NOT IMPLEMENTED** | No implementation exists. |
| **BLOCKED / NEEDS DECISION** | Cannot be finalized without an owner decision on business rules or permissions. |

## 1. Project overview

VIP Motors Title Tracker is a private internal web app for VIP Motors dealerships
(IN, OH, and Cincinnati). It tracks vehicles and titles, title history, dealers,
customers, customer title transfers and temporary-tag deadlines, BMV document
workflows, timesheets with approvals and break tracking, earnings/pay (hourly
from approved time and per-title from BMV submissions), expenses, weekly reports,
bulk archive and recovery, locations and per-user dealership location scope, user
management with roles and permissions, employee data privacy, and platform
security.

Keep the existing architecture, branding, authentication, VIN decoder and
database relationships. Do not add modules without a request.

## 2. Current architecture and technology stack

- **Framework:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS
- **Database:** PostgreSQL via `pg` (pooled `DATABASE_URL` at runtime; `DATABASE_URL_UNPOOLED` for migrations/backups). Neon in production.
- **Storage:** Vercel Blob private store through server routes only (`BLOB_READ_WRITE_TOKEN`). Local development/QA uses `LOCAL_FILE_STORAGE_DIR` when configured; production requires Blob.
- **Auth:** email + password (`bcryptjs` cost 12), signed HTTP-only cookie (`jose`, HS256), optional TOTP 2FA with encrypted secret and recovery codes, database-backed login attempts, MFA lockout and durable rate limiting. Signed-in users receive a permission set and dealership location scope loaded from the database on each request.
- **Request protection:** `middleware.ts` validates Origin/`Sec-Fetch-Site` for state-changing `/api/*` requests. `lib/app-origin.ts` builds reset, invitation and recovery links from `APP_URL` (or the Vercel URL), not forwarded-host headers.
- **Rate limiting:** `checkRateLimit` counts in PostgreSQL (`rate_limit_counters`) and fails closed with 503 if the store is unavailable.
- **VIN decoder:** NHTSA vPIC API (no key), server route with in-memory cache and rate limit.
- **Documents/exports:** PDF built in-app (`lib/pdf.ts`, `lib/report-export.ts`, `fflate`), Excel via `exceljs`. Weekly summaries, timesheets, expenses and earnings support Excel and PDF export.
- **Hosting:** Vercel, production branch `main`. `vercel-build` runs migrations then builds.

Commands:

```bash
npm install
npm run dev            # local dev server
npm run typecheck      # tsc --noEmit
npm run test:file-headers
npm run build
npm run db:migrate
npm run db:backup
```

Repository map:

- `app/(app)/` — signed-in pages:
  - `dashboard`
  - `vehicles`, `vehicles/new`, `vehicles/[id]`
  - `title-records`
  - `transfers`, `transfers/new`, `transfers/[id]`
  - `title-deadlines`
  - `customers`, `customers/[id]`, `contacts`, `dealers`, `dealers/[id]`
  - `bmv-documents`, `bmv-documents/states`, `bmv-documents/library`, `bmv-documents/templates` (`new`, `[id]`), `bmv-documents/workflows` (`new`, `[id]`)
  - `timesheet`
  - `earnings`, `earnings/settings`, `earnings/history`
  - `expenses`, `expenses/new`, `expenses/[id]`
  - `weekly-summary`, `weekly-summary/reports`, `weekly-summary/reports/[revisionId]`
  - `earnings` (dashboard), `earnings/settings`, `earnings/history`, `earnings/submissions` (BMV submission review)
  - `settings/account`, `settings/admin`, `settings/admin/users` (Users & Permissions console), `settings/locations`, `settings/bmv-locations`, `settings/tag-rules`, `settings/recently-deleted`
  - `account/security`, `admin/security`
- `app/api/` — route handlers:
  - Auth/account: `auth/login`, `auth/login/mfa`, `auth/logout`, `auth/reset-password`, `setup`, `account/2fa/*`, `vin/decode`
  - Admin: `admin/security/*`, `admin/users/*`, `admin/roles/*`, `admin/activity`, `users` (POST uses the invitation flow), `users/[id]/reset-link`
  - Vehicles/titles: `vehicles`, `vehicles/[id]`, `vehicles/[id]/title`, `vehicles/[id]/transactions`, `vehicles/[id]/bmv-submission`
  - Customers/contacts/dealers/deals: `customers`, `customers/[id]`, `customers/[id]/archive`, `customers/check-duplicates`, `contacts`, `contacts/[id]`, `contacts/[id]/roles`, `contacts/[id]/merge`, `contacts/check-duplicates`, `dealers`, `dealers/[id]`, `deals`
  - Transfers/deadlines: `transfers`, `transfers/[id]`, `transfers/[id]/complete`, `transfers/[id]/overrides`, `transfers/[id]/payments`, `transfers/[id]/tag-photo`, `title-deadlines`, `title-deadlines/[id]`, `title-deadline-settings`, `tag-rules`, `tag-rules/[id]`
  - BMV: `bmv/documents/*`, `bmv/library/*`, `bmv/states/*`, `bmv/templates/*`, `bmv/workflows/*`, `bmv/options`, `bmv-locations`, `bmv-locations/[id]`
  - Locations: `locations`, `locations/[id]`, `location-filter`
  - Timesheet: `timesheet`, `timesheet/clock` (`clock_in`, `clock_out`, `break_start`, `break_end`), `timesheet/entries/[id]` (approval action)
  - Earnings: `earnings`, `earnings/rates`, `earnings/rates/[id]/correct`, `earnings/payments`, `earnings/payments/[id]`, `earnings/title-completions/[id]` (rejects changes after `034`), `earnings/submissions`, `earnings/export` (`format=xlsx|pdf`)
  - Expenses: `expenses`, `expenses/[id]`
  - Weekly summary: `weekly-summary`, `weekly-summary/submit`, `weekly-summary/export`, `weekly-summary/receipts`
  - Files, export, bulk: `attachments`, `attachments/[id]`, `attachments/[id]/file`, `export/timesheet`, `export/expenses`, `bulk-actions/preview`, `bulk-actions/archive`, `bulk-actions/restore`, `bulk-actions/delete`
- `app/login`, `app/setup`, `app/forgot-password`, `app/reset-password` — public auth pages.
- `components/` — client UI: shell/navigation (`AppShell`), `RefreshButton`, `GlobalLocation`, `RecordLocationFilter`, forms and pickers, managers (`UsersManager`, `admin/users/UsersPermissionsConsole`, `LocationsManager`, `BmvLocationsManager`, `BmvLibraryManager`, `BmvTemplatesManager`, `BmvStatesManager`, `RecentlyDeletedManager`), `AttachmentManager`, `ReceiptManager`, `EarningsPanel`, `EarningsSubnav`, `PaymentHistoryList`, `TitleCompletionActions`, `ReconcilePanel`, `SubmissionReattributeButton`, `WeeklyReportView`, `WeeklySubmitPanel`, `WeeklyTimesheetEditor`, `TimesheetClient`, `QuickClock`, `Dropdown` primitives, badges and icons.
- `lib/` — domain logic: `auth`, `access`, `permissions`, `record-scope`, `roles`, `user-management`, `user-activity`, `api`, `db`, `audit`, `password`, `two-factor`, `security-policy`, `security-reauth`, `app-origin`; `vehicles`, `titles`, `title-deadlines`, `title-deadline-calc`, `transfers`, `customers`, `customer-activity`, `customer-vehicles`, `dealers`, `deals`, `contacts`, `locations`, `location-filter`; `bmv-documents`, `bmv-locations`, `bmv-upload`, `bmv-location-format`; `timesheet`, `earnings`, `weekly-summary`, `weekly-export`, `weekly-export-source`, `weeks`, `timezone`; `expenses`, `attachments`, `blob`, `document-paths`, `file-response`, `report-export`; `bulk-actions`, `bulk-action-types`; `dashboard`, `format`, `validation`, `constants`, `pdf`, `users`.
- `db/migrations/` — ordered SQL migrations `001`–`041` (applied in filename order, each in a transaction). `034`–`037` are the post-baseline RBAC/earnings work; `038`–`041` are the completion pass. Never edit an applied migration.
- `scripts/` — `migrate.mjs`, `backup.mjs`, `test-file-headers.mjs`, and QA suites `qa-*.mjs` (including `qa-rbac-earnings.mjs`, `qa-platform-completion.mjs`, and the modern `qa-earnings.mjs`; the old completed-title suite is archived at `scripts/legacy/qa-earnings-legacy.mjs.bak`).
- `legacy` schema — old tables kept after migration 016. The app never reads them. Do not drop them without owner approval.

Environment variables:

| Name | Use |
| --- | --- |
| `DATABASE_URL` | Pooled runtime PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | Direct connection for migrations/backups (falls back to `DATABASE_URL`) |
| `AUTH_SECRET` | 32+ characters; signs sessions and reset tokens, encrypts 2FA secrets |
| `BLOB_READ_WRITE_TOKEN` | Private Vercel Blob token. Uploads need it; other features work without it. |
| `INITIAL_ADMIN_EMAIL` | Only email allowed to run first-time `/setup` |
| `APP_URL` | Canonical public URL for reset, invitation and recovery links. Recommended in production; forwarded-host headers are not trusted. |
| `VERCEL_URL` | Optional Vercel deployment URL used as the origin fallback when `APP_URL` is not set. |
| `NEXT_PUBLIC_BUSINESS_TIMEZONE` | Optional IANA timezone override; defaults to `America/New_York` |
| `LOCAL_FILE_STORAGE_DIR` | Local/QA-only file storage directory used when Blob is not configured |

Do not commit secrets or read real values into logs or reports.

## 3. Database and data relationships

All tables are in `public` unless noted. Migrations `001`–`041` are applied on deploy; never edit an applied migration.

**Auth, security, audit, users**

- `users` — name, unique case-insensitive email, bcrypt `password_hash`, base `role` (`master_admin|admin|manager|title_processor|sales_office|user`), `role_key` (assigned role key from `roles`; may be a custom role; added in `037`; NULL falls back to `role`), `is_active`, `default_location_id`, 2FA columns, `session_version` (`033`), plus `first_name`, `last_name`, `phone`, `job_title`, `hire_date`, `employee_notes`, `last_login_at`, `invitation_sent_at`, `invited_by`, `must_accept_invite`, `all_locations` (`035`).
- `roles` (`035`) — system and custom roles (`key`, `name`, `description`, `is_system`, `created_by`, `created_by_name`, timestamps). System rows: `master_admin`, `admin` (Dealership Administrator), `manager`, `title_processor`, `sales_office`, `employee`. Custom roles are created by administrators. **There is no `user` row in `roles`.**
- `permissions` (`035`) — permission catalogue (`module`, `action`, `label`, `description`, `sort_order`), unique `(module, action)`. Actions: `view`, `create`, `edit`, `delete`, `approve`, `export`, `manage`, and `view_all` (earnings and payments only).
- `role_permissions` (`035`) — grants per role with `granted_by` and `granted_at`. Migration `041` adds self-service grants for `employee`, `user`, `sales_office`, `title_processor` and `manager` (timesheets `view/create/export`; earnings `view`; expenses `view/create`; weekly summary `view/create/export`). `user` has no roles row, so those rows are not inserted for it.
- `user_locations` (`035`) — user-to-dealership-location assignment with `assigned_by`, `assigned_by_name`, `assigned_at`; cascades on user/location delete.
- `user_activity_log` (`035`) — append-only employee/role administrative history (actor, affected user, action type, description, `previous_value`/`new_value` JSONB, IP, timestamp). Update and delete are blocked by trigger.
- `employee_profiles` view (`035`) — personal employment details plus assigned locations. **No app code reads this view yet.**
- `password_reset_tokens` — hashed single-use tokens with expiry, creator and `used_at` (also used for invitations and recovery links).
- `user_recovery_codes`, `auth_challenges`, `auth_attempts` — recovery code hashes, single-use MFA challenges, password/MFA attempt log.
- `security_settings` — 2FA enforcement policy by role and grace/enforcement windows.
- `audit_log` — append-only security/administrative history. Database trigger `audit_log_append_only` blocks updates/deletes. Audit IDs for actor/target use `ON DELETE SET NULL`.
- `rate_limit_counters` (`039`) — durable fixed-window rate-limit counters (`key`, `window_start`, `count`), primary key `(key, window_start)`. Used by `lib/api.ts`; rows expire best-effort after one day.

**Contacts, customers, dealers, deals**

- `contacts` — unified person/business record (name, business name, phone, email, address, notes, source/customer/dealer links). `contact_roles` links a contact to customer and/or dealer roles (migration `030`).
- `contact_activities`, `customer_activities` — activity/audit history for contacts and customer profiles.
- `customers` — customer number `CUS-######`, contact link, name/contact/address/location fields, archive fields (`archived_at`, `archived_by`).
- `dealers` — dealer record, unique case-insensitive name, contact link, contact/address/location fields, archive fields.
- `deals`, `customer_vehicles` — deal records and customer–vehicle relationship history (`is_current`, start/end dates, relationship, notes).

**Vehicles and titles**

- `vehicles` — unique VIN, year/make/model/trim/body/color, customer/deal links, `dealership_location_id`/`dealership_location`, separate `vehicle_location_id`/`vehicle_location`, status/sale status, notes, archive fields.
- `title_records` — one per vehicle, title status/holder/location, state/number, dates, tracking, notes.
- `title_transactions` — append-only title history: transaction type/date, previous/new holder/location, party/dealer/customer/transfer link, BMV office link/snapshot, notes, audit fields. `034` adds `excluded_at`, `excluded_by`, `exclusion_reason` (used when a BMV submission is replaced by an edited submission).
- `title_deadline_settings`, `temp_tag_rules`, `temp_tag_rule_versions`, `temporary_tag_records`, `title_deadline_calculations`, `title_deadline_overrides`, `title_deadline_payment_records`, `title_completion_records`, `title_deadline_activity_history` — state temporary-tag rule versions, calculated targets, verified expirations, payment updates, completion records, overrides and history (migration `029`).
- `customer_transfers` — customer/vehicle/deal link, destination state, status, `date_requested`/`date_submitted`/`date_completed`, BMV office/receipt/notes, payment/deadline fields (extended by `029`), archive fields.

**BMV Document Center**

- `bmv_states` — active US state codes.
- `bmv_workflow_templates`, `bmv_template_requirements` — state/transaction workflow definitions and ordered document requirements.
- `bmv_workflows`, `bmv_workflow_requirements`, `bmv_requirement_notes`, `bmv_workflow_notes`, `bmv_workflow_activities` — active workflow instances with requirement snapshots, progress, notes, and status history. Template changes do not alter existing snapshots.
- `bmv_library_forms`, `bmv_library_form_templates` — shared blank-form document library with template links and archive support. Create/edit/archive requires `bmv:manage` after the completion pass.
- `bmv_locations` — shared BMV office directory (name, state, address, notes, active flag); referenced by `title_transactions` and transfers with historical snapshots.

**Locations**

- `locations` — shared directory with `is_dealership` flag. Dealership locations are selectable in the global location filter, time tracking, vehicle/location fields, reports, and user location assignments. Non-dealership aliases (BMV, Customer, dealers, Other) are preserved for historical references. Migrations `022`–`024` added filtering, history snapshots and the dealership flag.

**Time clock**

- `time_entries` — one shift per row; `clock_in`, optional `clock_out`, breaks, hours, notes, `original_clock_in`/`original_clock_out`, `location_id` and `location_name_snapshot` (`031`), archive fields. Partial unique index allows one open shift per user. `036` adds `approved_at`, `approved_by`, `approved_by_name`, `approval_note`; `040` adds `break_started_at` for an active break.
- `time_entry_audits` — creation/correction/deletion/restoration snapshots with reason, actor and timestamp. `036` extends allowed `action` values with `approval` and `approval_removed`.

**Earnings/pay**

- `employee_compensation_rates` — effective-dated hourly wage and per-title pay history.
- `title_bmv_submissions` (`034`) — one row per recorded `bmv_submission` activity: snapshot of vehicle/VIN/customer/deal number/dealership location/BMV office/submission date/submitting employee/rate/pay per title; `status` (`qualifying|reversed`), reversal fields, `source` (`recorded|reconciled`). Unique on `title_transaction_id`. Delete blocked by trigger. Also stores `created_by`/`updated_by` and timestamps. A second new submission for the same vehicle is rejected with 409.
- `employee_title_earnings` (`034`) — exactly one earnings record per qualifying submission (unique `submission_id`): employee, original employee, rate, `pay_per_title`, fixed `amount`, `submission_date`, `week_start`/`week_end` (`week_end = week_start + 6`), `status` (`active|reversed`), reversal and attribution fields. Delete blocked by trigger. Rate/amount `CHECK (>= 0)`.
- `title_earnings_audits` (`034`) — append-only audit rows for `earned`, `corrected`, `reversed`, `reattributed`, `reconciled`, `reconciliation_reversed`; `038` adds `restored`. Includes reason, actor and previous/new JSON values. Update/delete blocked by trigger.
- `title_completions`, `title_completion_records`, `title_completion_corrections` — legacy completed-title qualification records, links to title transactions/workflows/transfers, and correction history. They no longer drive per-title pay after `034`.
- `employee_payments`, `payment_allocations`, `payment_audits` — payments received, partial/allocated payments, corrections/voids with audit history.
- `weekly_earnings_snapshots`, `weekly_report_review_flags` — weekly compensation snapshots and flags when backdated rate changes affect a submitted week. `034` adds `weekly_report_review_flags.submission_id` so reversal, restore, date edits, reattribution and reconciliation can flag affected submitted reports.

**Weekly reports and expenses**

- `expenses` — date, description, category, amount/payment method, vehicle/dealer/customer/title-transaction links, location fields, archive fields.
- `weekly_reports`, `weekly_report_revisions` — Monday–Sunday report state and immutable submitted revisions with JSON `snapshot`, version, submitter, timestamps and correction reason. `017`–`018` and `023` added report/location snapshot support.
- `platform_state`, `platform_refreshes` — internal sync/location metadata.

**Files, bulk actions**

- `attachments` — polymorphic `entity_type`/`entity_id` for `vehicle`, `title_record`, `title_transaction`, `customer_transfer`, `expense`, `customer`, `bmv_requirement`, `bmv_library_form`, `payment`, `dealer`. `036` adds nullable `dealership_location_id` (indexed); **no app code reads or writes this column** — access uses the parent record's location queried directly. Bytes stay in private storage; `deleted_at`/`deleted_by` support recoverable archive.
- Bulk actions are service-level over the same tables (archive/restore/permanent delete with dependency and submitted-report checks) and write `audit_log` events (`bulk.archive`, `bulk.restore`, `bulk.purge`).

**Inventory of tables (public):** `attachments`, `audit_log`, `auth_attempts`, `auth_challenges`, `bmv_library_form_templates`, `bmv_library_forms`, `bmv_locations`, `bmv_requirement_notes`, `bmv_states`, `bmv_template_requirements`, `bmv_workflow_activities`, `bmv_workflow_notes`, `bmv_workflow_requirements`, `bmv_workflow_templates`, `bmv_workflows`, `contact_activities`, `contact_roles`, `contacts`, `customer_activities`, `customer_transfers`, `customer_vehicles`, `customers`, `dealers`, `deals`, `employee_compensation_rates`, `employee_payments`, `employee_title_earnings`, `expenses`, `locations`, `password_reset_tokens`, `payment_allocations`, `payment_audits`, `permissions`, `platform_refreshes`, `platform_state`, `rate_limit_counters`, `role_permissions`, `roles`, `schema_migrations`, `security_settings`, `temp_tag_rule_versions`, `temp_tag_rules`, `temporary_tag_records`, `time_entries`, `time_entry_audits`, `title_bmv_submissions`, `title_completion_corrections`, `title_completion_records`, `title_completions`, `title_deadline_activity_history`, `title_deadline_calculations`, `title_deadline_overrides`, `title_deadline_payment_records`, `title_deadline_settings`, `title_earnings_audits`, `title_records`, `title_transactions`, `user_activity_log`, `user_locations`, `user_recovery_codes`, `users`, `vehicles`, `weekly_earnings_snapshots`, `weekly_report_review_flags`, `weekly_report_revisions`, `weekly_reports`. Also view `employee_profiles` (`035`).

## 4. Authentication and authorization model

**Authentication (audit baseline, verified working)**

- Login is email + password. Unknown accounts and wrong passwords return the same generic 401; a bcrypt comparison always runs. Password policy: at least 10 characters with a letter and a number.
- Sessions are signed JWTs in the `vip_session` cookie: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour lifetime (`Max-Age=28800`). The payload contains `sub` (user id) and `ver` (`users.session_version`).
- `getCurrentUser()` re-reads the user on each request and rejects inactive users or tokens whose `ver` does not match `users.session_version`. It also returns `roleKey` (`users.role_key || users.role`).
- `session_version` increments on password reset, admin 2FA reset, logout, password acceptance through invitation/recovery, and user role change or activation-status change. Older cookies stop working immediately.
- First-run `/setup` is gated by `INITIAL_ADMIN_EMAIL` and creates the first Master Admin only when no users exist.
- Password reset links are generated by an admin (`POST /api/users/:id/reset-link`), are single-use, expire in 60 minutes, and are stored hashed. An admin may generate links for their own account and for roles they manage (`canManageRole`); they cannot generate links for other admins or Master Admins. Events are written to `audit_log`.
- 2FA: TOTP (RFC 6238, one-step drift, no replay), encrypted secret at rest, 10 single-use recovery codes, single-use 10-minute login challenge, 8 failures lock MFA for 15 minutes, policy enforcement via `security_settings` and `security-policy.ts`. The Master Admin security console allows resetting another user's 2FA with re-authentication and a reason; that reset also increments `session_version`.
- Sensitive re-authentication (`security-reauth.ts`) checks the actor's password plus a 2FA/recovery code where required.
- Successful login and MFA completion update `users.last_login_at`.

**Post-baseline and completion-pass hardening (verified by the completion pass per report; not re-executed for this update)**

- `checkRateLimit` uses PostgreSQL `rate_limit_counters` with fixed windows. It survives restarts and is shared across instances. If the store fails, protected operations return 503 (fail closed).
- Reset, invitation and recovery links use `appOrigin()` (`APP_URL`, falling back to `VERCEL_URL`, then the request origin only when neither is configured). Forwarded host headers are not trusted.
- Recovery-code comparison uses `crypto.timingSafeEqual` with length checks.
- `middleware.ts` rejects cross-site state-changing `/api/*` requests using `Origin` and `Sec-Fetch-Site` headers (403).
- 2FA enrolment enforcement middleware is unchanged: while enrolment is required, app pages redirect to `/account/security`.

**Roles and permissions (migrations `035`, `037`, `041`)**

Base roles (`lib/roles.ts`, `roles` table): `master_admin` (Master Administrator), `admin` (Dealership Administrator), `manager`, `title_processor`, `sales_office`, `employee` (Employee; employee accounts created through the new UI store `users.role = 'user'` with `users.role_key = 'employee'`). Administrators can create custom roles in `roles`; `users.role_key` selects the effective role, and `users.role` stores `user` for custom roles.

Permission catalogue (`lib/permissions.ts` and `permissions` table):

| Module | Actions |
| --- | --- |
| `dashboard` | `view` |
| `vehicles` | `view`, `create`, `edit`, `delete`, `export` |
| `titles` | `view`, `create`, `edit`, `delete`, `approve`, `export` |
| `transfers` | `view`, `create`, `edit`, `delete`, `approve`, `export` |
| `customers` | `view`, `create`, `edit`, `delete`, `export` |
| `dealers` | `view`, `create`, `edit`, `delete`, `export` |
| `bmv` | `view`, `create`, `edit`, `delete`, `manage` |
| `documents` | `view`, `create`, `edit`, `delete`, `export` |
| `timesheets` | `view`, `create`, `edit`, `approve`, `export`, `manage` |
| `earnings` | `view`, `edit`, `export`, `manage`, `view_all` |
| `payments` | `view`, `create`, `edit`, `approve`, `export`, `view_all` |
| `expenses` | `view`, `create`, `edit`, `delete`, `approve`, `export` |
| `weekly_summary` | `view`, `create`, `edit`, `approve`, `export` |
| `reports` | `view`, `export` |
| `users` | `view`, `create`, `edit`, `delete`, `manage` |
| `administration` | `view`, `edit`, `manage` |
| `compensation` | `view`, `edit`, `approve`, `manage` |

Default grants:

- **Master Administrator:** `*` (all permissions). The role always resolves to `*` and cannot be reduced.
- **Dealership Administrator (`admin`, migration `035`):** dashboard; full vehicles, titles, transfers, customers, dealers, BMV and documents access; timesheets `approve`/`export`/`manage`; expenses full access; weekly summary `approve`/`export`; reports `view`/`export`; users `view`/`create`/`edit`; administration `view`/`edit`. No `users:manage`, `administration:manage`, `compensation:*`, `earnings:*` (beyond implicit self), or `payments:*` grants.
- **Manager (migration `035`):** dashboard; vehicles/titles/transfers edit + export; customers edit + export; dealers view/create/edit; BMV view/create/edit; documents view/create/edit/export; timesheets `approve`; expenses view/create/edit; weekly summary `approve`; reports `view`. No delete, no compensation, no earnings/payments grants beyond implicit self.
- **Title Processor (migration `035`):** dashboard; vehicles/titles/transfers view/create/edit; customers view; dealers view; BMV view/create/edit; documents view/create/edit/export; expenses view/create. No compensation.
- **Sales / Office (migration `035`):** dashboard; vehicles view; titles view; transfers view; customers view/create/edit; dealers view; documents view/create.
- **Employee (`employee`, migration `035`):** `dashboard:view`.
- **Migration `041` self-service grants:** adds `timesheets:view/create/export`, `earnings:view`, `expenses:view/create`, `weekly_summary:view/create/export` to `employee`, `user`, `sales_office`, `title_processor` and `manager` (no `user` roles row exists, so it receives no rows).

`IMPLICIT_SELF_PERMISSIONS` are always granted to every signed-in user: own `timesheets:view/create/edit`, `earnings:view`, `payments:view`, `weekly_summary:view/create/edit`, `expenses:view/create`. They cover only the user's own records.

Access enforcement:

- `loadAccessContext()` (`lib/access.ts`) loads permissions from `role_permissions` for the effective role plus `all_locations` and `user_locations` on every request. Master Admins receive `*`.
- `requireAccess` / `requireAccessAny` enforce permissions in API routes. `requirePagePermission` redirects unauthorized pages to `/dashboard`. `requirePageUser` checks sign-in only.
- `requireAdmin` / `requirePageAdmin` pass a user whose base role is admin/master (`isAdminRole`), or who holds `administration:manage` or `users:manage`. This fixes the earlier Dealership Administrator gate. Role-permission updates (`PATCH /api/admin/roles/[id]`) still require `users:manage`, which only Master Administrators hold by default.
- `lib/record-scope.ts` enforces location scope on records. `resolveLocationFilter()` intersects the global selector, page tokens and the user's location scope.
- `lib/app-origin.ts` centralises the canonical origin for all outbound links.
- Only Master Administrators can change role permissions (`updateRole` rejects non-master callers and locks the `master_admin` role). `role.created` and `role.permissions_changed` are written to `user_activity_log`.
- Some pages and services still use base-role helpers (`isAdminRole`, `canSupervise`) instead of permission checks (see `NF-05`).

**User management (migrations `035`/`037`; completion pass reported verified)**

Code: `lib/user-management.ts`, `lib/user-activity.ts`, `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/(app)/settings/admin/users/page.tsx`, `components/admin/users/UsersPermissionsConsole.tsx`, `components/UsersManager.tsx` (legacy admin page).

- **Add employee** with first/last name, phone, job title, hire date, notes, role and dealership locations. Administrators cannot set a password: the API returns 400 if `password` is sent. A single-use invitation token (72h, hashed) is issued and the returned link lets the employee set their own password. `/api/users` POST also uses this invitation flow.
- **Edit employee** details, change role, assign dealership locations, deactivate/reactivate (DELETE sets inactive), resend invitation, and create a 60-minute recovery link. Actions are on `POST /api/admin/users/[id]/actions` (`activate`, `deactivate`, `assign_role`, `assign_locations`, `resend_invitation`, `initiate_recovery`) and `PATCH/DELETE /api/admin/users/[id]`.
- **Protections:** role and deactivation changes increment `session_version`. The Master Admin account cannot be deactivated or demoted. Users cannot change their own role or deactivate themselves. Dealership Administrators cannot manage Master Admins or other admins, and cannot assign locations outside their own access (`all_locations` is Master Admin only). Master Admins always have all locations. Role-escalation attempts return 403.
- **Reads:** `GET /api/admin/users/[id]` returns details, assigned locations and recent activity; `GET /api/admin/activity` lists `user_activity_log`; `GET/POST /api/admin/roles` list/create roles; `GET/PATCH /api/admin/roles/[id]` read/update a role.
- **UI:** Users & Permissions console with Users / Roles / Activity tabs. Permission matrix editing is Master Admin only in the client and server. The older `/settings/admin` page still renders `UsersManager` and reset-link controls.
- **Tokens and links:** invitations and recovery links use `password_reset_tokens`, `/reset-password` and `appOrigin()`; acceptance marks the token used and increments `session_version`. The completion report states the lifecycle, reset, MFA reset, last-active Master Admin safeguards and audit checks passed in `qa-platform-completion` / `qa-rbac-earnings`.

**Location scope (migrations `035`/`036`; completion pass reported verified)**

The 2026-12-17 audit baseline finding `AUD-004` recorded that location filtering was only a view filter and not per-user authorization. Migration `035` adds `users.all_locations` and `user_locations`. Code implements per-user dealership location scope:

- Master Administrators and users with `all_locations = true` may work across all dealership locations. Other users are limited to their `user_locations` rows. Migration `035` backfills existing non-master users from their time entries (as owner or creator) and default location, and sets Master Admins to all locations.
- `resolveLocationFilter()` intersects the global selector and page tokens with `accessLocationScope(access)`. The selector can narrow the view but never widen it. Users with no assigned locations get an empty scope. Restricted users never see `Unassigned` records.
- List APIs for vehicles, customers, contacts, transfers, title deadlines, expenses, timesheets, BMV workflows and weekly summaries pass through `resolveLocationFilter`. Detail/write APIs use `assertRecordLocation` (404 when outside scope) or `requireVehicleInScope`; chosen dealership locations are validated with `assertLocationAllowed` (403). Scoped record types in `lib/record-scope.ts`: `customer`, `vehicle`, `transfer`, `expense`, `bmv_workflow`, `time_entry`, `title_transaction`.
- Attachments inherit the parent record's location. `assertAttachmentParentAccess()` checks the parent record location for list, upload, download and delete. BMV requirement/library files check `bmv:view`.
- Clock-in requires an assigned dealership location (`/api/timesheet/clock`, `lib/timesheet.ts`). Timesheet review/edit requires a shared location or `all_locations`; entry approval checks the entry's location.
- `user_locations` changes do not increment `session_version`; scope is loaded from the database on each request.
- **Known gaps by code inspection:** the global location selector still lists all active dealership locations (`listDealershipLocations` is not filtered by access); bulk-action routes are not location-scoped; `dealers` is not in the scoped record list; `GET /api/title-deadlines/[id]` and `/api/transfers/[id]/payments` lack an explicit record-scope check; customer detail loads with `{ mode: "all" }` after the scope check.

**Employee privacy (migration `034`; completion pass reported verified)**

- Earnings, payments, timesheets and weekly summaries are self-scoped by default. `GET /api/earnings`, `/api/earnings/payments`, `/api/timesheet`, `/api/weekly-summary` use the session user's id unless the caller has the explicit `earnings:view_all` / `payments:view_all` (or `manage`) permission; a browser-supplied `userId` for another employee returns 403.
- `earnings:view_all` opens the earnings dashboard/review list for other employees (`GET /api/earnings/submissions`). `payments:create` is required to record payments. `payments:view_all` withholds other employees' payment proofs and payment lists. `compensation:view` is required to read compensation rates and `compensation:edit` to set them (a `compensation:view` holder without `earnings:view_all` sees only their own rate). `earnings:manage` is required for reversal, restore and reconciliation.
- Payment proof files (`GET /api/attachments/:id/file`, `/api/attachments`) allow the owning employee or a caller with Master, `payments:view_all` or `payments:manage`. Uploading payment proof requires `payments:create` (and `documents:create`).
- Own weekly summary is always the full personal summary. Location filters only narrow other employees' summaries for reviewers with `weekly_summary:approve` or `timesheets:approve`.
- The dashboard shows the signed-in user's own hours, expected/received/outstanding pay and recent BMV submissions. Sidebar and dashboard cards are filtered by the caller's permissions (`AppShell` receives the permission list from the layout).
- Employee detail fields (phone, job title, hire date, notes) are returned only from admin user routes. `employee_profiles` view exists but is not used by app code.

**Timesheet approvals and breaks (migrations `036`/`040`; completion pass reported verified)**

- Time entries have `approved_at/by/by_name/approval_note`. `setEntryApproval` approves or removes approval only for users with `timesheets:approve` or `timesheets:manage` (or Master), on completed shifts, outside the actor's own account (Master may self-approve), and within the actor's location scope. Approval and removal write `time_entry_audits` with action `approval` / `approval_removed`.
- Hourly earnings count only approved time entries (`approved_at IS NOT NULL`) with a clock-out, inside the selected location scope. Unapproved hours show $0 hourly earnings until approved. Weekly timesheet hours still show all counted closed entries.
- `TimesheetClient` shows an Approved state and an approve/unapprove toggle. `PATCH /api/timesheet/entries/:id` with `{ action: "approve" | "unapprove" }` requires `timesheets:edit` and `timesheets:approve` and calls `setEntryApproval`.
- Break tracking (`040`): `time_entries.break_started_at` records an active break. `POST /api/timesheet/clock` supports `break_start` and `break_end`; clocking out adds any active break time to `break_minutes` and clears `break_started_at`. `QuickClock` shows break start/end controls. Break minutes are deducted from hours.

**Per-title earnings trigger (migration `034`, extended by `038`; completion pass reported verified except UI gaps below)**

- Per-title pay now starts from a saved BMV Submission, not from a Completed title. The dedicated endpoint is `POST /api/vehicles/[id]/bmv-submission` (requires `titles:edit` and vehicle scope; validates dealership location with `assertLocationAllowed`). `GET /api/vehicles/[id]/bmv-submission` lists submissions for one vehicle (`titles:view` and vehicle scope). The generic transactions route rejects `transaction_type: "bmv_submission"` with 400 ("Use the BMV Submission action to record a BMV submission."), so there is one earning path.
- Saving a new BMV submission (inside the same transaction) creates one `title_bmv_submissions` row and, when a submitting employee is known, one `employee_title_earnings` row with the pay rate and amount effective on the submission date, `week_start`/`week_end` for the submission week, and an `earned` audit row. The submitter defaults to the signed-in user and can be set with `submitted_by`.
- A second new BMV submission for the same vehicle is rejected with 409 ("A BMV submission already exists for this vehicle. Edit the existing submission instead of resubmitting it."). Corrections edit the existing submission or use the audited reverse/restore workflow.
- Recorded amounts are fixed on the earnings row: later rate changes do not rewrite existing per-title earnings; historical weekly calculations include superseded rates so per-title pay matches the rate that produced it, while corrected rates still apply to live hourly pay and flag submitted weeks. Editing the submission date moves the earnings record to the new week and writes a `corrected` audit row without creating a second record. Editing a replaced transaction marks the old transaction excluded. Reversed submissions cannot be edited (409).
- `POST /api/earnings/submissions` supports:
  - `reverse` (`earnings:manage`, reason required) — excludes the submission's earnings.
  - `restore` (`earnings:manage`, reason required; added in `038`) — restores a reversed submission to qualifying/active, writes a `restored` audit row and flags affected submitted weeks.
  - `reattribute` (`earnings:edit`, reason required) — updates the credited employee and submission submitter.
  - `reconcile` (`earnings:manage`, dry run by default; `apply: true` requires a reason; idempotent; skips submissions without employee/rate).
  - `GET /api/earnings/submissions` requires `earnings:view_all` and accepts `userId`, `from`, `to`, `status`, `limit`.
- Reversal, restore, date edits, reattribution and reconciliation flag affected submitted weekly reports through `weekly_report_review_flags` instead of silently changing submitted snapshots. Successful actions write `title_earnings_audits` and `audit_log` events.
- Migration `034` backfills existing non-excluded `bmv_submission` transactions into `title_bmv_submissions` with `source = 'reconciled'` and no earnings row. These historical rows pay nothing until an authorized administrator runs reconciliation with a reason.
- Weekly work summary counts `titles.processed`/`completed` as unique vehicles with `bmv_submission` activities in the week and includes a `bmv_submissions` activity count. `POST /api/earnings/title-completions/[id]` rejects changes with 400 ("Title completion no longer controls per-title earnings. Reverse the BMV submission instead.").
- **UI status (fixed in code, not yet verified by an executed test):** `TitleActivityForm` posts `bmv_submission` to the dedicated `/api/vehicles/[id]/bmv-submission` endpoint and other activity types to `/api/vehicles/[id]/transactions` (`NF-01`). `EarningsPanel` includes `TitleCompletionActions` to exclude or restore a submission's per-title earning with a required reason (calls `/api/earnings/submissions` with `reverse`/`restore`). The new page `/earnings/submissions` ("Submission Review", linked from `EarningsSubnav` for users with `earnings:view_all`) lists submissions with filters and audit history, and includes `ReconcilePanel` (dry run and apply) and `SubmissionReattributeButton` (`NF-02`). Page and components passed `tsc --noEmit`; they were not exercised through a running app or browser in this change.

**Audit baseline role table (kept as audit baseline reference)**

| Role | Access at 2026-12-17 audit baseline |
| --- | --- |
| `user` (Staff) | Main modules; own timesheet/earnings; add/edit expenses; view shared contacts/BMV library; create/manage assigned work. |
| `manager` | Staff plus view/correct/delete any timesheet, delete expenses, duplicate-VIN override, deadline override, view team earnings/payment history, record/correct payments. |
| `admin` | Manager plus user creation/reset links for manager/staff, dealership/location/tag-rule settings, BMV templates/states/directory, compensation rate settings, title completion corrections, contact merges, permanent bulk delete/recently-deleted recovery. |
| `master_admin` | Admin plus security policy/console/audit, creating/promoting Master Admins, resetting other users' 2FA, all-role management. |

Helpers in `lib/roles.ts`: `isAdminRole`, `isMasterAdminRole`, `canSupervise`, `canOverrideDuplicate`, `canManageRole`. API routes use `requireUser` / `requireAdmin` / `requireMasterAdmin` / `requireAccess` inside `apiHandler`; pages use `requirePageUser` / `requirePageAdmin` / `requirePageMasterAdmin` / `requirePagePermission`. Several paths still mix base-role helpers with permission checks (see `NF-05`). Server-side enforcement is required; UI hiding is not a control.

**Attachment access**

- Files are stored privately and served only through `GET /api/attachments/:id/file` after authentication. Responses use `fileRouteHeaders()` (safe content types, `nosniff`, private no-store, PDF preview CSP behavior). Attachment routes require `documents:view` / `documents:create` / `documents:delete`.
- Parent record access: `assertAttachmentParentAccess` checks that the parent vehicle/title/customer/transfer/expense/dealer record exists and is inside the caller's dealership locations (403 otherwise; unassigned records require all-locations access). BMV requirement/library files require `bmv:view` for download and are managed through BMV routes. Uploads check the parent record. Downloads check the parent record.
- Deletion requires `documents:delete` plus parent access and one of: uploader, base role manager/admin/master (`canSupervise`), or `administration:manage`.
- Payment proofs are restricted to the owning employee, Master, `payments:view_all` or `payments:manage`. Uploading payment proof requires `payments:create` and `documents:create`; the attachment service also checks base role `canSupervise` for payment uploads.
- Report-locked expense receipts and submitted-report records stay protected. `attachments.dealership_location_id` (added in `036`) is unused; access uses the parent record lookup. `AUD-006` is addressed by the parent-record check (completion pass reported platform/security checks), while ownership semantics for shared records remain a business decision.

## 5. Application modules and verified status

**VERIFIED WORKING** rows reflect the 2026-12-17 audit baseline (commit `d33dc60` + audit fixes, migrations `001`–`033`). **VERIFIED BY COMPLETION PASS (reported)** rows reflect the completion report on commit `2239521`, migrations `001`–`041`; they were not re-executed for this update.

| Module | Status | Notes / evidence |
| --- | --- | --- |
| Authentication, sessions, password reset, 2FA, role enforcement | **VERIFIED WORKING** (audit baseline); post-baseline hardening **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-security-audit.mjs` 90/90: cookie flags, 8h expiry, tamper/expired/legacy/stale JWT rejection, generic login errors, reset-link role limits, single-use reset, session revocation on reset/logout, inactive-user rejection, full TOTP enrol/login/recovery/replay, RBAC 403s, audit logging. Completion pass `qa-security-audit` 94/94 covers durable rate limiting, canonical origin, timing-safe recovery-code compare, CSRF/origin checks and permission changes. |
| User management and lifecycle: create, invitation-only onboarding, edit, deactivate/reactivate, role change, location assignment, resend/recovery links, activity log | **VERIFIED WORKING** (audit baseline for old create + reset link); full lifecycle **VERIFIED BY COMPLETION PASS (reported)** | Baseline `UsersManager` flow and `/api/users/[id]/reset-link`. New code: `lib/user-management.ts`, `lib/user-activity.ts`, `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/(app)/settings/admin/users`, `UsersPermissionsConsole`. Completion report: user lifecycle, escalation 403s, last-active Master Admin protection and audit checks passed; `qa-rbac-earnings` 136/136 and `qa-platform-completion` 101/101. |
| Roles & permissions (system roles, custom roles, permission matrix, permission matrix editing) | **VERIFIED BY COMPLETION PASS (reported)** | Migrations `035`/`037`/`041`, `lib/permissions.ts`, `lib/access.ts`, `requireAccess` across APIs, permission-filtered navigation. UI matrix edit is Master Admin only. Default administrator guard fixed (`requireAdmin` accepts base admin/master). |
| Employee privacy (own data only, `view_all` grants, payment proof restriction) | **VERIFIED BY COMPLETION PASS (reported)** | Self-scoped earnings/payments/timesheet/weekly summary APIs; `view_all`/`manage` gates; payment proof restrictions; dashboard own-pay card; API 403s for other employees verified by RBAC/platform/earnings suites. |
| Dashboard | **VERIFIED WORKING** (audit baseline); personal card, permission-filtered cards and refresh **VERIFIED BY COMPLETION PASS (reported)** | Baseline location-filter QA checks dashboard totals against DB, selector/options, links and filtered lists; deadline summary verified. Dashboard scoping and refresh control checked in completion pass (API/HTML). |
| Vehicles & titles | **VERIFIED WORKING** (audit baseline core); BMV submission form repointed to the dedicated endpoint (fixed in code, not executed) | Baseline vehicle/title filtering, physical vehicle vs title vs dealership location, title transactions/deadlines, archive/restore, duplicate VIN handling; live NHTSA decode returned 200; malformed VIN returned 400. Full Add/Edit Vehicle UI flow and duplicate-VIN dialog were not browser-tested. `TitleActivityForm` now posts BMV submissions to `/api/vehicles/[id]/bmv-submission` (`NF-01`); this change passed `tsc --noEmit` but was not run against a database or browser. |
| Customers, dealers, shared contacts | **VERIFIED WORKING** (audit baseline); permission/location checks **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-contacts-timeclock.mjs` 50/50: create customer/dealer, shared contact roles, promotion, duplicate search/block, use existing contact, contact search/profile, merge preserving history, non-admin merge blocked, dealer handoffs, customer transfer links. |
| Customer title transfers & deadlines | **VERIFIED WORKING** (audit baseline); completion pass **VERIFIED BY COMPLETION PASS (reported)** | `qa-title-deadlines.mjs` 80/80 and `qa-date-audit.mjs` 20/20: state tag rules IN/OH/KY, permits, verified expiration vs estimate, target/safety buffer, priority colors, payment updates/partial/paid, override authorization and history, automatic requested/submitted/completed dates, backward status preserves history, corrections require reason; `qa-bmv-location-directory` verifies BMV office requirement/snapshots. |
| BMV Document Center | **VERIFIED WORKING** (audit baseline); BMV library permission change **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-bmv-documents.mjs` 114/114 and `qa-bmv-location-directory.mjs` 74/74. Completion pass reports `qa-bmv-documents` 116/116 and `qa-bmv-location-directory` 75/75; shared library create/edit/archive now requires `bmv:manage`. |
| Time clock, breaks & timesheets | **VERIFIED WORKING** (audit baseline, location shifts); approvals and break tracking **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-contacts-timeclock` 50/50: location required, dealership-only enforcement, clock in/out, duplicate shift block, multiple location shifts, manual entry reason/location, correction audit, location breakdown, history, clock widgets; `qa-bulk-actions` verifies time entry archive/restore/purge. Post-baseline `036` approval workflow and `040` break start/end with break deductions (`qa-platform-completion`, `qa-contacts-timeclock`, `qa-date-audit`). |
| Earnings & compensation | **VERIFIED WORKING** (audit baseline for old Completed-title trigger); BMV-submission per-title pay **VERIFIED BY COMPLETION PASS (reported)**; submission review/reattribute/reconcile UI fixed in code, not executed | Baseline `qa-earnings.mjs` 135/135 covered old logic. Completion pass replaced it with modern `qa-earnings` 91/91 covering BMV submission trigger, duplicate 409, fixed historical per-title earnings, reverse/restore audits, rate corrections, payments, snapshots and flags. `EarningsPanel` exclude/restore UI works. New `/earnings/submissions` page gives a filtered submission review list with audits, reconciliation dry run/apply (`ReconcilePanel`) and reattribute (`SubmissionReattributeButton`). `tsc --noEmit` passed; these new views were not executed in a browser. |
| Expenses | **VERIFIED WORKING** (audit baseline partial); full CRUD, receipts, exports **VERIFIED BY COMPLETION PASS (reported)** | Baseline filtering, totals, location snapshots, bulk archive/restore/delete, report locks and audit verified. Completion pass reports expense CRUD, filters, receipt upload/preview/download/replace/delete, location scoping, and Excel + PDF exports. |
| Weekly summary & reports | **VERIFIED WORKING** (audit baseline); BMV counts, permissions, Excel + PDF **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-location-filter` 85/85, `qa-earnings`, `qa-bulk-actions`. Completion pass: own summary full, reviewer scope, `bmv_submission` counts drive titles processed, `weekly_summary:approve`/`timesheets:approve` gates, review flags via `submission_id`, Excel + PDF exports validated. |
| Location management & scope | **VERIFIED WORKING** (audit baseline global/section filtering); per-user scope and attachment isolation **VERIFIED BY COMPLETION PASS (reported)**; remaining code-inspection gaps open | Baseline `qa-location-filter` 85/85 and `qa-bmv-location-directory` 74/74. Post-baseline `035`/`036`: `user_locations`, `all_locations`, scope intersection, record-scope checks and restricted clock-in. Completion pass reports API/page/export/download/dashboard/search scoping (`qa-bmv-location-directory` 75/75, `qa-location-filter` 85/85). Known gaps: selector lists all dealerships, bulk routes not scoped, some detail routes lack explicit checks. |
| Platform-wide date & timestamp logic | **VERIFIED WORKING** (audit baseline); break audit compatibility **VERIFIED BY COMPLETION PASS (reported)** | `qa-date-audit.mjs` 20/20: automatic `created_at`/`updated_at` triggers, transfer requested/submitted/completed milestones, no invented dates, backward status clears current milestones while preserving history, correction reason/audit, BMV workflow timestamps, forms no longer ask for manual milestone dates. Timezone uses `America/New_York` via `lib/timezone.ts`. |
| General platform UI | **PARTIALLY IMPLEMENTED / NOT FULLY VERIFIED** | Search/filter, multi-select, bulk actions (baseline 114/114; completion 118/118 reported), archive/recovery, form validation/API errors and shared `RefreshButton` are covered by API/HTML QA. Real browser/device visual QA, touch interactions, sorting/pagination and every modal/dropdown/responsive layout were not reviewed. Mobile bottom nav and 44px controls are checked in HTML only. |
| Bulk actions & Recently Deleted | **VERIFIED WORKING** (audit baseline); updated **VERIFIED BY COMPLETION PASS (reported)** | Baseline `qa-bulk-actions.mjs` 114/114; completion pass `qa-bulk-actions` 118/118: preview dependency/block reasons, archive/restore/permanent delete permissions, atomic failures, linked records, submitted-report/snapshot locks, audit events, Recently Deleted pages. |
| Attachments & documents | **VERIFIED BY COMPLETION PASS (reported)** | Parent-record location checks for list/upload/download/delete, owner/manager/admin delete check, private file route, payment-proof protection; platform/security suites. |
| Exports (Excel/PDF) | **VERIFIED BY COMPLETION PASS (reported)** | Weekly summary, employee timesheet, expenses and earnings/payment history Excel + PDF, parsed/validated in completion pass, not just status codes. |

## 6. Implemented functionality

**Audit baseline (2026-12-17, verified working with executed checks):**

- Session auth, password reset, 2FA enrolment/login/recovery, RBAC, Master Admin security console with audit log.
- Users create + password reset links; dealership/BMV location directories; tag-rule settings and deadline settings.
- Vehicles/title records/title transactions; VIN decode; shared contacts with customer/dealer roles and merge; customer/dealer profiles with linked vehicles/title/transfer history.
- Customer title transfers with state temporary-tag calculations, deadlines, priorities, payment tracking, overrides and history.
- BMV templates, workflows with snapshots and progress rules, multi-file requirement documents, library forms with versions, BMV office directory and linkage.
- Location-based global and page filtering with historical snapshots; time clock with required dealership location; timesheets with corrections/audits; earnings with effective-dated rates, title completions, payments/allocations and snapshots; weekly reports with revisions and PDF export.
- Expenses CRUD/delete rules (edit/create UI not re-tested), attachments private serving, recoverable bulk archive/restore and permanent purge controls.

**Post-baseline and completion-pass code (commits `9ebc605`, `b6484f9`, `2239521`; migrations `034`–`041`):**

- Per-title pay from saved BMV submissions: `title_bmv_submissions`, `employee_title_earnings`, `title_earnings_audits`; dedicated submission endpoint plus per-vehicle list; duplicate submission rejection (409); restore action; edit/date-move correction, reversal, reattribution, reconciliation and review flags; completed titles no longer pay.
- User management console and APIs: invitation-only account creation, edit details, role change, activate/deactivate, dealership location assignment, resend invitation, recovery link, user activity log, role and permission management with custom roles; Master Admin protections, escalation 403s and session revocation on role/status changes.
- Permission-based access control: `roles`, `permissions`, `role_permissions`, `loadAccessContext`, `requireAccess`/`requirePagePermission`, implicit self permissions, migration `041` self-service grants, permission-filtered navigation.
- Dealership location scope: `user_locations`/`all_locations`, scope intersection on list pages/APIs, record-scope checks on detail/write routes, restricted clock-in, location-scoped timesheet supervision and approval, attachment parent-record scope across list/upload/download/delete and exports.
- Employee data privacy: self-scoped earnings/payments/timesheets/weekly summary, explicit `view_all` grants, payment proof restriction, employee detail fields limited to admin routes.
- Timesheet approval workflow and break tracking: approval fields, audited approve/unapprove, hourly earnings count only approved entries; `break_started_at`, break start/end actions, break deductions in totals and UI.
- Weekly summary uses BMV submissions as processed title count; dashboard shows the user's own earnings/time and recent BMV submissions; shared `RefreshButton` (header, sidebar, mobile More) keeps route/filter/state.
- Exports: weekly summary, timesheet, expense and earnings/payment Excel + PDF (`/api/earnings/export`, `/api/export/timesheet`, `/api/export/expenses`, weekly export).
- Security hardening: durable PostgreSQL rate limiter (`rate_limit_counters`, fail closed), canonical origin (`app-origin.ts`), timing-safe recovery-code compare, CSRF/origin middleware.
- BMV library shared template/form create/edit/archive requires `bmv:manage`.
- Shared dropdown design system and mobile form layout fixes (`9ebc605`, `components/Dropdown.tsx`, `app/globals.css`).

## 7. Partially implemented functionality and remaining gaps

- **BMV submission UI (`NF-01`, fixed in code, not yet verified by an executed test):** `components/TitleActivityForm.tsx` sends `bmv_submission` to `/api/vehicles/[id]/bmv-submission` and sends other activity types to `/api/vehicles/[id]/transactions`. The dedicated response returns the saved transaction, so existing attachment upload works. Typecheck passed; the flow was not run against a database or browser.
- **Earnings review UI (`NF-02`, fixed in code, not yet verified by an executed test):** `app/(app)/earnings/submissions/page.tsx` requires `earnings:view_all` and lists submissions with employee/date/status filters and audit history. `ReconcilePanel` calls the `reconcile` action (dry run and apply requiring a reason); `SubmissionReattributeButton` calls `reattribute` (requires `earnings:edit`); exclude/restore uses `TitleCompletionActions` (requires `earnings:manage`). `EarningsSubnav` shows the "Submission Review" link to users with `earnings:view_all`. Typecheck passed; the page was not reviewed in a browser.
- **Compensation page guards (`NF-05`):** `/earnings/settings` and `/earnings/history` use `requirePageAdmin()` instead of `compensation:view`/`compensation:edit`. After the completion pass, base-role admin passes this guard, but a custom role with compensation access is redirected. `EarningsSubnav` on those pages uses `isAdminRole`.
- **Mixed permission vs role checks (`NF-05`):** many pages and service functions still use base-role helpers instead of permission checks. Examples by code inspection:
  - Pages: `settings/locations`, `settings/bmv-locations`, `settings/tag-rules` and BMV template pages check `isAdminRole(user.role)`. Timesheet and weekly summary pages use `canSupervise(user.role)`. Permanent-delete controls on detail pages use `isAdminRole`.
  - Services: `deleteExpense` requires `canSupervise(role)`; `reverseSubmissionEarnings`/`restoreSubmissionEarnings` require `isAdminRole(role)`; compensation rate set/correct require `isAdminRole`; payment proof upload in `lib/attachments.ts` and `canViewPayment` use `canSupervise`. `lib/locations.ts`, `lib/bmv-documents.ts`, `lib/bulk-action-types.ts`, `lib/security-policy.ts` still use role helpers. These can block a custom role that holds the matching permission, or show UI to a role that lacks it (the API still checks).
- **Legacy `user` role key (`NF-06`):** migration `035` seeds a role row keyed `employee`, not `user`. Existing `users.role = 'user'` accounts have no matching `roles` row, so `users.role_key` stays NULL and only implicit self permissions apply (no `dashboard:view`). Migration `041` also targets role key `user`, so it inserts nothing for that key. `createManagedUser` defaults to role `"user"` if input omits `role`, then rejects it ("Select a valid role") because no `roles` row exists. The UI offers `employee`. `lib/permissions.ts` `DEFAULT_ROLE_PERMISSIONS` is keyed `user`, not `employee`, and is not referenced by app code.
- **Location scope gaps (`NF-06`):** the global location selector still lists all dealership locations; bulk-action routes do not use location scope; `dealers` is not in `record-scope`; `GET /api/title-deadlines/[id]` and `/api/transfers/[id]/payments` lack an explicit record-scope check; customer profile detail loads with `{ mode: "all" }` after the scope check. Attachments now check the parent record's location.
- **Unused schema:** `employee_profiles` view and `attachments.dealership_location_id` are not read or written by app code.
- **Browser/device verification:** completion pass exercised workflows through HTTP/DB integration and HTML checks; it did not run an interactive browser or visual device sweep. Mobile bottom nav and responsive markup are checked in HTML only.
- **Production environment verification:** production Neon migration/backup drill, production private Blob upload/download, and production secrets/`APP_URL` configuration were not exercised.

## 8. Known defects and findings

Full audit detail, reproduction and evidence are in `VIP_MOTORS_QA_SECURITY_AUDIT.md`; completion details are in `VIP_MOTORS_COMPLETION_REPORT.md`.

### 2026-12-17 audit baseline findings

These statuses are the audit baseline at commit `d33dc60` + audit fixes `9f16d84`/`9390383` (migrations `001`–`033`). Do not treat them as re-verified after `034`–`041` unless the completion-pass note says so.

| ID | Severity | Classification | Status (audit baseline) | Summary |
| --- | --- | --- | --- | --- |
| AUD-001 | CRITICAL | Security / Authorization | **FIXED & VERIFIED** | Admin could generate a password reset link for Master Admin/other admins (privilege escalation). Now gated by `canManageRole`; UI hides unmanageable action. |
| AUD-002 | HIGH | Security / Session | **FIXED & VERIFIED** | Password reset did not revoke existing sessions. `session_version` now increments on reset and is checked on every request. |
| AUD-003 | HIGH | Security / Session | **FIXED & VERIFIED** | Logout only cleared the cookie; copied JWT stayed valid until expiry. Logout now increments `session_version`. |
| AUD-004 | HIGH | Security / Access control | **OPEN AT BASELINE — ADDRESSED IN `035`/`036`/`2239521`; completion pass reported verified** | Location filter is user-controlled view state, not per-user authorization; all signed-in users can view every dealership's records. Post-baseline code implements location scope across APIs/pages/exports/attachments/dashboard/search. Residual code-inspection gaps are in `NF-06`. |
| AUD-005 | HIGH | Functional / User management | **OPEN AT BASELINE — ADDRESSED IN `035`/`037`/`2239521`; completion pass reported verified** | No API/UI for user deactivation/reactivation, role change, user edit or self-service profile edit; only DB-level `is_active` works. Post-baseline code adds user lifecycle management and invitation flows. |
| AUD-006 | MEDIUM | Security / File authorization | **OPEN AT BASELINE — ADDRESSED IN `2239521`; completion pass reported verified** | Any authenticated user can download/delete non-payment/non-BMV attachments for any record/location; payment proofs are correctly restricted. Post-baseline adds `documents:*` permissions, parent-record location checks and uploader/manager delete rules. |
| AUD-007 | MEDIUM | Security / Rate limiting | **FIXED IN `2239521`; completion pass reported verified** | Login/reset/VIN rate limiting was in-memory per instance. Now uses PostgreSQL `rate_limit_counters` and fails closed with 503. MFA remains DB-backed. |
| AUD-008 | LOW | Security / Reset link | **FIXED IN `2239521`; completion pass reported verified** | Reset-link origin trusted `x-forwarded-host`/`x-forwarded-proto`. Now uses canonical `APP_URL`/`VERCEL_URL` (`lib/app-origin.ts`) for reset, invitation and recovery links. |
| AUD-009 | LOW | Security / Re-auth | **FIXED IN `2239521`; completion pass reported verified** | Admin security re-authentication recovery-code compare used plain string equality. Now uses `crypto.timingSafeEqual` with length checks. |
| AUD-010 | LOW | Security / CSRF | **FIXED IN `2239521`; completion pass reported verified** | State-changing routes relied only on `SameSite=Lax`. `middleware.ts` now checks Origin/`Sec-Fetch-Site` for state-changing `/api/*` requests. |
| AUD-011 | INFORMATIONAL | QA / Documentation | **FIXED / UPDATED** | QA suites had stale copy/clock-in expectations and undocumented fixture prerequisites; suites were updated and fixtures documented. |

### Post-baseline findings from code inspection (not re-executed for this update)

| ID | Severity | Area | Status | Summary |
| --- | --- | --- | --- | --- |
| NF-01 | HIGH | Functional / BMV submission UI | **FIXED IN CODE — NOT YET VERIFIED BY AN EXECUTED TEST** | `TitleActivityForm` now posts `bmv_submission` to `/api/vehicles/[id]/bmv-submission` (other types still use `/api/vehicles/[id]/transactions`). No browser or database run was executed for this change; `tsc --noEmit` passed. |
| NF-02 | MEDIUM | Functional / Earnings review UI | **FIXED IN CODE — NOT YET VERIFIED BY AN EXECUTED TEST** | New `/earnings/submissions` review page with filters and audit history, `ReconcilePanel` (dry run/apply), `SubmissionReattributeButton`, and exclude/restore via `TitleCompletionActions`. `tsc --noEmit` passed; no browser or database run was executed. |
| NF-03 | MEDIUM | Access control / Users & Permissions | **RESOLVED IN `2239521`** | `requireAdmin`/`requirePageAdmin` now accept base role admin/master (`isAdminRole`), so the default Dealership Administrator can use admin pages/APIs and BMV/tag-rule write routes. Role permission edits still require `users:manage` (Master only by default). |
| NF-04 | MEDIUM | QA / Regression | **RESOLVED BY COMPLETION PASS (reported)** | Baseline suites were updated; `qa-earnings.mjs` was replaced with a current-model suite (91/91) and the legacy suite archived. Completion report records 966 checks passed across 11 suites, including `qa-rbac-earnings` 136/136 and `qa-platform-completion` 101/101. Not re-run for this guide update. |
| NF-05 | LOW | Permissions / Route consistency | **OPEN** | Many pages and services use base-role helpers (`isAdminRole`, `canSupervise`) or `requirePageAdmin` instead of permission checks; `/earnings/settings` and `/earnings/history` gate on admin rather than `compensation:*`. Custom roles can be blocked or see mismatched UI. |
| NF-06 | LOW | Data model / Roles / Location | **PARTIALLY RESOLVED** | Attachments now enforce parent-record location access. Still open: legacy `user` role row absent; `createManagedUser` default role `"user"` invalid; `employee_profiles` view and `attachments.dealership_location_id` unused; global location selector lists all dealerships; `dealers` and some detail routes lack scope checks; bulk actions not scoped. |

## 9. Security findings

See Section 8 and the audit report.

**Audit baseline controls verified (2026-12-17, migrations `001`–`033`):** password hashing and generic login errors; auth required on protected APIs/pages; cookie flags; JWT expiry/version/tamper rejection; single-use reset tokens; session revocation; 2FA TOTP/recovery/replay/lockout code; RBAC on server routes for users, earnings/timesheets, deadlines, contacts, locations, tag rules, bulk actions, security console; audit append-only trigger; upload type rejection (HTML 400, allowed PDF 201); unauthenticated file 401; private/no-store file headers; security headers (CSP, frame, nosniff, referrer, HSTS, no X-Powered-By); SQL injection login probe; NHTSA VIN decode auth/validation. Payment proof access was owner/supervisor restricted in code.

**Post-baseline and completion-pass controls (completion report: `qa-security-audit` 94/94; not re-executed for this update):** database-backed permission checks on operational APIs; location scope intersection and record-scope 404/403 responses; self-only earnings/payment/timesheet/weekly-summary defaults with explicit `view_all`/`manage` grants; payment proof restricted to owner or payment `view_all`/`manage`; invitation-only onboarding with hashed single-use tokens and canonical origin; role/deactivation session revocation; Master Admin account, role and last-active protections; append-only `user_activity_log` and `title_earnings_audits`; permanent delete triggers on submission/earnings rows; reconciliation dry-run default and reason requirement; duplicate BMV submission rejection; parent-record attachment access and uploader/manager delete checks; durable PostgreSQL rate limiting with fail-closed 503; canonical reset/invite origin (`APP_URL`); timing-safe recovery-code compare; CSRF/origin middleware on state-changing APIs.

**Open issues:** code-inspection findings `NF-01`, `NF-02` (partial), `NF-05`, `NF-06` (partial). Operational verification still open for production Blob storage, production Neon migration/backup and browser/device review (Section 10).

## 10. Test results

### 2026-12-17 audit baseline (migrations `001`–`033`)

**Executed 2026-12-17 against the production build on `http://127.0.0.1:3001`, QA PostgreSQL `vip_test_fresh` (all 33 migrations applied), and local private file storage.** These results are the audit baseline. They were not run against migrations `034`–`041` or later commits.

| Suite | Result | What it covered |
| --- | --- | --- |
| `npx tsc --noEmit` | Pass | TypeScript compile |
| `npm run build` | Pass | Production Next.js build |
| `scripts/test-file-headers.mjs` | 4/4 | Shared file headers, PDF CSP behavior, global framing CSP |
| `scripts/qa-date-audit.mjs` | 20/20 | Timestamps, transfer/workflow milestones, corrections, triggers |
| `scripts/qa-title-deadlines.mjs` | 80/80 | State tag rules, deadlines, priority, payments, overrides, history |
| `scripts/qa-bmv-location-directory.mjs` | 74/74 | BMV directory, permissions, BMV office snapshots on records |
| `scripts/qa-contacts-timeclock.mjs` | 50/50 | Contacts/dealers/roles/duplicates/merge; clocking with locations |
| `scripts/qa-earnings.mjs` | 135/135 | Rates, historical earnings, title completions, payments, corrections, snapshots (old Completed-title model) |
| `scripts/qa-bmv-documents.mjs` | 114/114 | Templates, workflows, requirements, files, library, tracking, mobile HTML |
| `scripts/qa-location-filter.mjs` | 85/85 | Global/page location filtering, dashboard/API/page consistency, PDF export |
| `scripts/qa-bulk-actions.mjs` | 114/114 | Preview, archive/restore/purge, linked records, report locks, audit |
| `scripts/qa-security-audit.mjs` | 90/90 | Auth, sessions, JWT, reset, 2FA, RBAC, files, headers, audit trigger |

**Audit baseline total: 762 QA checks passed, 0 failed; plus 4 file-header checks and a passing typecheck/build.** A live VIN decode request returned 200 for a valid 17-character VIN (`1HGCM82633A004352`, decoded 2003 Honda Accord).

### Platform completion pass (recorded in `VIP_MOTORS_COMPLETION_REPORT.md`, committed in `2239521`)

**Reported environment:** local production build (`next start`) on `http://127.0.0.1:3001` with `APP_URL=http://127.0.0.1:3001` and `LOCAL_FILE_STORAGE_DIR=/tmp/vip-storage`; QA PostgreSQL with all migrations through `041`. No production database, deployment, credentials or files were touched. **These results are from the completion report and were not re-executed for this guide update.**

| Suite | Result |
| --- | --- |
| `scripts/qa-security-audit.mjs` | 94 passed, 0 failed |
| `scripts/qa-date-audit.mjs` | 20/20 passed |
| `scripts/qa-contacts-timeclock.mjs` | 50/50 passed |
| `scripts/qa-bmv-documents.mjs` | 116/116 passed |
| `scripts/qa-bmv-location-directory.mjs` | 75/75 passed |
| `scripts/qa-title-deadlines.mjs` | 80/80 passed |
| `scripts/qa-location-filter.mjs` | 85 passed, 0 failed |
| `scripts/qa-bulk-actions.mjs` | 118 passed, 0 failed |
| `scripts/qa-rbac-earnings.mjs` | 136/136 passed (rate-limit counters cleared before run) |
| `scripts/qa-platform-completion.mjs` | 101 passed, 0 failed |
| `scripts/qa-earnings.mjs` | 91/91 passed (modern replacement; legacy script archived at `scripts/legacy/qa-earnings-legacy.mjs.bak`) |
| **Total** | **966 passed, 0 failed** |

- `npx tsc --noEmit`: passed (exit 0).
- `npm run build`: passed (exit 0).
- Known QA-only cleanup note: the platform suite leaves append-only BMV submission audit chains referenced by soft-deactivated vehicles/users; this is expected under append-only audit FKs and does not affect application data.

**Not tested / still blocked:** production Vercel Blob storage (upload/download exercised only through local private file storage); production/staging Neon migration and backup/restore drill; real interactive browser/device visual QA (HTML/mobile markup and HTTP/DB integration only); production deployment and secret configuration (including `APP_URL`). Browser visual checks for the dropdown/mobile changes from `9ebc605` were also not performed.

**QA fixtures:** `qa-bmv-documents` needs active BMV offices for IN and OH; `qa-location-filter` needs a `staff2@vipmotors.test` QA user; `qa-bulk-actions` needs submitted weekly-report revisions covering the seeded dates (admin/staff); `qa-rbac-earnings` needs at least two dealership locations (creates `QA IN Office` / `QA OH Office` when missing) and a clean `rate_limit_counters` table; `qa-platform-completion` needs the migrated DB and running app. Required QA env: `DATABASE_URL`, `BASE_URL`, `APP_URL`, `AUTH_SECRET`, `LOCAL_FILE_STORAGE_DIR`, QA account variables (`QA_ADMIN_EMAIL/PASSWORD`, `QA_STAFF_EMAIL/PASSWORD`, optional `QA_MANAGER_*`), plus `INITIAL_ADMIN_EMAIL` and optional `QA_EMAIL_BASE` for `qa-rbac-earnings.mjs`.

## 11. Completed fixes

**Audit baseline fixes (2026-12-17, verified at baseline):**

- `db/migrations/033_session_version.sql`, `lib/auth.ts`: add/check `users.session_version` in session JWT; reject stale/missing version.
- `app/api/auth/reset-password/route.ts`: increment session version on reset; write `auth.password_reset` audit event.
- `app/api/auth/logout/route.ts`: increment session version so copied cookies stop working.
- `app/api/admin/security/users/[id]/reset/route.ts`: increment session version on admin 2FA reset.
- `app/api/users/[id]/reset-link/route.ts`: require `canManageRole` for other accounts (403 for admins targeting admins/Master Admins); reject inactive target; write `user.password_reset_link_created` audit event.
- `components/UsersManager.tsx`: hide reset-password action for accounts the actor cannot manage; show "Master Admin only"/"Managed by a Master Admin".
- `scripts/qa-security-audit.mjs`: new security/authorization/file/headers/audit regression suite (90 checks in baseline).
- `scripts/qa-bulk-actions.mjs`, `scripts/qa-location-filter.mjs`: stale QA expectations corrected (clock-in location, current weekly copy).

**Post-baseline RBAC/earnings work (commit `b6484f9`, migrations `034`–`037`):**

- Migrations `034_bmv_submission_earnings.sql`, `035_rbac_users_permissions.sql`, `036_timesheet_approvals.sql`, `037_user_role_key.sql`.
- `lib/access.ts`, `lib/permissions.ts`, `lib/record-scope.ts`, `lib/user-management.ts`, `lib/user-activity.ts`, `lib/auth.ts` (`roleKey`, permission helpers), `lib/location-filter.ts` (scope intersection), `lib/roles.ts` (new role values), `lib/timesheet.ts` (approval, location checks), `lib/titles.ts` (BMV submission creation/earnings hook, edit handling, completed-title trigger removal), `lib/earnings.ts` (submission earnings lifecycle, reconciliation, privacy scope, approved-hours-only), `lib/weekly-summary.ts` (BMV submission counts, permissions).
- API routes: `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/api/vehicles/[id]/bmv-submission`, `app/api/earnings/submissions`, plus permission/location changes across existing routes and `app/api/attachments/*` and `app/api/timesheet/*`.
- UI: `app/(app)/settings/admin/users/page.tsx`, `components/admin/users/UsersPermissionsConsole.tsx`, `components/AppShell.tsx`, `components/TimesheetClient.tsx`, dashboard personal section, `app/(app)/layout.tsx`, shared dropdown primitives and mobile layout fixes (`9ebc605`).

**Completion pass (commit `2239521`, migrations `038`–`041`):**

- Migrations `038_bmv_submission_restore.sql`, `039_rate_limit_counters.sql`, `040_time_entry_breaks.sql`, `041_self_service_permissions.sql`.
- Earnings: duplicate BMV submission rejection (409); `restoreSubmissionEarnings` and `restore` API action; `TitleCompletionActions` exclude/restore UI; historical per-title earnings keep superseded rates while corrected rates apply hourly; review flags on restore; `EarningsPanel` and earnings pages updated.
- Attachments: `assertAttachmentParentAccess`, `attachmentParentLocation`, `canDeleteAttachment`; list/upload/download/delete routes enforce parent-record location and ownership rules.
- Security: `lib/app-origin.ts` canonical origin; async PostgreSQL rate limiter in `lib/api.ts`; timing-safe recovery-code compare in `lib/security-reauth.ts`; CSRF/origin checks in `middleware.ts`; `.env.example` adds `APP_URL`.
- Timesheet: `break_started_at` column, `startBreak`/`endBreak`, break handling on clock-out, `QuickClock` break controls and break deductions.
- Admin/auth guard fixes: `requireAdmin`/`requirePageAdmin` accept base role admin/master; role escalation attempts return 403; user-management route origins use `appOrigin`.
- Exports: `app/api/earnings/export/route.ts`, PDF support in `app/api/export/expenses/route.ts` and `app/api/export/timesheet/route.ts`, `lib/report-export.ts`; weekly reports Excel + PDF.
- UX: `components/RefreshButton.tsx` wired into `AppShell` header/sidebar/mobile More; BMV library management requires `bmv:manage`.
- QA: updated `qa-earnings.mjs` (91 checks), added `qa-platform-completion.mjs` (101 checks), updated security/bulk/location/BMV suites; legacy earnings suite archived at `scripts/legacy/qa-earnings-legacy.mjs.bak`.

## 12. Outstanding bugs and incomplete features

- `NF-01`: fixed in code (`TitleActivityForm` posts BMV submissions to `/api/vehicles/[id]/bmv-submission`), not yet verified by an executed test.
- `NF-02`: fixed in code (`/earnings/submissions` review page, `ReconcilePanel`, `SubmissionReattributeButton`, exclude/restore in `EarningsPanel`), not yet verified by an executed test.
- `NF-05`: mixed role vs permission checks across pages/services; compensation pages use the admin guard instead of `compensation:*`.
- `NF-06`: legacy `user` role row missing and default `role="user"` invalid in `createManagedUser`; `employee_profiles` view and `attachments.dealership_location_id` unused; global location selector lists all dealerships; `dealers` and some detail routes lack explicit scope checks; bulk actions not location-scoped.
- Operational verification still open: production/staging Neon migration after backup, restore drill, production private Blob upload/preview/download, production `APP_URL`/secret configuration, and interactive browser/device visual QA.
- No known CRITICAL baseline defect remains open. Completion pass reports all 966 checks passing; the audit baseline results remain the earlier 762-check evidence.

## 13. Known integrations and configuration requirements

- **NHTSA vPIC VIN decode** — outbound HTTPS required; no API key; live decode succeeded during audit.
- **Vercel Blob private storage** — requires `BLOB_READ_WRITE_TOKEN`; local/QA fallback uses `LOCAL_FILE_STORAGE_DIR`. Files are never served from public Blob URLs.
- **PostgreSQL/Neon** — `DATABASE_URL` runtime; `DATABASE_URL_UNPOOLED` for migrations and `scripts/backup.mjs` (`pg_dump` required). Durable rate limiting requires migration `039` (`rate_limit_counters`).
- **Vercel** — build runs `node scripts/migrate.mjs && next build`; migrations apply automatically. Back up before deploying migrations. Set `APP_URL` to the canonical HTTPS origin. `VERCEL_URL` is the fallback when `APP_URL` is unset.
- No email/SMS/third-party auth provider is integrated. Password reset, invitation and recovery links are generated by admins and returned to be shared manually.

## 14. Deployment and environment requirements

- Vercel production branch `main`; do not deploy unverified changes or without explicit authorization.
- Required production env: `DATABASE_URL`, `AUTH_SECRET` (32+ chars), `INITIAL_ADMIN_EMAIL`, `APP_URL`; `BLOB_READ_WRITE_TOKEN` for uploads. `DATABASE_URL_UNPOOLED` is recommended for migrations and backups.
- Run `npm run db:backup` before schema changes. Never edit applied migrations; add the next numbered file.
- Migrations `034`–`041` add tables/columns and backfill data:
  - `034`: historical BMV submissions become `reconciled` submissions without earnings.
  - `035`: existing non-master users get `user_locations` from time entries/default location; Master Admins get `all_locations = true`; dealership locations named VIP Motors IN / VIP Motors OH / VIP Cincy are marked `is_dealership = true` when present.
  - `036`: approval columns and `attachments.dealership_location_id` (currently unused).
  - `037`: `users.role_key` set where a matching `roles` row exists.
  - `038`: allows `restored` audit action.
  - `039`: adds `rate_limit_counters`.
  - `040`: adds `time_entries.break_started_at`.
  - `041`: adds self-service role grants for employee-facing roles.
  Review `035` and `041` before deploying against production data.
- Production migration plan (from the completion report): take a Neon backup/PITR marker and custom-format dump; test `scripts/migrate.mjs` on a production-like clone; confirm `001`–`041` tracked and existing records/snapshots unchanged; apply `038`–`041` in order during low traffic (additive and backward compatible); rollback by reverting the app deployment without dropping additive migrations, or restore the pre-migration backup if database rollback is required. Do not drop columns or rows referenced by audit history.
- After deploy verify: `/login`, admin setup/sign-in, one real Blob upload/preview/download, VIN decode external call, migration status, and the post-baseline user/roles/location/BMV-pay flows.
- Do not reset production data or delete user accounts or the legacy schema without explicit owner approval.

## 15. Data integrity and backup considerations

- `audit_log` is append-only by DB trigger; audit actor/target FKs use `ON DELETE SET NULL`. Permanent user deletion is not exposed by the app; deactivation is used instead.
- `user_activity_log` and `title_earnings_audits` block updates/deletes; `title_bmv_submissions` and `employee_title_earnings` block deletes; `employee_title_earnings` and `title_bmv_submissions` are unique per submission/transaction so one submission pays at most once. A second new submission for the same vehicle is rejected with 409. `users.role_key` references `roles(key)` with `ON UPDATE CASCADE` / `ON DELETE RESTRICT`; `user_locations` cascades on user/location delete.
- Submitted weekly report revisions store immutable snapshots; backdated rate/payment/expense/title changes must not silently rewrite them. Post-baseline reversal, restore, submission-date edits, reattribution and reconciliation flag submitted weeks instead of editing snapshots.
- Title transactions, time entry audits, payment audits and deadline overrides preserve history; corrections require reasons. Archive is recoverable; permanent purges are admin-only with dependency and submitted-report locks.
- `rate_limit_counters` is operational state, not business data; old windows are pruned best-effort after one day.
- Location snapshots preserve historical dealership/title/time/BMV context when directories change (migrations `023`/`031`). User location assignments are current access state, not historical ownership.
- Backups: `npm run db:backup` produces custom-format `pg_dump` output under `backups/`; Blob files are stored separately and must be backed up/retained according to Vercel Blob retention. Backup/restore was not exercised in the audit or completion pass.
- `users.email` has a unique lower(email) index; the app checks duplicates and returns 409.

## 16. Remaining launch blockers

Completion pass production verdict: **CONDITIONALLY READY** (see `VIP_MOTORS_COMPLETION_REPORT.md`). The audit baseline release decision was **CONDITIONAL GO** at commit `d33dc60` + fixes, migrations `001`–`033`.

Conditions before production:

1. **Production/staging migration and backup:** take a verified Neon backup/dump, run migrations `038`–`041` on a production-like clone, confirm `001`–`041` and unchanged data, and test restore. Production migrations were not run in the completion pass.
2. **Production Blob and configuration:** set `APP_URL` to the canonical HTTPS origin; verify private `BLOB_READ_WRITE_TOKEN` upload/preview/download in a nonproduction and then production environment. Only local private storage was exercised.
3. **Browser/device visual QA:** run an interactive browser and mobile/tablet visual sweep (including dropdown/mobile changes from `9ebc605`, Users & Permissions console, refresh control and exports).
4. **BMV submission UI (`NF-01`, fixed in code):** run the vehicle BMV submission form against a database and browser to confirm the dedicated endpoint saves the submission and earnings record. Typecheck passed only.
5. **Remaining UI/permission gaps (`NF-02` fixed in code; `NF-05`, `NF-06` open):** run the `/earnings/submissions` review, reattribute and reconcile flows in a browser; align role-based page/service checks with permissions; decide legacy `user` role handling and remaining location-scope gaps.
6. **Explicit deploy/merge authorization:** the completion report states merge/deploy authorization is required. (This branch is being pushed only on the owner's direct request.)

No known CRITICAL baseline defect remains after the fixes above. `NF-01` is the most likely functional regression.

## 17. Next implementation priorities

See `VIP_MOTORS_COMPLETION_ROADMAP.md` for task IDs, dependencies, acceptance criteria and status (roadmap content includes the completion addendum; detailed completion evidence is in `VIP_MOTORS_COMPLETION_REPORT.md`).

Order now:

1. Execute and browser-verify `NF-01` (vehicle BMV submission form) and `NF-02` review UI (`/earnings/submissions`, reattribute, reconcile).
2. Align remaining role-helper checks with permissions (`NF-05`) and close `NF-06` (legacy `user` role, unused schema, selector/bulk/detail scope gaps).
3. Run production migration/backup/restore drill and verify production `APP_URL` and private Blob storage.
4. Perform interactive browser/device visual QA.
5. P3: polish and documentation/test fixtures.

## 18. Verification checklist and conventions

- Permissions: server-side checks are required (`requireUser`/`requireAdmin`/`requireMasterAdmin`/`requireAccess`/`requireAccessAny`; pages use `requirePageUser`/`requirePageAdmin`/`requirePageMasterAdmin`/`requirePagePermission`), plus location scope via `assertRecordLocation`/`assertLocationAllowed`/`requireVehicleInScope`/`assertAttachmentParentAccess` and `resolveLocationFilter`. UI hiding is supplementary. Always test direct API requests as employee/title_processor/sales_office/manager/admin/master and across locations.
- Employee privacy: default to the session user's own id. Only open other employees' earnings/payments/timesheets/weekly summaries with explicit `view_all`/`manage`/`approve` permissions. Never trust a browser-supplied `userId`.
- Per-title earnings: only a saved BMV submission through the dedicated path creates pay. A vehicle may have only one BMV submission; edit the existing submission instead of resubmitting. Never add another earnings trigger (for example, Completed title status or the generic transactions route). Earnings rows and audits are permanent; correct with reverse/restore/reattribute/reconcile plus a reason, and let submitted weeks be flagged rather than rewritten.
- Invitations and links: administrators must never set or see a password. Use the hashed single-use token flow (72h invitation, 60m recovery/reset) with `appOrigin()` (canonical `APP_URL`).
- All dynamic IDs validated with `isUuid()`; parameterized SQL only; whitelist dynamic table/column fragments.
- Dates sent to `<input type="date">` are `YYYY-MM-DD`; timestamps are ISO; business timezone is `America/New_York` unless overridden.
- Title history is append-only: insert a new transaction rather than editing history; completing a transfer is idempotent. Editing a BMV submission updates the same submission/earnings record and excludes the replaced transaction.
- Never expose private Blob paths or secrets; upload via authenticated routes only; use `fileRouteHeaders()`.
- Use existing UI components and plain Tailwind style; no new UI library or heavy animation. Use `RefreshButton` for in-place data refresh instead of a full reload.
- Dropdowns use the shared tokens/classes in `app/globals.css` (`--dropdown-*`) and the primitives in `components/Dropdown.tsx` (`DropdownTrigger`, `DropdownMenu`, `useDropdownKeyboard`). Native selects get the same 44px height, arrow, focus, error and disabled rules globally. Floating menus stay inside the viewport; multi-select form filters keep selection in component state with hidden inputs so closing the menu does not drop values. Use `.label` (8px bottom margin) and `gap-4` field grids. Keep controls at least 44px tall on touch layouts.
- Rate limits use `checkRateLimit` (async, PostgreSQL-backed). Never reintroduce in-memory-only limits for protected operations.
- Migration numbers are sequential. Never edit an applied migration. Keep new migrations additive and transactional.
- Before finishing a change: run `npm run typecheck`, the relevant QA suite(s), and `npm run build` for route/schema/UI changes. Do not claim work is verified without executing it.
- Legacy `legacy` schema must not be dropped without owner approval.

## Platform Completion Addendum (2026-12-17)

**Implementation branch reported:** `feature/platform-completion`. **Baseline:** `b6484f9`. **Commit merged into `main`:** `2239521`. **Migrations added:** `038_bmv_submission_restore.sql`, `039_rate_limit_counters.sql`, `040_time_entry_breaks.sql`, `041_self_service_permissions.sql`. Full requirement matrix, QA counts, migration/backup/rollback plan and production verdict are in `VIP_MOTORS_COMPLETION_REPORT.md`.

Implemented and reported verified in this pass:

- **Access control (`AUD-004`, `AUD-005`):** `user_locations` assignment and `all_locations`; server-side location scope across API, pages, exports, downloads, dashboard and search. User management supports create/edit names/email/role, location assignment, activate/deactivate/reactivate, password reset links, MFA reset and session-version revocation with audit records. Last-active Master Admin and escalation safeguards enforced server-side.
- **Attachments (`AUD-006`):** uploads and download/list require access to the parent record; delete requires uploader/`canSupervise`/admin plus permission; payment proofs remain protected; BMV files require BMV access.
- **Earnings and timekeeping:** per-title earnings are created only by a saved qualifying BMV submission; a second new submission for the same vehicle is rejected (409); edits reuse the same submission. Reverse/restore require admin + reason, write `title_earnings_audits` (`reversed`/`restored`) and flag submitted weeks without rewriting snapshots. Rate corrections preserve superseded rates for historical per-title earnings while recalculating live hourly pay and flagging submitted weeks. Break tracking adds `time_entries.break_started_at`, `break_start`/`break_end` clock actions and break deductions in weekly totals. Migration `041` restores self-service permissions for employee-facing roles.
- **Exports:** weekly summary Excel + PDF; employee timesheet Excel + PDF; expense Excel + PDF; earnings/payment history Excel + PDF (`/api/earnings/export?format=xlsx|pdf`). Exports enforce the same permission and location scope as their pages.
- **Security (`AUD-007`–`AUD-010`):** durable PostgreSQL rate limiter fails closed (503) on errors; reset/invite links use canonical `APP_URL`/Vercel URL and ignore spoofed forwarded host; recovery codes use `crypto.timingSafeEqual` with length-safe handling; CSRF middleware validates Origin/`Sec-Fetch-Site` for state-changing `/api/*` requests.
- **UX:** shared `RefreshButton` calls `router.refresh()` while preserving route, query string, location cookie, filters and unsaved client state; wired to desktop header, sidebar and mobile More. Mobile bottom nav remains Dashboard, Vehicles, Customers, Time Clock, More with 44px targets.
- **BMV library:** shared template/form create/edit/archive requires `bmv:manage` (admin/master); viewers keep read access.

### Final automated verification (reported)

`tsc --noEmit` passed; `npm run build` passed. 966 QA checks passed, 0 failed across 11 suites: security 94, date-audit 20, contacts/timeclock 50, BMV documents 116, BMV location/directory 75, title deadlines 80, location filter 85, bulk actions 118, RBAC/earnings 136, platform completion 101, earnings 91. Legacy pre-BMV-trigger `qa-earnings.mjs` was replaced with a current-model suite and archived at `scripts/legacy/qa-earnings-legacy.mjs.bak`.

### Production readiness verdict: CONDITIONALLY READY

Local QA production build, database migrations `038`–`041`, API/DB workflows, local private storage and HTML/mobile markup checks passed. Remaining conditions before production: run migrations on a staging/production-like Neon clone after a verified backup; set `APP_URL` and verify private `BLOB_READ_WRITE_TOKEN` storage in a nonproduction environment; perform an interactive browser/device visual sweep; obtain explicit deploy/merge authorization. Do not run production migrations or deploy without that authorization.
