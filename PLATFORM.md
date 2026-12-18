# VIP Motors Platform Guide

Canonical reference for agents and developers. Read this before changing the app.
For the release-readiness audit evidence and findings, see
`VIP_MOTORS_QA_SECURITY_AUDIT.md`. For the prioritized work queue, see
`VIP_MOTORS_COMPLETION_ROADMAP.md`.

**Audit date:** 2026-12-17
**Audited baseline commit:** `d33dc60` (branch `freebuff/669dab805a795b428fc803f4`)
**Audit branch:** `audit/release-readiness`
**Audit fixes:** `9f16d84` (security fixes + QA), `9390383` (2FA security tests); documentation is in the final branch commit.
**Audit baseline automated results (migrations `001`–`033`):** 762 QA checks passed, 0 failed across 9 API/DB/page suites, plus 4 file-header checks and a passing `tsc --noEmit` and production `next build` (see Section 10).
**Post-baseline commits covered by this guide:** `9ebc605` (shared dropdown UI and mobile form layout) and `b6484f9` (migrations `034`–`037`: per-title pay from BMV submissions, user management, roles and permissions, location scope, employee privacy, timesheet approvals). **All post-baseline items are IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST.** The 2026-12-17 test results and audit findings below are the audit baseline. They were not re-run after this code.

## Status labels

| Label | Meaning |
| --- | --- |
| **VERIFIED WORKING** | Executed against the application and database in the 2026-12-17 audit baseline, with passing checks. Applies to the audit baseline code only. |
| **IMPLEMENTED BUT NOT YET VERIFIED** | Post-baseline code exists and was inspected, but no executed test has been recorded for it. |
| **IMPLEMENTED BUT NOT FULLY VERIFIED** | Code exists and was inspected, but no complete executed test covered it in the audit baseline. |
| **PARTIALLY IMPLEMENTED** | Some of the workflow exists; required parts are missing or incomplete. |
| **BROKEN** | Executed and failed with no fix applied. |
| **NOT IMPLEMENTED** | No implementation exists. |
| **BLOCKED / NEEDS DECISION** | Cannot be finalized without an owner decision on business rules or permissions. |

## 1. Project overview

VIP Motors Title Tracker is a private internal web app for VIP Motors dealerships
(IN, OH, and Cincinnati). It tracks vehicles and titles, title history, dealers,
customers, customer title transfers and temporary-tag deadlines, BMV document
workflows, timesheets with approvals, earnings/pay (hourly from approved time and
per-title from BMV submissions), expenses, weekly reports, bulk archive and
recovery, locations and per-user dealership location scope, user management with
roles and permissions, employee data privacy, and platform security.

Keep the existing architecture, branding, authentication, VIN decoder and
database relationships. Do not add modules without a request.

## 2. Current architecture and technology stack

- **Framework:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS
- **Database:** PostgreSQL via `pg` (pooled `DATABASE_URL` at runtime; `DATABASE_URL_UNPOOLED` for migrations/backups). Neon in production.
- **Storage:** Vercel Blob private store through server routes only (`BLOB_READ_WRITE_TOKEN`). Local development/QA uses `LOCAL_FILE_STORAGE_DIR` when configured; production requires Blob.
- **Auth:** email + password (`bcryptjs` cost 12), signed HTTP-only cookie (`jose`, HS256), optional TOTP 2FA with encrypted secret and recovery codes, database-backed login attempts and MFA lockout. Signed-in users receive a permission set and dealership location scope loaded from the database on each request (post-baseline, not yet verified by an executed test).
- **VIN decoder:** NHTSA vPIC API (no key), server route with in-memory cache and rate limit.
- **Documents/exports:** PDF built in-app (`lib/pdf.ts` + `fflate`), Excel via `exceljs`.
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
  - `settings/account`, `settings/admin`, `settings/admin/users` (Users & Permissions console, post-baseline), `settings/locations`, `settings/bmv-locations`, `settings/tag-rules`, `settings/recently-deleted`
  - `account/security`, `admin/security`
- `app/api/` — route handlers:
  - Auth/account: `auth/login`, `auth/login/mfa`, `auth/logout`, `auth/reset-password`, `setup`, `account/2fa/*`, `vin/decode`
  - Admin: `admin/security/*`, `admin/users/*` (post-baseline), `admin/roles/*` (post-baseline), `admin/activity` (post-baseline), `users` (POST now uses the invitation flow), `users/[id]/reset-link`
  - Vehicles/titles: `vehicles`, `vehicles/[id]`, `vehicles/[id]/title`, `vehicles/[id]/transactions`, `vehicles/[id]/bmv-submission` (post-baseline)
  - Customers/contacts/dealers/deals: `customers`, `customers/[id]`, `customers/[id]/archive`, `customers/check-duplicates`, `contacts`, `contacts/[id]`, `contacts/[id]/roles`, `contacts/[id]/merge`, `contacts/check-duplicates`, `dealers`, `dealers/[id]`, `deals`
  - Transfers/deadlines: `transfers`, `transfers/[id]`, `transfers/[id]/complete`, `transfers/[id]/overrides`, `transfers/[id]/payments`, `transfers/[id]/tag-photo`, `title-deadlines`, `title-deadlines/[id]`, `title-deadline-settings`, `tag-rules`, `tag-rules/[id]`
  - BMV: `bmv/documents/*`, `bmv/library/*`, `bmv/states/*`, `bmv/templates/*`, `bmv/workflows/*`, `bmv/options`, `bmv-locations`, `bmv-locations/[id]`
  - Locations: `locations`, `locations/[id]`, `location-filter`
  - Timesheet: `timesheet`, `timesheet/clock`, `timesheet/entries/[id]` (approval action, post-baseline)
  - Earnings: `earnings`, `earnings/rates`, `earnings/rates/[id]/correct`, `earnings/payments`, `earnings/payments/[id]`, `earnings/title-completions/[id]` (rejects changes after `034`), `earnings/submissions` (post-baseline)
  - Expenses: `expenses`, `expenses/[id]`
  - Weekly summary: `weekly-summary`, `weekly-summary/submit`, `weekly-summary/export`, `weekly-summary/receipts`
  - Files, export, bulk: `attachments`, `attachments/[id]`, `attachments/[id]/file`, `export/timesheet`, `export/expenses`, `bulk-actions/preview`, `bulk-actions/archive`, `bulk-actions/restore`, `bulk-actions/delete`
- `app/login`, `app/setup`, `app/forgot-password`, `app/reset-password` — public auth pages.
- `components/` — client UI: shell/navigation (`AppShell`), `GlobalLocation`, `RecordLocationFilter`, forms and pickers, managers (`UsersManager`, `admin/users/UsersPermissionsConsole`, `LocationsManager`, `BmvLocationsManager`, `BmvLibraryManager`, `BmvTemplatesManager`, `BmvStatesManager`, `RecentlyDeletedManager`), `AttachmentManager`, `ReceiptManager`, `EarningsPanel`, `EarningsSubnav`, `PaymentHistoryList`, `WeeklyReportView`, `WeeklySubmitPanel`, `WeeklyTimesheetEditor`, `TimesheetClient`, `QuickClock`, `Dropdown` primitives, badges and icons.
- `lib/` — domain logic: `auth`, `access`, `permissions`, `record-scope`, `roles`, `user-management`, `user-activity`, `api`, `db`, `audit`, `password`, `two-factor`, `security-policy`, `security-reauth`; `vehicles`, `titles`, `title-deadlines`, `title-deadline-calc`, `transfers`, `customers`, `customer-activity`, `customer-vehicles`, `dealers`, `deals`, `contacts`, `locations`, `location-filter`; `bmv-documents`, `bmv-locations`, `bmv-upload`, `bmv-location-format`; `timesheet`, `earnings`, `weekly-summary`, `weekly-export`, `weekly-export-source`, `weeks`, `timezone`; `expenses`, `attachments`, `blob`, `document-paths`, `file-response`; `bulk-actions`, `bulk-action-types`; `dashboard`, `format`, `validation`, `constants`, `pdf`, `users`.
- `db/migrations/` — ordered SQL migrations `001`–`037` (applied in filename order, each in a transaction). `034`–`037` are post-baseline and not yet verified by an executed test.
- `scripts/` — `migrate.mjs`, `backup.mjs`, `test-file-headers.mjs`, and QA suites `qa-*.mjs` (including post-baseline `qa-rbac-earnings.mjs`, not yet executed/recorded).
- `legacy` schema — old tables kept after migration 016. The app never reads them. Do not drop them without owner approval.

Environment variables:

| Name | Use |
| --- | --- |
| `DATABASE_URL` | Pooled runtime PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | Direct connection for migrations/backups (falls back to `DATABASE_URL`) |
| `AUTH_SECRET` | 32+ characters; signs sessions and reset tokens, encrypts 2FA secrets |
| `BLOB_READ_WRITE_TOKEN` | Private Vercel Blob token. Uploads need it; other features work without it. |
| `INITIAL_ADMIN_EMAIL` | Only email allowed to run first-time `/setup` |
| `NEXT_PUBLIC_BUSINESS_TIMEZONE` | Optional IANA timezone override; defaults to `America/New_York` |
| `LOCAL_FILE_STORAGE_DIR` | Local/QA-only file storage directory used when Blob is not configured |

Do not commit secrets or read real values into logs or reports.

## 3. Database and data relationships

All tables are in `public` unless noted. Migrations `001`–`037` are applied on deploy; never edit an applied migration.

**Auth, security, audit, users (post-baseline items in `034`–`037` are not yet verified by an executed test)**

- `users` — name, unique case-insensitive email, bcrypt `password_hash`, base `role` (`master_admin|admin|manager|title_processor|sales_office|user`), `role_key` (assigned role key from `roles`; may be a custom role; added in `037`; NULL falls back to `role`), `is_active`, `default_location_id`, 2FA columns, `session_version` (`033`), plus `first_name`, `last_name`, `phone`, `job_title`, `hire_date`, `employee_notes`, `last_login_at`, `invitation_sent_at`, `invited_by`, `must_accept_invite`, `all_locations` (`035`).
- `roles` (`035`) — system and custom roles (`key`, `name`, `description`, `is_system`, `created_by`, `created_by_name`, timestamps). System rows: `master_admin`, `admin` (Dealership Administrator), `manager`, `title_processor`, `sales_office`, `employee`. Custom roles are created by administrators. **There is no `user` row in `roles`.**
- `permissions` (`035`) — permission catalogue (`module`, `action`, `label`, `description`, `sort_order`), unique `(module, action)`. Actions: `view`, `create`, `edit`, `delete`, `approve`, `export`, `manage`, and `view_all` (earnings and payments only).
- `role_permissions` (`035`) — grants per role with `granted_by` and `granted_at`.
- `user_locations` (`035`) — user-to-dealership-location assignment with `assigned_by`, `assigned_by_name`, `assigned_at`; cascades on user/location delete.
- `user_activity_log` (`035`) — append-only employee/role administrative history (actor, affected user, action type, description, `previous_value`/`new_value` JSONB, IP, timestamp). Update and delete are blocked by trigger.
- `employee_profiles` view (`035`) — personal employment details plus assigned locations. **No app code reads this view yet.**
- `password_reset_tokens` — hashed single-use tokens with expiry, creator and `used_at` (also used for invitations and recovery links).
- `user_recovery_codes`, `auth_challenges`, `auth_attempts` — recovery code hashes, single-use MFA challenges, password/MFA attempt log.
- `security_settings` — 2FA enforcement policy by role and grace/enforcement windows.
- `audit_log` — append-only security/administrative history. Database trigger `audit_log_append_only` blocks updates/deletes. Audit IDs for actor/target use `ON DELETE SET NULL`.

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
- `bmv_library_forms`, `bmv_library_form_templates` — shared blank-form document library with template links and archive support.
- `bmv_locations` — shared BMV office directory (name, state, address, notes, active flag); referenced by `title_transactions` and transfers with historical snapshots.

**Locations**

- `locations` — shared directory with `is_dealership` flag. Dealership locations are selectable in the global location filter, time tracking, vehicle/location fields, reports, and user location assignments. Non-dealership aliases (BMV, Customer, dealers, Other) are preserved for historical references. Migrations `022`–`024` added filtering, history snapshots and the dealership flag.

**Time clock**

- `time_entries` — one shift per row; `clock_in`, optional `clock_out`, breaks, hours, notes, `original_clock_in`/`original_clock_out`, `location_id` and `location_name_snapshot` (`031`), archive fields. Partial unique index allows one open shift per user. `036` adds `approved_at`, `approved_by`, `approved_by_name`, `approval_note`.
- `time_entry_audits` — creation/correction/deletion/restoration snapshots with reason, actor and timestamp. `036` extends allowed `action` values with `approval` and `approval_removed`.

**Earnings/pay (post-baseline `034` items are not yet verified by an executed test)**

- `employee_compensation_rates` — effective-dated hourly wage and per-title pay history.
- `title_bmv_submissions` (`034`) — one row per recorded `bmv_submission` activity: snapshot of vehicle/VIN/customer/deal number/dealership location/BMV office/submission date/submitting employee/rate/pay per title; `status` (`qualifying|reversed`), reversal fields, `source` (`recorded|reconciled`). Unique on `title_transaction_id`. Delete blocked by trigger. Also stores `created_by`/`updated_by` and timestamps.
- `employee_title_earnings` (`034`) — exactly one earnings record per qualifying submission (unique `submission_id`): employee, original employee, rate, `pay_per_title`, fixed `amount`, `submission_date`, `week_start`/`week_end` (`week_end = week_start + 6`), `status` (`active|reversed`), reversal and attribution fields. Delete blocked by trigger. Rate/amount `CHECK (>= 0)`.
- `title_earnings_audits` (`034`) — append-only audit rows for `earned`, `corrected`, `reversed`, `reattributed`, `reconciled`, `reconciliation_reversed`, with reason, actor and previous/new JSON values. Update/delete blocked by trigger.
- `title_completions`, `title_completion_records`, `title_completion_corrections` — legacy completed-title qualification records, links to title transactions/workflows/transfers, and correction history. They no longer drive per-title pay after `034`.
- `employee_payments`, `payment_allocations`, `payment_audits` — payments received, partial/allocated payments, corrections/voids with audit history.
- `weekly_earnings_snapshots`, `weekly_report_review_flags` — weekly compensation snapshots and flags when backdated rate changes affect a submitted week. `034` adds `weekly_report_review_flags.submission_id` so reversal, date edits, reattribution and reconciliation can flag affected submitted reports.

**Weekly reports and expenses**

- `expenses` — date, description, category, amount/payment method, vehicle/dealer/customer/title-transaction links, location fields, archive fields.
- `weekly_reports`, `weekly_report_revisions` — Monday–Sunday report state and immutable submitted revisions with JSON `snapshot`, version, submitter, timestamps and correction reason. `017`–`018` and `023` added report/location snapshot support.
- `platform_state`, `platform_refreshes` — internal sync/location metadata.

**Files, bulk actions**

- `attachments` — polymorphic `entity_type`/`entity_id` for `vehicle`, `title_record`, `title_transaction`, `customer_transfer`, `expense`, `customer`, `bmv_requirement`, `bmv_library_form`, `payment`, `dealer`. `036` adds nullable `dealership_location_id` (indexed); **no app code reads or writes this column yet**. Bytes stay in private storage; `deleted_at`/`deleted_by` support recoverable archive.
- Bulk actions are service-level over the same tables (archive/restore/permanent delete with dependency and submitted-report checks) and write `audit_log` events (`bulk.archive`, `bulk.restore`, `bulk.purge`).

**Inventory of tables (public):** `attachments`, `audit_log`, `auth_attempts`, `auth_challenges`, `bmv_library_form_templates`, `bmv_library_forms`, `bmv_locations`, `bmv_requirement_notes`, `bmv_states`, `bmv_template_requirements`, `bmv_workflow_activities`, `bmv_workflow_notes`, `bmv_workflow_requirements`, `bmv_workflow_templates`, `bmv_workflows`, `contact_activities`, `contact_roles`, `contacts`, `customer_activities`, `customer_transfers`, `customer_vehicles`, `customers`, `dealers`, `deals`, `employee_compensation_rates`, `employee_payments`, `employee_title_earnings`, `expenses`, `locations`, `password_reset_tokens`, `payment_allocations`, `payment_audits`, `permissions`, `platform_refreshes`, `platform_state`, `role_permissions`, `roles`, `schema_migrations`, `security_settings`, `temp_tag_rule_versions`, `temp_tag_rules`, `temporary_tag_records`, `time_entries`, `time_entry_audits`, `title_bmv_submissions`, `title_completion_corrections`, `title_completion_records`, `title_completions`, `title_deadline_activity_history`, `title_deadline_calculations`, `title_deadline_overrides`, `title_deadline_payment_records`, `title_deadline_settings`, `title_earnings_audits`, `title_records`, `title_transactions`, `user_activity_log`, `user_locations`, `user_recovery_codes`, `users`, `vehicles`, `weekly_earnings_snapshots`, `weekly_report_review_flags`, `weekly_report_revisions`, `weekly_reports`. Also view `employee_profiles` (`035`).

## 4. Authentication and authorization model

**Authentication (audit baseline, verified working)**

- Login is email + password. Unknown accounts and wrong passwords return the same generic 401; a bcrypt comparison always runs. Password policy: at least 10 characters with a letter and a number.
- Sessions are signed JWTs in the `vip_session` cookie: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour lifetime (`Max-Age=28800`). The payload contains `sub` (user id) and `ver` (`users.session_version`).
- `getCurrentUser()` re-reads the user on each request and rejects inactive users or tokens whose `ver` does not match `users.session_version`. It also returns `roleKey` (`users.role_key || users.role`, post-baseline).
- `session_version` increments on password reset, admin 2FA reset, logout, password acceptance through invitation/recovery, and post-baseline user role change or activation-status change. Older cookies stop working immediately.
- First-run `/setup` is gated by `INITIAL_ADMIN_EMAIL` and creates the first Master Admin only when no users exist.
- Password reset links are generated by an admin (`POST /api/users/:id/reset-link`), are single-use, expire in 60 minutes, and are stored hashed. An admin may generate links for their own account and for roles they manage (`canManageRole`); they cannot generate links for other admins or Master Admins. Events are written to `audit_log`.
- 2FA: TOTP (RFC 6238, one-step drift, no replay), encrypted secret at rest, 10 single-use recovery codes, single-use 10-minute login challenge, 8 failures lock MFA for 15 minutes, policy enforcement via `security_settings` and `security-policy.ts`. The Master Admin security console allows resetting another user's 2FA with re-authentication and a reason; that reset also increments `session_version`.
- Sensitive re-authentication (`security-reauth.ts`) checks the actor's password plus a 2FA/recovery code where required.
- Post-baseline: successful login and MFA completion update `users.last_login_at`. This is implemented but not yet verified by an executed test.

**Roles and permissions (post-baseline `035`/`037` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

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

Default grants seeded by migration `035` are least-privilege:

- **Master Administrator:** `*` (all permissions). The role always resolves to `*` and cannot be reduced.
- **Dealership Administrator (`admin`):** dashboard; full vehicles, titles, transfers, customers, dealers, BMV and documents access; timesheets `approve`/`export`/`manage`; expenses full access; weekly summary `approve`/`export`; reports `view`/`export`; users `view`/`create`/`edit`; administration `view`/`edit`. **No `users:manage`, `administration:manage`, `compensation:*`, `earnings:*` (beyond implicit self), or `payments:*` grants.**
- **Manager:** dashboard; vehicles/titles/transfers edit + export; customers edit + export; dealers view/create/edit; BMV view/create/edit; documents view/create/edit/export; timesheets `approve`; expenses view/create/edit; weekly summary `approve`; reports `view`. No delete, no compensation, no earnings/payments grants beyond implicit self.
- **Title Processor:** dashboard; vehicles/titles/transfers view/create/edit; customers view; dealers view; BMV view/create/edit; documents view/create/edit/export; expenses view/create. No compensation.
- **Sales / Office:** dashboard; vehicles view; titles view; transfers view; customers view/create/edit; dealers view; documents view/create.
- **Employee (`employee`):** `dashboard:view`.

`IMPLICIT_SELF_PERMISSIONS` are always granted to every signed-in user: own `timesheets:view/create/edit`, `earnings:view`, `payments:view`, `weekly_summary:view/create/edit`, `expenses:view/create`. They cover only the user's own records.

Access enforcement:

- `loadAccessContext()` (`lib/access.ts`) loads permissions from `role_permissions` for the effective role plus `all_locations` and `user_locations` on every request. Master Admins receive `*`.
- `requireAccess` / `requireAccessAny` enforce permissions in API routes. `requirePagePermission` redirects unauthorized pages to `/dashboard`. `requirePageUser` checks sign-in only; `requireAdmin` / `requirePageAdmin` pass Master Admin or a role holding `administration:manage` or `users:manage`; `requireMasterAdmin` passes only Master Admin.
- `lib/record-scope.ts` enforces location scope on records. `resolveLocationFilter()` intersects the global selector, page tokens and the user's location scope.
- Only Master Administrators can change role permissions (`updateRole` rejects non-master callers and locks the `master_admin` role). `role.created` and `role.permissions_changed` are written to `user_activity_log`.
- Admin endpoints still use mixed guards: `/api/admin/users/*`, `/api/admin/roles` (GET/POST), `/api/admin/activity`, `/api/users` (POST) and `/api/users/[id]/reset-link` use `requireAdmin`; `/api/admin/roles/[id]` GET uses `users:view` and PATCH uses `users:manage`. The `/settings/admin/users` page uses `users:view`; `/settings/admin` uses `requirePageAdmin`. Because the default Dealership Administrator lacks `users:manage` and `administration:manage`, `/settings/admin` redirects for that role and `/api/admin/*` actions return 403 (see `NF-03`). Some write routes double-gate on both a permission and `requireAdmin`: BMV templates/states/archive, tag rules, and legacy user routes.

**User management (post-baseline `035`/`037` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

Code: `lib/user-management.ts`, `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/(app)/settings/admin/users/page.tsx`, `components/admin/users/UsersPermissionsConsole.tsx`, `components/UsersManager.tsx` (legacy admin page).

- **Add employee** with first/last name, phone, job title, hire date, notes, role and dealership locations. Administrators cannot set a password: the API returns 400 if `password` is sent. A single-use invitation token (72h, hashed) is issued and the returned link lets the employee set their own password. `/api/users` POST now also uses this invitation flow.
- **Edit employee** details, change role, assign dealership locations, deactivate/reactivate (DELETE sets inactive), resend invitation, and create a 60-minute recovery link. Actions are on `POST /api/admin/users/[id]/actions` (`activate`, `deactivate`, `assign_role`, `assign_locations`, `resend_invitation`, `initiate_recovery`) and `PATCH/DELETE /api/admin/users/[id]`.
- **Protections:** role and deactivation changes increment `session_version`. The Master Admin account cannot be deactivated or demoted. Users cannot change their own role or deactivate themselves. Dealership Administrators cannot manage Master Admins or other admins, and cannot assign locations outside their own access (`all_locations` is Master Admin only). Master Admins always have all locations.
- **Reads:** `GET /api/admin/users/[id]` returns details, assigned locations and recent activity; `GET /api/admin/activity` lists `user_activity_log`; `GET/POST /api/admin/roles` list/create roles; `GET/PATCH /api/admin/roles/[id]` read/update a role.
- **UI:** Users & Permissions console with Users / Roles / Activity tabs. Permission matrix editing is Master Admin only in the client and server. The older `/settings/admin` page still renders `UsersManager` and reset-link controls.
- **Tokens:** invitations and recovery links use `password_reset_tokens` and `/reset-password`; acceptance marks the token used and increments `session_version`. Both link types build their URL from `x-forwarded-host`/`x-forwarded-proto` (same origin behavior as `AUD-008`).

**Location scope (post-baseline `035`/`036` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

The 2026-12-17 audit baseline finding `AUD-004` recorded that location filtering was only a view filter and not per-user authorization. Migration `035` adds `users.all_locations` and `user_locations`. Post-baseline code implements per-user dealership location scope:

- Master Administrators and users with `all_locations = true` may work across all dealership locations. Other users are limited to their `user_locations` rows. Migration `035` backfills existing non-master users from their time entries (as owner or creator) and default location, and sets Master Admins to all locations.
- `resolveLocationFilter()` intersects the global selector and page tokens with `accessLocationScope(access)`. The selector can narrow the view but never widen it. Users with no assigned locations get an empty scope. Restricted users never see `Unassigned` records.
- List APIs for vehicles, customers, contacts, transfers, title deadlines, expenses, timesheets, BMV workflows and weekly summaries pass through `resolveLocationFilter`. Detail/write APIs use `assertRecordLocation` (404 when outside scope) or `requireVehicleInScope`; chosen dealership locations are validated with `assertLocationAllowed` (403). Scoped record types in `lib/record-scope.ts`: `customer`, `vehicle`, `transfer`, `expense`, `bmv_workflow`, `time_entry`, `title_transaction`.
- Clock-in requires an assigned dealership location (`/api/timesheet/clock`, `lib/timesheet.ts`). Timesheet review/edit requires a shared location or `all_locations`; entry approval checks the entry's location.
- `user_locations` changes do not increment `session_version`; scope is loaded from the database on each request.
- **Known gaps by code inspection:** the global location selector still lists all active dealership locations (`listDealershipLocations` is not filtered by access); attachments, attachment delete routes, and bulk-action routes are not location-scoped; `dealers` is not in the scoped record list; `GET /api/title-deadlines/[id]` and `/api/transfers/[id]/payments` lack an explicit record-scope check; customer detail loads with `{ mode: "all" }` after the scope check.

**Employee privacy (post-baseline `034`/`035` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

- Earnings, payments, timesheets and weekly summaries are self-scoped by default. `GET /api/earnings`, `/api/earnings/payments`, `/api/timesheet`, `/api/weekly-summary` use the session user's id unless the caller has the explicit `earnings:view_all` / `payments:view_all` (or `manage`) permission; a browser-supplied `userId` for another employee returns 403.
- `earnings:view_all` opens the earnings dashboard/review list for other employees (`GET /api/earnings/submissions`). `payments:create` is required to record payments. `payments:view_all` withholds other employees' payment proofs and payment lists. `compensation:view` is required to read compensation rates and `compensation:edit` to set them (a `compensation:view` holder without `earnings:view_all` sees only their own rate). `earnings:manage` is required for reversal/reconciliation.
- Payment proof files (`GET /api/attachments/:id/file`, `/api/attachments`) allow the owning employee or a caller with Master, `payments:view_all` or `payments:manage`. Uploading payment proof requires `payments:create` (and `documents:create`).
- Own weekly summary is always the full personal summary. Location filters only narrow other employees' summaries for reviewers with `weekly_summary:approve` or `timesheets:approve`.
- The dashboard shows the signed-in user's own hours, expected/received/outstanding pay and recent BMV submissions. Sidebar and dashboard cards are filtered by the caller's permissions (`AppShell` receives the permission list from the layout).
- Employee detail fields (phone, job title, hire date, notes) are returned only from admin user routes. `employee_profiles` view exists but is not used by app code.

**Timesheet approvals (post-baseline `036` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

- Time entries have `approved_at/by/by_name/approval_note`. `setEntryApproval` approves or removes approval only for users with `timesheets:approve` or `timesheets:manage` (or Master), on completed shifts, outside the actor's own account (Master may self-approve), and within the actor's location scope. Approval and removal write `time_entry_audits` with action `approval` / `approval_removed`.
- Hourly earnings count only approved time entries (`approved_at IS NOT NULL`) with a clock-out, inside the selected location scope. Unapproved hours show $0 hourly earnings until approved. Weekly timesheet hours still show all counted closed entries.
- `TimesheetClient` shows an Approved state and an approve/unapprove toggle. `PATCH /api/timesheet/entries/:id` with `{ action: "approve" | "unapprove" }` requires `timesheets:edit` and `timesheets:approve` and calls `setEntryApproval`. `lib/timesheet.ts` also checks location when approving.

**Per-title earnings trigger (post-baseline `034` — IMPLEMENTED BUT NOT YET VERIFIED BY AN EXECUTED TEST)**

- Per-title pay now starts from a saved BMV Submission, not from a Completed title. The dedicated endpoint is `POST /api/vehicles/[id]/bmv-submission` (requires `titles:edit` and vehicle scope; validates dealership location with `assertLocationAllowed`). `GET /api/vehicles/[id]/bmv-submission` lists submissions for one vehicle (`titles:view` and vehicle scope). The generic transactions route rejects `transaction_type: "bmv_submission"` with 400 ("Use the BMV Submission action to record a BMV submission."), so there is one earning path.
- Saving a new BMV submission (inside the same transaction) creates one `title_bmv_submissions` row and, when a submitting employee is known, one `employee_title_earnings` row with the pay rate and amount effective on the submission date, `week_start`/`week_end` for the submission week, and an `earned` audit row. The submitter defaults to the signed-in user and can be set with `submitted_by`.
- Recorded amounts are fixed on the earnings row: later rate changes do not rewrite existing earnings. Editing the submission date moves the earnings record to the new week and writes a `corrected` audit row without creating a second record. Editing a replaced transaction marks the old transaction excluded. Reversed submissions cannot be edited (409).
- `POST /api/earnings/submissions` supports `reverse` (`earnings:manage`, reason required), `reattribute` (`earnings:edit`, reason required, updates employee and submission submitter), and `reconcile` (`earnings:manage`, dry run by default, `apply: true` requires a reason, idempotent, skips submissions without employee/rate). `GET /api/earnings/submissions` requires `earnings:view_all` and accepts `userId`, `from`, `to`, `status`, `limit`.
- Reversal, date edits, reattribution and reconciliation flag affected submitted weekly reports through `weekly_report_review_flags` instead of silently changing submitted snapshots. Successful actions write `title_earnings_audits` and `audit_log` events.
- Migration `034` backfills existing non-excluded `bmv_submission` transactions into `title_bmv_submissions` with `source = 'reconciled'` and no earnings row. These historical rows pay nothing until an authorized administrator runs reconciliation with a reason.
- Weekly work summary counts `titles.processed`/`completed` as unique vehicles with `bmv_submission` activities in the week and includes a `bmv_submissions` activity count. Old earnings UI text "completed" now means qualifying BMV submissions. `POST /api/earnings/title-completions/[id]` rejects changes with 400 ("Title completion no longer controls per-title earnings. Reverse the BMV submission instead.").
- **UI gap:** no page or component currently posts to `/api/vehicles/[id]/bmv-submission` or calls the earnings review actions. `TitleActivityForm` still posts a `bmv_submission` activity to `/api/vehicles/[id]/transactions`, which now rejects it. See Section 8.

**Audit baseline role table (kept as audit baseline reference)**

| Role | Access at 2026-12-17 audit baseline |
| --- | --- |
| `user` (Staff) | Main modules; own timesheet/earnings; add/edit expenses; view shared contacts/BMV library; create/manage assigned work. |
| `manager` | Staff plus view/correct/delete any timesheet, delete expenses, duplicate-VIN override, deadline override, view team earnings/payment history, record/correct payments. |
| `admin` | Manager plus user creation/reset links for manager/staff, dealership/location/tag-rule settings, BMV templates/states/directory, compensation rate settings, title completion corrections, contact merges, permanent bulk delete/recently-deleted recovery. |
| `master_admin` | Admin plus security policy/console/audit, creating/promoting Master Admins, resetting other users' 2FA, all-role management. |

Helpers in `lib/roles.ts`: `isAdminRole`, `isMasterAdminRole`, `canSupervise`, `canOverrideDuplicate`, `canManageRole`. API routes use `requireUser` / `requireAdmin` / `requireMasterAdmin` (or, post-baseline, `requireAccess`) inside `apiHandler`; pages use `requirePageUser` / `requirePageAdmin` / `requirePageMasterAdmin` (or `requirePagePermission`). Several paths still mix base-role helpers with permission checks (see `NF-05`). Server-side enforcement is required; UI hiding is not a control.

**Attachment access**

- Files are stored privately and served only through `GET /api/attachments/:id/file` after authentication. Responses use `fileRouteHeaders()` (safe content types, `nosniff`, private no-store, PDF preview CSP behavior). Post-baseline, attachment routes require `documents:view` / `documents:create` / `documents:delete`.
- Payment proof files are restricted to the owning employee and Master/`payments:view_all`/`payments:manage` (the audit baseline used supervisor/admin roles). Uploading payment proof requires `payments:create`; the attachment service also checks base role `canSupervise` for payment uploads. BMV files are managed through BMV routes; BMV requirement/library downloads use the authenticated attachment route.
- Vehicle/customer/title/expense attachment download and delete are allowed to any holder of the document permissions; report-locked expense receipts and submitted-report records stay protected. Attachment location scope is not enforced. Migration `036` adds `attachments.dealership_location_id`, but no code reads or writes it. This remains documented as `AUD-006` (audit baseline open, with post-baseline permission gates not yet verified). Ownership/location restrictions need a business decision.

## 5. Application modules and verified status

Unless marked otherwise, **VERIFIED WORKING** rows are the 2026-12-17 audit baseline (commit `d33dc60` + audit fixes, migrations `001`–`033`). Post-baseline rows (`b6484f9`, migrations `034`–`037`) are **IMPLEMENTED BUT NOT YET VERIFIED** by an executed test. Dropdown/mobile changes from `9ebc605` are also post-baseline and not browser-reviewed.

| Module | Status | Notes / evidence |
| --- | --- | --- |
| Authentication, sessions, password reset, 2FA, role enforcement | **VERIFIED WORKING** (audit baseline) | `qa-security-audit.mjs` 90/90: cookie flags, 8h expiry, tamper/expired/legacy/stale JWT rejection, generic login errors, reset-link role limits, single-use reset, session revocation on reset/logout, inactive-user rejection, full TOTP enrol/login/recovery/replay, RBAC 403s, audit logging. Post-baseline changes to session revocation on role/deactivation and permission checks are not yet verified by an executed test. |
| User management (create, reset link) | **VERIFIED WORKING** (audit baseline for old user create + reset link) | Baseline `UsersManager` flow and `/api/users/[id]/reset-link`. |
| User lifecycle: edit, invitation-only onboarding, deactivate/reactivate, role change, location assignment, resend/recovery links, user activity log | **IMPLEMENTED BUT NOT YET VERIFIED** | `lib/user-management.ts`, `lib/user-activity.ts`, `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/(app)/settings/admin/users`, `UsersPermissionsConsole`. `/api/users` POST also changed to the invitation flow. `scripts/qa-rbac-earnings.mjs` covers much of this but has not been executed/recorded. Default Dealership Administrator guard mismatch noted in Section 4 and `NF-03`. |
| Roles & permissions (system roles, custom roles, permission matrix) | **IMPLEMENTED BUT NOT YET VERIFIED** | Migrations `035`/`037`, `lib/permissions.ts`, `lib/access.ts`, `requireAccess` across APIs, permission-filtered navigation. UI matrix edit is Master Admin only. `qa-rbac-earnings.mjs` not executed/recorded. |
| Employee privacy (own data only, `view_all` grants, payment proof restriction) | **IMPLEMENTED BUT NOT YET VERIFIED** | Self-scoped earnings/payments/timesheet/weekly summary APIs; `view_all`/`manage` gates; payment proof restrictions; dashboard own-pay card. `qa-rbac-earnings.mjs` not executed/recorded. |
| Dashboard | **VERIFIED WORKING** (audit baseline); new personal earnings/time/submissions section **IMPLEMENTED BUT NOT YET VERIFIED** | Baseline: location-filter QA checks dashboard totals against DB, selector/options, links and filtered lists; deadline summary verified. Post-baseline personal card and permission-filtered cards/submissions list inspected only. |
| Vehicles & titles | **VERIFIED WORKING** (audit baseline core), **IMPLEMENTED BUT NOT FULLY VERIFIED** (some UI flows) | Baseline vehicle/title filtering, physical vehicle vs title vs dealership location, title transactions/deadlines, archive/restore, duplicate VIN handling; live NHTSA decode returned 200; malformed VIN rejected 400. Full Add/Edit Vehicle UI flow and duplicate-VIN dialog were not browser-tested. Post-baseline: vehicle APIs require permissions and enforce location scope; attachment access still broad. |
| Customers, dealers, shared contacts | **VERIFIED WORKING** (audit baseline) | `qa-contacts-timeclock.mjs` 50/50: create customer/dealer, shared contact roles, promotion, duplicate search/block, use existing contact, contact search/profile, merge preserving history, non-admin merge blocked, dealer handoffs, customer transfer links. Post-baseline permission/location checks on customer/contact/transfer reads and detail writes are not yet verified by an executed test. |
| Customer title transfers & deadlines | **VERIFIED WORKING** (audit baseline) | `qa-title-deadlines.mjs` 80/80 and `qa-date-audit.mjs` 20/20: state tag rules IN/OH/KY, permits, verified expiration vs estimate, target/safety buffer, priority colors, payment updates/partial/paid, override authorization and history, automatic requested/submitted/completed dates, backward status preserves history, corrections require reason; `qa-bmv-location-directory` verifies BMV office requirement/snapshots. Post-baseline permission/location checks on transfer routes are not yet verified by an executed test. |
| BMV Document Center | **VERIFIED WORKING** (audit baseline) | `qa-bmv-documents.mjs` 114/114 and `qa-bmv-location-directory.mjs` 74/74: state workflows, admin templates/states, template duplicate/deactivate, workflow snapshots, requirement uploads/multiple files/replace/remove/NA/reopen/notes, progress gating, submit/complete tracking, library CRUD/filter/file versions, BMV directory CRUD/search/permissions, ticket/transfer BMV office fields. Staff could manage library forms at baseline; confirm if admin-only is desired. Post-baseline `bmv:*` permission/location checks are not yet verified by an executed test. |
| Time clock & timesheets | **VERIFIED WORKING** (audit baseline, location shifts), **IMPLEMENTED BUT NOT FULLY VERIFIED** (break UI), **IMPLEMENTED BUT NOT YET VERIFIED** (approval workflow) | Baseline `qa-contacts-timeclock` 50/50: location required, dealership-only enforcement, clock in/out, duplicate shift block, multiple location shifts, manual entry reason/location, correction audit, location breakdown, history, dashboard/mobile clock widgets; `qa-bulk-actions` 114/114 verifies time entry archive/restore/purge. Post-baseline `036`: approval columns, audited approve/unapprove action and toggle UI, clock-in restricted to assigned location, supervisor location checks, hourly earnings require approval. Not yet verified by an executed test. |
| Earnings & compensation | **VERIFIED WORKING** (audit baseline for old Completed-title trigger); per-title pay from BMV submissions and review APIs **IMPLEMENTED BUT NOT YET VERIFIED** | Baseline `qa-earnings.mjs` 135/135 covered hourly/per-title rates, effective-dated history, completed-title qualification/corrections, payments/allocations/reconciliation, snapshot preservation, review flags, audit protection. Post-baseline `034`: earnings trigger moved to recorded BMV submissions, new submission/earnings/audit tables, edit/reverse/reattribute/reconcile APIs, approval-gated hourly earnings, privacy `view_all` gates. Baseline QA expectations for title completions and unapproved hours are likely stale. No UI for recording submissions or review actions found; see Section 8. |
| Expenses | **PARTIALLY VERIFIED** (create/edit UI flow not re-executed) | Filtering, totals, location snapshots, bulk archive/restore/delete, report locks and audit verified in baseline location-filter/bulk/security suites; create/edit route code inspected. Post-baseline `expenses:*` permission and location checks are not yet verified by an executed test. |
| Weekly summary & reports | **VERIFIED WORKING** (audit baseline PDF/API/snapshots; Excel export not exercised); post-baseline BMV-submission counts and permissions **IMPLEMENTED BUT NOT YET VERIFIED** | Baseline `qa-location-filter` 85/85, `qa-earnings`, `qa-bulk-actions`: weeks, live vs stored snapshot, location breakdown, PDF export, historical snapshots, submission/corrections, locks. Post-baseline: own summary always full, reviewer scope, `bmv_submission` counts drive titles processed, `weekly_summary:approve`/`timesheets:approve` gates, new review flags via `submission_id`. Not yet verified by an executed test. |
| Location management | **VERIFIED WORKING** (audit baseline global/section filtering); per-user location scope **IMPLEMENTED BUT NOT YET VERIFIED**; remaining gaps open | Baseline `qa-location-filter` 85/85 and `qa-bmv-location-directory` 74/74: All Locations/individual/Unassigned, multi-location filters, dealership vs BMV vs physical locations, historical preservation, API/page consistency, non-dealership aliases excluded from selector/time clock. Audit baseline `AUD-004` recorded missing per-user authorization. Post-baseline `035`/`036` adds `user_locations`, `all_locations`, scope intersection, record-scope checks and restricted clock-in. Not yet verified by an executed test; selector still lists all dealerships, attachments not location-scoped, and some detail routes lack scope checks. |
| Platform-wide date & timestamp logic | **VERIFIED WORKING** (audit baseline) | `qa-date-audit.mjs` 20/20: automatic `created_at`/`updated_at` triggers, transfer requested/submitted/completed milestones, no invented dates, backward status clears current milestones while preserving history, correction reason/audit, BMV workflow start/submit/complete/reopen timestamps, forms no longer ask for manual milestone dates. Timezone uses `America/New_York` via `lib/timezone.ts`. |
| General platform UI | **IMPLEMENTED BUT NOT FULLY VERIFIED** | Search/filter, multi-select and bulk actions (114/114), archive/recovery, form validation/API errors, empty/loading states are partially covered by QA. Browser visual review, mobile screenshots/touch flows, sorting/pagination, every modal/dropdown/button and responsive layout across all pages were not performed. HTML checks for viewport/mobile controls passed. Post-baseline permission-based navigation, Users & Permissions console, and dropdown/mobile changes (`9ebc605`) were inspected only. |
| Bulk actions & Recently Deleted | **VERIFIED WORKING** (audit baseline) | `qa-bulk-actions.mjs` 114/114: preview dependency/block reasons, archive/restore/permanent delete permissions, atomic failures, linked records, submitted-report/snapshot locks, audit events, Recently Deleted pages. Post-baseline permission/location gating on bulk routes is not yet verified by an executed test. |

## 6. Implemented functionality

**Audit baseline (2026-12-17, verified working with executed checks):**

- Session auth, password reset, 2FA enrolment/login/recovery, RBAC, Master Admin security console with audit log.
- Users create + password reset links; dealership/BMV location directories; tag-rule settings and deadline settings.
- Vehicles/title records/title transactions; VIN decode; shared contacts with customer/dealer roles and merge; customer/dealer profiles with linked vehicles/title/transfer history.
- Customer title transfers with state temporary-tag calculations, deadlines, priorities, payment tracking, overrides and history.
- BMV templates, workflows with snapshots and progress rules, multi-file requirement documents, library forms with versions, BMV office directory and linkage.
- Location-based global and page filtering with historical snapshots; time clock with required dealership location; timesheets with corrections/audits; earnings with effective-dated rates, title completions, payments/allocations and snapshots; weekly reports with revisions and PDF export.
- Expenses CRUD/delete rules (edit/create UI not re-tested), attachments private serving, recoverable bulk archive/restore and permanent purge controls.

**Post-baseline code (commits `9ebc605` and `b6484f9`, migrations `034`–`037`) — implemented, not yet verified by an executed test:**

- Per-title pay from saved BMV submissions: `title_bmv_submissions`, `employee_title_earnings`, `title_earnings_audits`; single dedicated submission endpoint plus per-vehicle list; edit/date-move correction, reversal, reattribution, historical reconciliation (dry run default, reason required) and review flags for submitted weeks; completed titles no longer pay.
- User management console and APIs: invitation-only account creation, edit details, role change, activate/deactivate, dealership location assignment, resend invitation, recovery link, user activity log, role and permission management with custom roles; Master Admin protections and session revocation on role/status changes.
- Permission-based access control: `roles`, `permissions`, `role_permissions`, `loadAccessContext`, `requireAccess`/`requirePagePermission`, implicit self permissions, permission-filtered navigation.
- Dealership location scope: `user_locations`/`all_locations`, scope intersection on list pages/APIs, record-scope checks on detail/write routes, restricted clock-in, location-scoped timesheet supervision and approval.
- Employee data privacy: self-scoped earnings/payments/timesheets/weekly summary, explicit `view_all` grants, payment proof restriction, employee detail fields limited to admin routes.
- Timesheet approval workflow: approval fields, audited approve/unapprove, hourly earnings count only approved entries.
- Weekly summary uses BMV submissions as processed title count; dashboard shows the user's own earnings/time and recent BMV submissions.
- Shared dropdown design system and mobile form layout fixes (`9ebc605`, `components/Dropdown.tsx`, `app/globals.css`).

## 7. Partially implemented functionality and post-baseline gaps

- **Post-baseline code awaiting an executed test:** everything added by commits `9ebc605` and `b6484f9` / migrations `034`–`037` (listed in Section 6). `scripts/qa-rbac-earnings.mjs` was added but has no recorded execution result. The baseline QA suites were not re-run against the new code.
- **BMV submission UI (`NF-01`):** `components/TitleActivityForm.tsx` still posts `transaction_type: "bmv_submission"` to `/api/vehicles/[id]/transactions`, which now returns 400. No component was found that posts to `/api/vehicles/[id]/bmv-submission`. Recording a BMV submission from the vehicle UI is therefore likely broken by code inspection (not executed).
- **Earnings review UI (`NF-02`):** `GET/POST /api/earnings/submissions` (list, reverse, reattribute, reconcile) has no page or component caller found. Only the API and library functions exist. The dashboard shows the user's own recent submissions.
- **Dealership Administrator gate (`NF-03`):** admin actions and pages use `requireAdmin()` / `requirePageAdmin()`, which require `users:manage` or `administration:manage`. Default Dealership Administrator grants only `users:view/create/edit` and `administration:view/edit`. By code inspection:
  - `/settings/admin` redirects that role.
  - `/settings/admin/users` loads (its page guard is `users:view`), but its `/api/admin/users/*`, `/api/admin/roles` (GET/POST), and `/api/admin/activity` calls return 403.
  - BMV template, template duplicate, BMV state, workflow archive, and tag-rule write routes require both a permission and `requireAdmin`, so the default admin role also fails them.
  - Decide whether to grant `users:manage`/`administration:manage` or change the guards to permission checks.
- **Compensation page guards (`NF-05`):** `/earnings/settings` and `/earnings/history` use `requirePageAdmin()` instead of `compensation:view`/`compensation:edit`; the earnings page links them based on `compensation` permissions. A custom role with compensation access but not admin permission is redirected. `EarningsSubnav` on those pages uses `isAdminRole`.
- **Mixed permission vs role checks (`NF-05`):** many pages and service functions still use base-role helpers instead of permission checks. Examples by code inspection:
  - Pages: `settings/locations`, `settings/bmv-locations`, `settings/tag-rules` and BMV template pages check `isAdminRole(user.role)`. Timesheet and weekly summary pages use `canSupervise(user.role)`. `timesheet/page.tsx` passes `canSupervise` by base role. Permanent-delete controls on detail pages use `isAdminRole`.
  - Services: `deleteExpense` requires `canSupervise(role)`; `reverseSubmissionEarnings` requires `isAdminRole(role)`; `setCompensationRate`/`correctCompensationRate` require `isAdminRole`; payment proof upload in `lib/attachments.ts` requires `canSupervise`; `canViewPayment` uses `canSupervise`. These can block a custom role that holds the matching permission, or grant UI to a role that lacks the permission (the API still checks).
  - `lib/locations.ts`, `lib/bmv-documents.ts`, `lib/bulk-action-types.ts`, `lib/security-policy.ts` still use role helpers.
- **Location scope gaps (`NF-06`, `AUD-006`):** attachments and bulk-action routes are not location-scoped; the `attachments.dealership_location_id` column is unused; the global location selector still lists all dealership locations; `dealers` is not in `record-scope`; `GET /api/title-deadlines/[id]` and `/api/transfers/[id]/payments` lack explicit record-scope checks; customer profile detail loads with `{ mode: "all" }` after the scope check.
- **Legacy `user` role key (`NF-06`):** migration `035` seeds a role row keyed `employee`, not `user`. Existing `users.role = 'user'` accounts have no matching `roles` row, so `users.role_key` stays NULL and only implicit self permissions apply (no `dashboard:view`). `createManagedUser` defaults to role `"user"` if input omits `role`, then rejects it ("Select a valid role") because no `roles` row exists. The UI offers `employee`. `lib/permissions.ts` `DEFAULT_ROLE_PERMISSIONS` is keyed `user`, not `employee`, and is not referenced by app code. `033`-era accounts with role `title_processor` or `sales_office` gain matching rows via `037`.
- **`employee_profiles` view:** created in `035` but unused by app code.
- **Break tracking UI:** `break_minutes` fields exist; dedicated UI flow not tested.
- **Expenses create/edit UI:** routes/pages exist; only seeded-data/bulk/filter paths were executed in the audit baseline.
- **Weekly Excel export:** implemented, not exercised in the audit baseline.
- **General responsive/browser UX:** HTML checks only; visual/mobile interaction review pending.

## 8. Known defects and findings

Full audit detail, reproduction and evidence are in `VIP_MOTORS_QA_SECURITY_AUDIT.md`.

### 2026-12-17 audit baseline findings

These statuses are the audit baseline at commit `d33dc60` + audit fixes `9f16d84`/`9390383` (migrations `001`–`033`). Do not treat them as re-verified after `034`–`037`.

| ID | Severity | Classification | Status (audit baseline) | Summary |
| --- | --- | --- | --- | --- |
| AUD-001 | CRITICAL | Security / Authorization | **FIXED & VERIFIED** | Admin could generate a password reset link for Master Admin/other admins (privilege escalation). Now gated by `canManageRole`; UI hides unmanageable action. |
| AUD-002 | HIGH | Security / Session | **FIXED & VERIFIED** | Password reset did not revoke existing sessions. `session_version` now increments on reset and is checked on every request. |
| AUD-003 | HIGH | Security / Session | **FIXED & VERIFIED** | Logout only cleared the cookie; copied JWT stayed valid until expiry. Logout now increments `session_version`. |
| AUD-004 | HIGH | Security / Access control | **OPEN AT BASELINE — BLOCKED / NEEDS DECISION** | Location filter is user-controlled view state, not per-user authorization; all signed-in users can view every dealership's records. **Post-baseline code (`035`/`036`) implements location scope; not yet verified by an executed test.** |
| AUD-005 | HIGH | Functional / User management | **OPEN AT BASELINE — PARTIALLY IMPLEMENTED** | No API/UI for user deactivation/reactivation, role change, user edit or self-service profile edit; only DB-level `is_active` works. **Post-baseline code (`035`/`037`) adds user lifecycle management; not yet verified by an executed test.** |
| AUD-006 | MEDIUM | Security / File authorization | **OPEN AT BASELINE** | Any authenticated user can download/delete non-payment/non-BMV attachments for any record/location; payment proofs are correctly restricted. **Post-baseline adds `documents:*` permissions and payment `view_all` gates; attachment location scope is still not enforced (`036` column unused). Not yet verified.** |
| AUD-007 | MEDIUM | Security / Rate limiting | **OPEN (no change found)** | Login/reset/VIN rate limiting is in-memory per instance; restarts reset it and serverless instances do not share it. MFA has DB-backed lockout. |
| AUD-008 | LOW | Security / Reset link | **OPEN (no change found)** | Reset-link origin trusts `x-forwarded-host`/`x-forwarded-proto`; configure a canonical app URL/allowlist. The same origin code is used by post-baseline invitation and recovery links. |
| AUD-009 | LOW | Security / Re-auth | **OPEN (no change found)** | Admin security re-authentication recovery-code compare uses plain string equality instead of timing-safe compare. |
| AUD-010 | LOW | Security / CSRF | **OPEN (no change found)** | State-changing routes rely on `SameSite=Lax` session cookie; no CSRF token/origin check (low residual risk). |
| AUD-011 | INFORMATIONAL | QA / Documentation | **FIXED / UPDATED** | QA suites had stale copy/clock-in expectations and undocumented fixture prerequisites; two suites updated, fixtures documented, docs refreshed. |

### Post-baseline findings from code inspection (not executed)

No executed test has been run on commits `9ebc605` or `b6484f9`. The items below are code-inspection findings only.

| ID | Severity | Area | Status | Summary |
| --- | --- | --- | --- | --- |
| NF-01 | HIGH | Functional / BMV submission UI | **OPEN — NOT EXECUTED** | `TitleActivityForm` posts `bmv_submission` to `/api/vehicles/[id]/transactions`, which now returns 400. No UI caller of `/api/vehicles/[id]/bmv-submission` was found. Per-title pay cannot be triggered from the vehicle page until the form is repointed. |
| NF-02 | MEDIUM | Functional / Earnings review UI | **OPEN — NOT EXECUTED** | No page/component found for listing submissions, reversing, reattributing or reconciling earnings; only `/api/earnings/submissions` exists. |
| NF-03 | MEDIUM | Access control / Users & Permissions | **OPEN — NEEDS DECISION** | Default Dealership Administrator lacks `users:manage`/`administration:manage`. `/settings/admin` redirects and `/api/admin/*` actions return 403, even though the `/settings/admin/users` page opens via `users:view`. BMV template/state/archive and tag-rule writes also fail `requireAdmin`. |
| NF-04 | MEDIUM | QA / Regression | **OPEN** | Baseline suite results are for `001`–`033`. At least `qa-earnings.mjs` (completed-title trigger, unapproved hours) is expected to fail against the new `034`/`036` behavior; the full suite has not been re-run. `qa-rbac-earnings.mjs` has 135 checks and has never been executed/recorded. |
| NF-05 | LOW | Permissions / Route consistency | **OPEN — NOT EXECUTED** | Many pages and services use base-role helpers (`isAdminRole`, `canSupervise`) or `requirePageAdmin` instead of permission checks; `/earnings/settings` and `/earnings/history` gate on admin permissions rather than `compensation:*`. Custom roles can be blocked or see mismatched UI. |
| NF-06 | LOW | Data model / Roles / Location | **OPEN — NOT EXECUTED** | Legacy `user` role key has no `roles` row (existing users get only implicit self permissions); `createManagedUser` default role `"user"` is invalid; `employee_profiles` view and `attachments.dealership_location_id` are unused; global location selector still lists all dealerships; `dealers` and some detail routes lack scope checks. |

## 9. Security findings

See Section 8 and the audit report.

**Audit baseline controls verified (2026-12-17, migrations `001`–`033`):** password hashing and generic login errors; auth required on protected APIs/pages; cookie flags; JWT expiry/version/tamper rejection; single-use reset tokens; session revocation; 2FA TOTP/recovery/replay/lockout code; RBAC on server routes for users, earnings/timesheets, deadlines, contacts, locations, tag rules, bulk actions, security console; audit append-only trigger; upload type rejection (HTML 400, allowed PDF 201); unauthenticated file 401; private/no-store file headers; security headers (CSP, frame, nosniff, referrer, HSTS, no X-Powered-By); SQL injection login probe; NHTSA VIN decode auth/validation. Payment proof access was owner/supervisor restricted in code.

**Post-baseline security controls (code inspection only — not yet verified by an executed test):** database-backed permission checks on operational APIs; location scope intersection and record-scope 404/403 responses; self-only earnings/payment/timesheet/weekly-summary defaults with explicit `view_all`/`manage` grants; payment proof restricted to owner or payment `view_all`/`manage`; invitation-only onboarding with hashed single-use tokens; role/deactivation session revocation; Master Admin account and role protection; append-only `user_activity_log` and `title_earnings_audits`; permanent delete triggers on submission/earnings rows; reconciliation dry-run default and reason requirement.

**Open issues:** Section 8 baseline items `AUD-004`–`AUD-010` (with post-baseline code noted as unverified for `004`–`006`) and post-baseline findings `NF-01`–`NF-06`. Unverified external areas are in Section 10.

## 10. Test results

### 2026-12-17 audit baseline (migrations `001`–`033`)

**Executed 2026-12-17 against the production build on `http://127.0.0.1:3001`, QA PostgreSQL `vip_test_fresh` (all 33 migrations applied), and local private file storage.** These results are the audit baseline. They were not run against migrations `034`–`037` or commits `9ebc605`/`b6484f9`.

| Suite | Result | What it covered |
| --- | --- | --- |
| `npx tsc --noEmit` | Pass | TypeScript compile |
| `npm run build` | Pass | Production Next.js build |
| `scripts/test-file-headers.mjs` | 4/4 | Shared file headers, PDF CSP behavior, global framing CSP |
| `scripts/qa-date-audit.mjs` | 20/20 | Timestamps, transfer/workflow milestones, corrections, triggers |
| `scripts/qa-title-deadlines.mjs` | 80/80 | State tag rules, deadlines, priority, payments, overrides, history |
| `scripts/qa-bmv-location-directory.mjs` | 74/74 | BMV directory, permissions, BMV office snapshots on records |
| `scripts/qa-contacts-timeclock.mjs` | 50/50 | Contacts/dealers/roles/duplicates/merge; clocking with locations |
| `scripts/qa-earnings.mjs` | 135/135 | Rates, historical earnings, title completions, payments, corrections, snapshots |
| `scripts/qa-bmv-documents.mjs` | 114/114 | Templates, workflows, requirements, files, library, tracking, mobile HTML |
| `scripts/qa-location-filter.mjs` | 85/85 | Global/page location filtering, dashboard/API/page consistency, PDF export |
| `scripts/qa-bulk-actions.mjs` | 114/114 | Preview, archive/restore/purge, linked records, report locks, audit |
| `scripts/qa-security-audit.mjs` | 90/90 | Auth, sessions, JWT, reset, 2FA, RBAC, files, headers, audit trigger |

**Audit baseline total: 762 QA checks passed, 0 failed; plus 4 file-header checks and a passing typecheck/build.** A live VIN decode request returned 200 for a valid 17-character VIN (`1HGCM82633A004352`, decoded 2003 Honda Accord).

### After the audit baseline — not executed/recorded

- Commits `9ebc605` and `b6484f9` (migrations `034`–`037`) have **no executed test results recorded in this guide**.
- `scripts/qa-rbac-earnings.mjs` (548 lines, 135 checks) was added with checks for the BMV-submission trigger, earnings edits/reversal/reattribution/reconciliation, invitation flow, RBAC, employee privacy, timesheet approval, location isolation, user lifecycle, custom roles, activity log and page guards. It has **not been executed/recorded** here, and its fixtures (dealership locations IN/OH, migrated DB, running app) must be set up before running. It defaults the bootstrap admin to `qa@vipmotors.test` (`INITIAL_ADMIN_EMAIL`) and builds employee emails from `QA_EMAIL_BASE` (default `qa`).
- Baseline QA suites were written for the old Completed-title trigger, unapproved hours counting toward pay, and role-based access. They should be re-run and split after fixing expected-behavior changes.

**Not tested / unverified in the audit baseline:** production Vercel Blob storage (upload/download exercised through local private file storage, not the Blob service); real production Neon data/migrations; browser visual responsiveness/device screenshots (only HTML/viewport checks); full Expenses create/edit UI; weekly Excel export; break tracking UI; backup/restore execution; real email/SMS (none exist); 2FA UI screens (API flow verified); rate-limit behavior under distributed/concurrent load; dependency vulnerability scan; production deployment and secret configuration. Post-baseline: all user management, RBAC, location scope, employee privacy, timesheet approval, BMV-submission earnings, Users & Permissions console, dropdown/mobile layout changes and related pages.

**QA fixtures:** `qa-bmv-documents` needs active BMV offices for IN and OH; `qa-location-filter` needs a `staff2@vipmotors.test` QA user; `qa-bulk-actions` needs submitted weekly-report revisions covering the seeded dates (admin/staff); `qa-rbac-earnings` needs at least two dealership locations (creates `QA IN Office` / `QA OH Office` when missing). Temporary QA fixtures were created for the audit and removed afterwards. `scripts/qa-bulk-actions.mjs` was updated to send a `location_id` on clock-in and `scripts/qa-location-filter.mjs` was updated for current page copy. Required QA env: `DATABASE_URL`, `BASE_URL`, `QA_ADMIN_EMAIL/PASSWORD`, `QA_STAFF_EMAIL/PASSWORD`, optional `QA_MANAGER_*`, `AUTH_SECRET`, `LOCAL_FILE_STORAGE_DIR` (plus `INITIAL_ADMIN_EMAIL` and optional `QA_EMAIL_BASE` for `qa-rbac-earnings.mjs`).

## 11. Completed fixes

**Audit baseline fixes (2026-12-17, verified at baseline):**

- `db/migrations/033_session_version.sql`, `lib/auth.ts`: add/check `users.session_version` in session JWT; reject stale/missing version.
- `app/api/auth/reset-password/route.ts`: increment session version on reset; write `auth.password_reset` audit event.
- `app/api/auth/logout/route.ts`: increment session version so copied cookies stop working.
- `app/api/admin/security/users/[id]/reset/route.ts`: increment session version on admin 2FA reset.
- `app/api/users/[id]/reset-link/route.ts`: require `canManageRole` for other accounts (403 for admins targeting admins/Master Admins); reject inactive target; write `user.password_reset_link_created` audit event.
- `components/UsersManager.tsx`: hide reset-password action for accounts the actor cannot manage; show "Master Admin only"/"Managed by a Master Admin".
- `scripts/qa-security-audit.mjs`: new security/authorization/file/headers/audit regression suite (90 checks).
- `scripts/qa-bulk-actions.mjs`, `scripts/qa-location-filter.mjs`: stale QA expectations corrected (clock-in location, current weekly copy).

**Post-baseline changes (commits `9ebc605` and `b6484f9`, migrations `034`–`037`) — implemented, not yet verified by an executed test:**

- Migrations `034_bmv_submission_earnings.sql`, `035_rbac_users_permissions.sql`, `036_timesheet_approvals.sql`, `037_user_role_key.sql`.
- `lib/access.ts`, `lib/permissions.ts`, `lib/record-scope.ts`, `lib/user-management.ts`, `lib/user-activity.ts`, `lib/auth.ts` (`roleKey`, permission helpers, `requireAdmin` permission check), `lib/location-filter.ts` (scope intersection), `lib/roles.ts` (new role values), `lib/timesheet.ts` (approval, location checks), `lib/titles.ts` (BMV submission creation/earnings hook, edit handling, completed-title trigger removal), `lib/earnings.ts` (submission earnings lifecycle, reconciliation, privacy scope, approved-hours-only), `lib/weekly-summary.ts` (BMV submission counts, permissions).
- API routes: `app/api/admin/users/*`, `app/api/admin/roles/*`, `app/api/admin/activity`, `app/api/vehicles/[id]/bmv-submission`, `app/api/earnings/submissions`, plus permission/location changes across existing routes and `app/api/attachments/*` and `app/api/timesheet/*`. `/api/users` POST now uses invitation-only account creation; `/api/vehicles/[id]/transactions` rejects `bmv_submission`; `/api/earnings/title-completions/[id]` rejects changes.
- UI: `app/(app)/settings/admin/users/page.tsx`, `components/admin/users/UsersPermissionsConsole.tsx`, `components/AppShell.tsx` (permission-filtered nav), `components/TimesheetClient.tsx` (approval toggle), dashboard personal section, `app/(app)/layout.tsx` (passes permissions to the shell), shared dropdown primitives and mobile layout changes (`9ebc605`).
- `scripts/qa-rbac-earnings.mjs`: new QA suite, not yet executed/recorded.

## 12. Outstanding bugs and incomplete features

- All post-baseline items in `034`–`037` await an executed test, starting with `scripts/qa-rbac-earnings.mjs` and a re-run of the audit baseline suites (some baseline expectations are stale).
- `NF-01`: vehicle UI (`TitleActivityForm`) still posts BMV submissions to the transactions route that rejects them; no UI caller for `/api/vehicles/[id]/bmv-submission`.
- `NF-02`: no UI for earnings review, reversal, reattribution or reconciliation.
- `NF-03`: default Dealership Administrator blocked by `requireAdmin`/`requirePageAdmin` gates and double-gated BMV/tag-rule writes; needs decision/fix.
- `NF-05`/`NF-06`: mixed role vs permission checks across pages/services; compensation pages use admin guard; legacy `user` role row missing and default `role="user"` invalid in `createManagedUser`; `employee_profiles` view and `attachments.dealership_location_id` unused; global location selector lists all dealerships; some detail routes lack scope checks.
- Baseline items still open: `AUD-006` attachment authorization/location scope; `AUD-007`–`AUD-010` security hardening. `AUD-004` and `AUD-005` are addressed in post-baseline code pending verification.
- Expense create/edit end-to-end UI, weekly Excel export, break tracking UI, and browser/mobile visual review (including `9ebc605` dropdown/mobile changes) remain to be verified in the next QA pass.

## 13. Known integrations and configuration requirements

- **NHTSA vPIC VIN decode** — outbound HTTPS required; no API key; live decode succeeded during audit.
- **Vercel Blob private storage** — requires `BLOB_READ_WRITE_TOKEN`; local/QA fallback uses `LOCAL_FILE_STORAGE_DIR`. Files are never served from public Blob URLs.
- **PostgreSQL/Neon** — `DATABASE_URL` runtime; `DATABASE_URL_UNPOOLED` for migrations and `scripts/backup.mjs` (`pg_dump` required).
- **Vercel** — build runs `node scripts/migrate.mjs && next build`; migrations apply automatically. Back up before deploying migrations.
- No email/SMS/third-party auth provider is integrated. Password reset, invitation and recovery links are generated by admins and returned to be shared manually.

## 14. Deployment and environment requirements

- Vercel production branch `main`; do not deploy unverified changes or without explicit authorization.
- Required production env: `DATABASE_URL`, `AUTH_SECRET` (32+ chars), `INITIAL_ADMIN_EMAIL`; `BLOB_READ_WRITE_TOKEN` for uploads. `DATABASE_URL_UNPOOLED` is recommended for migrations and backups.
- Run `npm run db:backup` before schema changes. Never edit applied migrations; add the next numbered file.
- `034`–`037` add tables/columns and backfill data: historical BMV submissions become `reconciled` submissions without earnings; existing non-master users get `user_locations` from time entries/default location; Master Admins get `all_locations = true`; `users.role_key` is set where a matching `roles` row exists; dealership locations named VIP Motors IN / VIP Motors OH / VIP Cincy are marked `is_dealership = true` when present. Review migration `035` before deploying against production data.
- After deploy verify: `/login`, admin setup/sign-in, one real Blob upload/preview/download, VIN decode external call, migration status, and the post-baseline user/roles/location/BMV-pay flows.
- Do not reset production data or delete user accounts or the legacy schema without explicit owner approval.

## 15. Data integrity and backup considerations

- `audit_log` is append-only by DB trigger; audit actor/target FKs use `ON DELETE SET NULL`. Permanent user deletion is not exposed by the app; deactivation is used instead.
- Post-baseline: `user_activity_log` and `title_earnings_audits` block updates/deletes; `title_bmv_submissions` and `employee_title_earnings` block deletes; `employee_title_earnings` and `title_bmv_submissions` are unique per submission/transaction so one submission pays at most once. `users.role_key` references `roles(key)` with `ON UPDATE CASCADE` / `ON DELETE RESTRICT`; `user_locations` cascades on user/location delete. None of this has been verified by an executed test.
- Submitted weekly report revisions store immutable snapshots; backdated rate/payment/expense/title changes must not silently rewrite them (verified by audit baseline earnings/bulk/location tests). Post-baseline reversal, submission-date edits, reattribution and reconciliation flag submitted weeks instead of editing snapshots (code inspection only).
- Title transactions, time entry audits, payment audits and deadline overrides preserve history; corrections require reasons. Archive is recoverable; permanent purges are admin-only with dependency and submitted-report locks.
- Location snapshots preserve historical dealership/title/time/BMV context when directories change (verified by location tests and migrations `023`/`031`). User location assignments are current access state, not historical ownership.
- Backups: `npm run db:backup` produces custom-format `pg_dump` output under `backups/`; Blob files are stored separately and must be backed up/retained according to Vercel Blob retention. Backup/restore was not exercised in the audit.
- `users.email` has a unique lower(email) index; the app checks duplicates and returns 409.

## 16. Remaining launch blockers

Audit baseline release decision: **CONDITIONAL GO** (see audit report) at commit `d33dc60` + fixes, on migrations `001`–`033`. Do not issue GO until the P0 decisions/implementations and production verification are complete.

1. **Verify post-baseline code:** run `scripts/qa-rbac-earnings.mjs` with fixtures, re-run/update the audit baseline suites, and run `tsc --noEmit` + production build. Until then the `034`–`037` and `9ebc605` work is unverified.
2. **Fix or repoint the BMV submission UI (`NF-01`):** the vehicle activity form cannot record a BMV submission because its route rejects the action. Add a UI for the dedicated BMV Submission action and for earnings review/reversal/reconciliation (`NF-02`), or confirm API-only operation.
3. **Decide the Dealership Administrator gate (`NF-03`):** grant `users:manage`/`administration:manage` intentionally or switch admin guards to `users:*`/`administration:*` permission checks; confirm compensation page guards and the double-gated BMV/tag-rule routes.
4. **`AUD-006` (P0/P1):** define and enforce attachment ownership/location rules (especially download/delete across locations); post-baseline permission gates are not verified and attachment location scope is not implemented (`attachments.dealership_location_id` is unused).
5. **`AUD-004`/`AUD-005`:** location scope and user lifecycle now exist in code; verify them against the audit findings, including location scope for attachments, bulk actions and older admin routes.
6. Verify production Blob uploads/previews/downloads, production migrations (`034`–`037`), backups/restore, and a real mobile/browser pass (including dropdown/mobile changes).
7. Complete verification of Expenses create/edit UI, weekly Excel export, and break tracking UI.

No known CRITICAL baseline defect remains after the fixes above. Post-baseline defects have not been executed; `NF-01` is the most likely functional regression.

## 17. Next implementation priorities

See `VIP_MOTORS_COMPLETION_ROADMAP.md` for task IDs, dependencies, acceptance criteria and status (roadmap content reflects the 2026-12-17 audit baseline; post-baseline work in Section 6 is not yet reflected there).

Order now:

1. Run/repair `qa-rbac-earnings.mjs` and update baseline QA suites for approved-hours-only pay and BMV-submission-triggered per-title pay; verify migrations `034`–`037` on a fresh database.
2. Fix `NF-01`/`NF-02` UI gaps (BMV Submission action form, earnings review/reconciliation console) and decide `NF-03` admin permission gate.
3. Finish `AUD-006` attachment authorization/location scope and audit remaining `record-scope`/permission gaps (`NF-05`, `NF-06`), including `GET /api/title-deadlines/[id]` and `/api/transfers/[id]/payments`.
4. P1: expenses UI verification, Excel export/break testing, shared/DB rate limiting, canonical app URL for reset/invitation links.
5. P2: CSRF/origin hardening, timing-safe reauth compare, browser/mobile QA of Users & Permissions console, permission-filtered navigation and dropdown changes.
6. P3: polish and documentation/test fixtures.

## 18. Verification checklist and conventions

- Permissions: server-side checks are required (`requireUser`/`requireAdmin`/`requireMasterAdmin` at baseline; use `requireAccess`/`requireAccessAny` and `requirePagePermission` for new work), plus location scope via `assertRecordLocation`/`assertLocationAllowed`/`requireVehicleInScope` and `resolveLocationFilter`. UI hiding is supplementary. Always test direct API requests as employee/title_processor/sales_office/manager/admin/master and across locations.
- Employee privacy: default to the session user's own id. Only open other employees' earnings/payments/timesheets/weekly summaries with explicit `view_all`/`manage`/`approve` permissions. Never trust a browser-supplied `userId`.
- Per-title earnings: only a saved BMV submission through the dedicated path creates pay. Never add another earnings trigger (for example, Completed title status or the generic transactions route). Earnings rows and audits are permanent; correct with reverse/reattribute/reconcile plus a reason, and let submitted weeks be flagged rather than rewritten.
- Invitations and recovery: administrators must never set or see a password. Use the hashed single-use token flow (72h invitation, 60m recovery/reset).
- All dynamic IDs validated with `isUuid()`; parameterized SQL only; whitelist dynamic table/column fragments.
- Dates sent to `<input type="date">` are `YYYY-MM-DD`; timestamps are ISO; business timezone is `America/New_York` unless overridden.
- Title history is append-only: insert a new transaction rather than editing history; completing a transfer is idempotent. Editing a BMV submission updates the same submission/earnings record and excludes the replaced transaction.
- Never expose private Blob paths or secrets; upload via authenticated routes only; use `fileRouteHeaders()`.
- Use existing UI components and plain Tailwind style; no new UI library or heavy animation.
- Dropdowns use the shared tokens/classes in `app/globals.css` (`--dropdown-*`) and the primitives in `components/Dropdown.tsx` (`DropdownTrigger`, `DropdownMenu`, `useDropdownKeyboard`). Native selects get the same 44px height, arrow, focus, error and disabled rules globally. Floating menus stay inside the viewport; multi-select form filters keep selection in component state with hidden inputs so closing the menu does not drop values. Use `.label` (8px bottom margin) and `gap-4` field grids.
- Migration numbers are sequential. Never edit an applied migration. Keep new migrations additive and transactional.
- Before finishing a change: run `npm run typecheck`, the relevant QA suite(s), and `npm run build` for route/schema/UI changes. Do not claim work is verified without executing it.
- Legacy `legacy` schema must not be dropped without owner approval.
