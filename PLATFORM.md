# VIP Motors Platform Guide

Canonical reference for agents and developers. Read this before changing the app.
For the release-readiness audit evidence and findings, see
`VIP_MOTORS_QA_SECURITY_AUDIT.md`. For the prioritized work queue, see
`VIP_MOTORS_COMPLETION_ROADMAP.md`.

**Audit date:** 2026-12-17
**Audited baseline commit:** `d33dc60` (branch `freebuff/669dab805a795b428fc803f4`)
**Audit branch:** `audit/release-readiness`
**Audit fixes:** `9f16d84` (security fixes + QA), `9390383` (2FA security tests); documentation is in the final branch commit.
**Last verified automated results:** 762 QA checks passed, 0 failed across 9 API/DB/page suites, plus 4 file-header checks and a passing `tsc --noEmit` and production `next build` (see Test Results).

## Status labels

| Label | Meaning |
| --- | --- |
| **VERIFIED WORKING** | Executed against the application and database in this audit, with passing checks. |
| **IMPLEMENTED BUT NOT FULLY VERIFIED** | Code exists and was inspected, but no complete executed test covered it in this audit. |
| **PARTIALLY IMPLEMENTED** | Some of the workflow exists; required parts are missing or incomplete. |
| **BROKEN** | Executed and failed with no fix applied. |
| **NOT IMPLEMENTED** | No implementation exists. |
| **BLOCKED / NEEDS DECISION** | Cannot be finalized without an owner decision on business rules or permissions. |

## 1. Project overview

VIP Motors Title Tracker is a private internal web app for VIP Motors dealerships
(IN, OH, and Cincinnati). It tracks vehicles and titles, title history, dealers,
customers, customer title transfers and temporary-tag deadlines, BMV document
workflows, timesheets, earnings/pay, expenses, weekly reports, bulk archive and
recovery, locations, and platform security.

Keep the existing architecture, branding, authentication, VIN decoder and
database relationships. Do not add modules without a request.

## 2. Current architecture and technology stack

- **Framework:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS
- **Database:** PostgreSQL via `pg` (pooled `DATABASE_URL` at runtime; `DATABASE_URL_UNPOOLED` for migrations/backups). Neon in production.
- **Storage:** Vercel Blob private store through server routes only (`BLOB_READ_WRITE_TOKEN`). Local development/QA uses `LOCAL_FILE_STORAGE_DIR` when configured; production requires Blob.
- **Auth:** email + password (`bcryptjs` cost 12), signed HTTP-only cookie (`jose`, HS256), optional TOTP 2FA with encrypted secret and recovery codes, database-backed login attempts and MFA lockout.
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

- `app/(app)/` — signed-in pages: `dashboard`, `vehicles`, `title-records`, `transfers`, `title-deadlines`, `customers`, `contacts`, `dealers`, `bmv-documents/*`, `timesheet`, `earnings/*`, `expenses`, `weekly-summary/*`, `settings/account`, `settings/admin`, `account/security`, `admin/security`, `settings/locations`, `settings/bmv-locations`, `settings/tag-rules`, `settings/recently-deleted`.
- `app/api/` — route handlers for auth, users, account 2FA, admin security, vehicles/title, customers/contacts/dealers, transfers, deadlines/payments, BMV documents/templates/library/locations, locations/location-filter, timesheet/clock/entries, earnings/rates/payments, expenses, weekly-summary/submit/export/receipts, bulk actions, attachments, exports, VIN decode, setup.
- `app/login`, `app/setup`, `app/forgot-password`, `app/reset-password` — public auth pages.
- `components/` — client UI (shell/navigation, forms, pickers, managers, badges, attachment manager, BMV library/workflow detail, earnings panel, weekly report view, clock widgets).
- `lib/` — domain logic: `auth`, `roles`, `api`, `db`, `audit`, `password`, `two-factor`, `security-policy`, `security-reauth`; `vehicles`, `titles`, `title-deadlines`, `transfers`, `customers`, `dealers`, `deals`, `contacts`, `locations`, `location-filter`; `bmv-documents`, `bmv-locations`, `bmv-upload`; `timesheet`, `earnings`, `weekly-summary`, `weekly-export*`, `weeks`, `timezone`; `expenses`, `attachments`, `blob`, `document-paths`, `file-response`; `bulk-actions`, `bulk-action-types`; `dashboard`, `format`, `validation`, `constants`, `pdf`, `users`.
- `db/migrations/` — ordered SQL migrations `001`–`033` (applied in filename order, each in a transaction).
- `scripts/` — `migrate.mjs`, `backup.mjs`, `test-file-headers.mjs`, and QA suites `qa-*.mjs`.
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

All tables are in `public` unless noted. Migrations `001`–`033` are applied on deploy; never edit an applied migration.

**Auth, security, audit**
- `users` — name, unique case-insensitive email, bcrypt `password_hash`, role (`master_admin|admin|manager|user`), `is_active`, `default_location_id`, 2FA columns, `session_version` (added in `033`).
- `password_reset_tokens` — hashed single-use tokens with expiry, creator and `used_at`.
- `user_recovery_codes`, `auth_challenges`, `auth_attempts` — recovery code hashes, single-use MFA challenges, password/MFA attempt log.
- `security_settings` — 2FA enforcement policy by role and grace/enforcement windows.
- `audit_log` — append-only security/administrative history. Database trigger `audit_log_append_only` blocks updates/deletes. Audit IDs for actor/target use `ON DELETE SET NULL`.

**Contacts, customers, dealers, deals**
- `contacts` — unified person/business record (name, business name, phone, email, address, notes, source/customer/dealer links). `contact_roles` links a contact to customer and/or dealer roles (migration `030`).
- `contact_activities`, `customer_activities` — activity/audit history for contacts and customer profiles.
- `customers` — customer number `CUS-######`, contact link, name/contact/address/location fields, archive fields (`archived_at`, `archived_by`).
- `dealers` — dealer record, unique case-insensitive name, contact link, contact/address/location fields, archive fields.
- `deals`, `customer_vehicles` — deal records and customer–vehicle relationship history (`is_current`, start/end dates, relationship/notes).

**Vehicles and titles**
- `vehicles` — unique VIN, year/make/model/trim/body/color, customer/deal links, `dealership_location_id`/`dealership_location`, separate `vehicle_location_id`/`vehicle_location`, status/sale status, notes, archive fields.
- `title_records` — one per vehicle, title status/holder/location, state/number, dates, tracking, notes.
- `title_transactions` — append-only title history: transaction type/date, previous/new holder/location, party/dealer/customer/transfer link, BMV office link/snapshot, notes, audit fields.
- `title_deadline_*` tables (`title_deadline_settings`, `temp_tag_rules`, `temp_tag_rule_versions`, `temporary_tag_records`, `title_deadline_calculations`, `title_deadline_overrides`, `title_deadline_payment_records`, `title_completion_records`, `title_deadline_activity_history`) — state temporary-tag rule versions, calculated targets, verified expirations, payment updates, completion records, overrides and history (migration `029`).
- `customer_transfers` — customer/vehicle/deal link, destination state, status, `date_requested`/`date_submitted`/`date_completed`, BMV office/receipt/notes, payment/deadline fields (extended by `029`), archive fields.

**BMV Document Center**
- `bmv_states` — active US state codes.
- `bmv_workflow_templates`, `bmv_template_requirements` — state/transaction workflow definitions and ordered document requirements.
- `bmv_workflows`, `bmv_workflow_requirements`, `bmv_requirement_notes`, `bmv_workflow_notes`, `bmv_workflow_activities` — active workflow instances with requirement snapshots, progress, notes, status history; templates can change without altering existing snapshots.
- `bmv_library_forms`, `bmv_library_form_templates` — shared blank-form document library with template links and archive support.
- `bmv_locations` — shared BMV office directory (name, state, address, notes, active flag); referenced by `title_transactions`/transfers with historical snapshots.

**Locations**
- `locations` — shared directory with `is_dealership` flag; dealership locations are selectable in the global location filter, time tracking, vehicle/location fields and reports. Non-dealership aliases (BMV, Customer, dealers, Other) are preserved for historical references. `022`–`024` added filtering/history snapshots/dealership flag.

**Time clock**
- `time_entries` — one shift per row; `clock_in`, optional `clock_out`, breaks, hours, notes, `original_clock_in`/`original_clock_out`, `location_id` and `location_name_snapshot` (`031`), archive fields. Partial unique index allows one open shift per user.
- `time_entry_audits` — creation/correction/deletion snapshots with reason, actor and timestamp.

**Earnings/pay**
- `employee_compensation_rates` — effective-dated hourly wage and per-title pay history.
- `title_completions`, `title_completion_records`, `title_completion_corrections` — completed-title qualification, links to title transactions/workflows/transfers and correction history.
- `employee_payments`, `payment_allocations`, `payment_audits` — payments received, partial/allocated payments, corrections/voids with audit history.
- `weekly_earnings_snapshots`, `weekly_report_review_flags` — weekly compensation snapshots and flags when backdated rate changes affect a submitted week.

**Weekly reports and expenses**
- `expenses` — date, description, category, amount/payment method, vehicle/dealer/customer/title-transaction links, location fields, archive fields.
- `weekly_reports`, `weekly_report_revisions` — Monday–Sunday report state and immutable submitted revisions with JSON `snapshot`, version, submitter, timestamps and correction reason; `017`–`018`, `023` added report/location snapshot support.
- `platform_state`, `platform_refreshes` — internal sync/location metadata.

**Files, bulk actions**
- `attachments` — polymorphic `entity_type`/`entity_id` for vehicles, title records/transactions, transfers, customers, dealers, expenses, payment records, BMV requirements/library forms. Bytes stay in private storage; `deleted_at`/`deleted_by` support recoverable archive.
- Bulk actions are service-level over the same tables (archive/restore/permanent delete with dependency and submitted-report checks) and write `audit_log` events (`bulk.archive`, `bulk.restore`, `bulk.purge`).

**Inventory of tables (public):** `attachments`, `audit_log`, `auth_attempts`, `auth_challenges`, `bmv_*` (11 tables), `contact_activities`, `contact_roles`, `contacts`, `customer_activities`, `customer_transfers`, `customer_vehicles`, `customers`, `dealers`, `deals`, `employee_compensation_rates`, `employee_payments`, `expenses`, `locations`, `password_reset_tokens`, `payment_allocations`, `payment_audits`, `platform_refreshes`, `platform_state`, `schema_migrations`, `security_settings`, `temp_tag_rule_versions`, `temp_tag_rules`, `temporary_tag_records`, `time_entries`, `time_entry_audits`, `title_completion_corrections`, `title_completion_records`, `title_completions`, `title_deadline_*` (9 tables), `title_records`, `title_transactions`, `user_recovery_codes`, `users`, `vehicles`, `weekly_earnings_snapshots`, `weekly_report_review_flags`, `weekly_report_revisions`, `weekly_reports`.

## 4. Authentication and authorization model

**Authentication**
- Login is email + password. Unknown accounts and wrong passwords return the same generic 401; a bcrypt comparison always runs. Password policy: at least 10 characters with a letter and a number.
- Sessions are signed JWTs in the `vip_session` cookie: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour lifetime (`Max-Age=28800`). The payload contains `sub` (user id) and `ver` (`users.session_version`).
- `getCurrentUser()` re-reads the user on each request and rejects inactive users or tokens whose `ver` does not match `users.session_version`.
- `session_version` increments on password reset, admin 2FA reset and logout, which revokes older cookies immediately. (Added in audit fix `9f16d84`.)
- First-run `/setup` is gated by `INITIAL_ADMIN_EMAIL` and creates the first Master Admin only when no users exist.
- Password reset links are generated by an admin (`POST /api/users/:id/reset-link`), are single-use, expire in 60 minutes, and are stored hashed. An admin may generate links for their own account and for roles they manage (`canManageRole`); they cannot generate links for other admins or Master Admins. Events are written to `audit_log`.
- 2FA: TOTP (RFC 6238, one-step drift, no replay), encrypted secret at rest, 10 single-use recovery codes, single-use 10-minute login challenge, 8 failures lock MFA for 15 minutes, policy enforcement via `security_settings` and `security-policy.ts`. Master Admin security console allows resetting another user's 2FA with re-authentication and a reason; that reset also increments `session_version`.
- Sensitive re-authentication (`security-reauth.ts`) checks the actor's password plus a 2FA/recovery code where required.

**Authorization roles**

| Role | Access |
| --- | --- |
| `user` (Staff) | Main modules; own timesheet/earnings; add/edit expenses; view shared contacts/BMV library; create/manage assigned work. |
| `manager` | Staff plus view/correct/delete any timesheet, delete expenses, duplicate-VIN override, deadline override, view team earnings/payment history, record/correct payments. |
| `admin` | Manager plus user creation/reset links for manager/staff, dealership/location/tag-rule settings, BMV templates/states/directory, compensation rate settings, title completion corrections, contact merges, permanent bulk delete/recently-deleted recovery. |
| `master_admin` | Admin plus security policy/console/audit, creating/promoting Master Admins, resetting other users' 2FA, all-role management. |

Helpers in `lib/roles.ts`: `isAdminRole`, `isMasterAdminRole`, `canSupervise` (manager+), `canOverrideDuplicate` (manager+), `canManageRole` (master can manage all; admin can manage non-admin/non-master; manager/staff none). API routes use `requireUser` / `requireAdmin` / `requireMasterAdmin` inside `apiHandler`; pages use `requirePageUser` / `requirePageAdmin` / `requirePageMasterAdmin`. Server-side enforcement is required; UI hiding is not a control.

**Location access — important limitation**
- The global location selector (`vip_location_filter` cookie, `/api/location-filter`) and page-level `locations` tokens are **view filters**, not per-user permissions. Any signed-in user can select All Locations, any dealership, or Unassigned and read records across those scopes. There is no user-to-location assignment/permission table.
- Per-location authorization is **BLOCKED / NEEDS DECISION** (`AUD-004`). Do not treat the existing filter as a security boundary until an owner defines permitted locations by role/user and the schema/API/pages enforce it.

**Attachment access**
- Files are stored privately and served only through `GET /api/attachments/:id/file` after authentication. Responses use `fileRouteHeaders()` (safe content types, `nosniff`, private no-store, PDF preview CSP behavior).
- Payment proof files are restricted to the owning employee and supervisor/admin roles. BMV files are managed through BMV routes; BMV requirement/library downloads use the authenticated attachment route.
- Vehicle/customer/title/expense attachment download and delete are currently allowed to any authenticated user (non-payment, non-BMV delete; report-locked expense receipts and submitted-report records are protected). This is documented as `AUD-006`; ownership/location restrictions need a business decision.

## 5. Application modules and verified status

| Module | Status | Notes / evidence |
| --- | --- | --- |
| Authentication, sessions, password reset, 2FA, role enforcement | **VERIFIED WORKING** | `qa-security-audit.mjs` 90/90: cookie flags, 8h expiry, tamper/expired/legacy/stale JWT rejection, generic login errors, reset-link role limits, single-use reset, session revocation on reset/logout, inactive-user rejection, full TOTP enrol/login/recovery/replay, RBAC 403s, audit logging. |
| User management (create, reset link) | **VERIFIED WORKING** | User create API + admin reset link; `UsersManager` hides reset action for unmanageable accounts. |
| User lifecycle (edit name/email, role change, deactivate/reactivate) | **PARTIALLY IMPLEMENTED** | `users.is_active` is enforced by auth, but no API/UI exists to deactivate/reactivate, change roles, or edit users; profile page is read-only. `AUD-005`, High, P0/P1. |
| Dashboard | **VERIFIED WORKING** | Location-filter QA checks dashboard totals against DB for each location and All Locations, selector/options, links and filtered lists; deadline summary cards/priority board verified in title-deadline QA. |
| Vehicles & titles | **VERIFIED WORKING** (core), **IMPLEMENTED BUT NOT FULLY VERIFIED** (some UI flows) | Vehicle/title filtering, physical vehicle vs title vs dealership location, title transactions/deadlines, archive/restore, duplicate VIN handling in code; live NHTSA decode of `1HGCM82633A004352` returned 200 (2003 Honda Accord); malformed VIN rejected 400. Full Add/Edit Vehicle UI flow and duplicate-VIN creation dialog were not browser-tested in this audit. |
| Customers, dealers, shared contacts | **VERIFIED WORKING** | `qa-contacts-timeclock.mjs` 50/50: create customer/dealer, shared contact roles, promotion customer↔dealer, duplicate search/block, use existing contact, contact search/profile, merge preserving history, non-admin merge blocked, dealer handoffs, customer transfer links. |
| Customer title transfers & deadlines | **VERIFIED WORKING** | `qa-title-deadlines.mjs` 80/80 and `qa-date-audit.mjs` 20/20: state tag rules IN/OH/KY, permits, verified expiration vs estimate, target/safety buffer, priority colors, payment updates/partial/paid, override authorization and history, automatic requested/submitted/completed dates, backward status preserves history, corrections require reason; `qa-bmv-location-directory` verifies BMV office requirement/snapshots. |
| BMV Document Center | **VERIFIED WORKING** | `qa-bmv-documents.mjs` 114/114 and `qa-bmv-location-directory.mjs` 74/74: state workflows, admin templates/states, template duplicate/deactivate, workflow snapshots, requirement uploads/multiple files/replace/remove/NA/reopen/notes, progress gating, submit/complete tracking, library CRUD/filter/file versions, BMV directory CRUD/search/permissions, ticket/transfer BMV office fields. Staff can manage BMV library forms by current tested design (`qa-bmv-documents` uses staff for library create/replace/edit/archive); confirm if admin-only is desired. |
| Time clock & timesheets | **VERIFIED WORKING** (location shifts), **IMPLEMENTED BUT NOT FULLY VERIFIED** (break UI) | `qa-contacts-timeclock` 50/50 verifies location required, dealership-only enforcement, clock in/out persistence, duplicate shift block, multiple location shifts, manual entry reason/location, correction audit, location breakdown, historical location preservation, dashboard/mobile clock widgets; `qa-bulk-actions` 114/114 verifies time entry archive/restore/purge and open-shift clock-in. Break entry fields exist in schema/API; no dedicated UI break test in this audit. |
| Earnings & compensation | **VERIFIED WORKING** | `qa-earnings.mjs` 135/135: hourly and per-title rates, effective-dated history, backdated rate behavior, historical week rate application, completed-title qualification/corrections, partial payments/allocations/reconciliation, payment corrections/voids, submitted-week snapshot preservation, review flags, audit protection. |
| Expenses | **PARTIALLY VERIFIED** (IMPORTANT: create/edit UI flow not re-executed) | Filtering, totals, historical location snapshots, bulk archive/restore/delete, report locks and audit behavior verified in location-filter/bulk/security suites; expense create/edit route code inspected. Run a full UI create/edit/receipt test before treating the form as fully verified. |
| Weekly summary & reports | **VERIFIED WORKING** (PDF/API/snapshots); Excel export not exercised | `qa-location-filter` 85/85: Monday–Sunday weeks, live vs stored snapshot behavior, location breakdown, API/page filtering, submit panel visibility, filtered PDF export 200, historical snapshots; `qa-earnings` verifies submission/corrections/snapshots; `qa-bulk-actions` verifies submitted snapshots unchanged. Excel export code exists but was not tested in this audit. |
| Location management | **VERIFIED WORKING** as global/section filtering; **BLOCKED / NEEDS DECISION** as access control | `qa-location-filter` 85/85 and `qa-bmv-location-directory` 74/74: All Locations/individual/Unassigned, multi-location filters, dealership vs BMV vs vehicle/title physical locations, historical preservation, API/page consistency, non-dealership aliases excluded from selector/time clock. See `AUD-004` for missing per-user authorization. |
| Platform-wide date & timestamp logic | **VERIFIED WORKING** | `qa-date-audit.mjs` 20/20: automatic `created_at`/`updated_at` and `updated_at` triggers, transfer requested/submitted/completed milestones, no invented dates, backward status clears current milestones while preserving history, correction reason/audit, BMV workflow start/submit/complete/reopen timestamps, forms no longer ask for manual milestone dates. Timezone uses `America/New_York` via `lib/timezone.ts`. |
| General platform UI | **IMPLEMENTED BUT NOT FULLY VERIFIED** | Search/filter (locations, contacts, BMV, vehicles, expenses), multi-select and bulk actions (114/114), archive/recovery, form validation/API errors, empty/loading states are partially covered by QA. Actual browser visual review, mobile screenshots/touch flows, sorting/pagination, every modal/dropdown/button and responsive layout across all pages were not performed. HTML checks for viewport/mobile controls passed. |
| Bulk actions & Recently Deleted | **VERIFIED WORKING** | `qa-bulk-actions.mjs` 114/114: preview dependency/block reasons, archive/restore/permanent delete permissions, atomic failures, linked records, submitted-report/snapshot locks, audit events, Recently Deleted pages. |

## 6. Implemented functionality (verified summary)

- Session auth, password reset, 2FA enrolment/login/recovery, RBAC, Master Admin security console with audit log.
- Users create + password reset links; dealership/BMV location directories; tag-rule settings and deadline settings.
- Vehicles/title records/title transactions; VIN decode; shared contacts with customer/dealer roles and merge; customer/dealer profiles with linked vehicles/title/transfer history.
- Customer title transfers with state temporary-tag calculations, deadlines, priorities, payment tracking, overrides and history.
- BMV templates, workflows with snapshots and progress rules, multi-file requirement documents, library forms with versions, BMV office directory and linkage.
- Location-based global and page filtering with historical snapshots; time clock with required dealership location; timesheets with corrections/audits; earnings with effective-dated rates, title completions, payments/allocations and snapshots; weekly reports with revisions and PDF export.
- Expenses CRUD/delete rules (edit/create UI not re-tested), attachments private serving, recoverable bulk archive/restore and permanent purge controls.

## 7. Partially implemented functionality

- **User lifecycle:** no deactivate/reactivate, role-change, name/email edit, or self-service profile editing API/UI (`AUD-005`).
- **Location access control:** filter exists everywhere, but not per-user authorization (`AUD-004`).
- **Attachment ownership:** broad authenticated access to non-payment attachments (`AUD-006`).
- **Expenses create/edit UI:** routes/pages exist; only seeded-data/bulk/filter paths were executed in this audit.
- **Weekly Excel export:** implemented, not exercised in this audit.
- **Break tracking UI:** `break_minutes` fields exist; dedicated UI flow not tested.
- **General responsive/browser UX:** HTML checks only; visual/mobile interaction review pending.

## 8. Known defects and findings

Full detail, reproduction and evidence are in `VIP_MOTORS_QA_SECURITY_AUDIT.md`.

| ID | Severity | Classification | Status | Summary |
| --- | --- | --- | --- | --- |
| AUD-001 | CRITICAL | Security / Authorization | **FIXED & VERIFIED** | Admin could generate a password reset link for Master Admin/other admins (privilege escalation). Now gated by `canManageRole`; UI hides unmanageable action. |
| AUD-002 | HIGH | Security / Session | **FIXED & VERIFIED** | Password reset did not revoke existing sessions. `session_version` now increments on reset and is checked on every request. |
| AUD-003 | HIGH | Security / Session | **FIXED & VERIFIED** | Logout only cleared the cookie; copied JWT stayed valid until expiry. Logout now increments `session_version`. |
| AUD-004 | HIGH | Security / Access control | **OPEN — BLOCKED / NEEDS DECISION** | Location filter is user-controlled view state, not per-user authorization; all signed-in users can view every dealership's records. |
| AUD-005 | HIGH | Functional / User management | **OPEN — PARTIALLY IMPLEMENTED** | No API/UI for user deactivation/reactivation, role change, user edit or self-service profile edit; only DB-level `is_active` works. |
| AUD-006 | MEDIUM | Security / File authorization | **OPEN** | Any authenticated user can download/delete non-payment/non-BMV attachments for any record/location; payment proofs are correctly restricted. |
| AUD-007 | MEDIUM | Security / Rate limiting | **OPEN** | Login/reset/VIN rate limiting is in-memory per instance; restarts reset it and serverless instances do not share it. MFA has DB-backed lockout. |
| AUD-008 | LOW | Security / Reset link | **OPEN** | Reset-link origin trusts `x-forwarded-host`/`x-forwarded-proto`; configure a canonical app URL/allowlist. |
| AUD-009 | LOW | Security / Re-auth | **OPEN** | Admin security re-authentication recovery-code compare uses plain string equality instead of timing-safe compare. |
| AUD-010 | LOW | Security / CSRF | **OPEN** | State-changing routes rely on `SameSite=Lax` session cookie; no CSRF token/origin check (low residual risk). |
| AUD-011 | INFORMATIONAL | QA / Documentation | **FIXED / UPDATED** | QA suites had stale copy/clock-in expectations and undocumented fixture prerequisites; two suites updated, fixtures documented, docs refreshed. |

## 9. Security findings

See Section 8 and the audit report. Controls verified in this audit: password hashing and generic login errors; auth required on protected APIs/pages; cookie flags; JWT expiry/version/tamper rejection; single-use reset tokens; session revocation; 2FA TOTP/recovery/replay/lockout code; RBAC on server routes for users, earnings/timesheets, deadlines, contacts, locations, tag rules, bulk actions, security console; audit append-only trigger; upload type rejection (HTML 400, allowed PDF 201); unauthenticated file 401; private/no-store file headers; security headers (CSP, frame, nosniff, referrer, HSTS, no X-Powered-By); SQL injection login probe; NHTSA VIN decode auth/validation. Payment proof access is owner/supervisor restricted in code. Open issues are in Section 8; unverified external areas in Section 10.

## 10. Test results

**Executed 2026-12-17 against the production build on `http://127.0.0.1:3001`, QA PostgreSQL `vip_test_fresh` (all 33 migrations applied), and local private file storage:**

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

**Total: 762 QA checks passed, 0 failed; plus 4 file-header checks and a passing typecheck/build.** A live VIN decode request returned 200 for a valid 17-character VIN (`1HGCM82633A004352`, decoded 2003 Honda Accord).

**Not tested / unverified in this audit:** production Vercel Blob storage (upload/download exercised through local private file storage, not the Blob service); real production Neon data/migrations; browser visual responsiveness/device screenshots (only HTML/viewport checks); full Expenses create/edit UI; weekly Excel export; break tracking UI; backup/restore execution; real email/SMS (none exist); Form 2FA UI screens (API flow verified); rate-limit behavior under distributed/concurrent load; dependency vulnerability scan; production deployment and secret configuration.

**QA fixtures:** `qa-bmv-documents` needs active BMV offices for IN and OH; `qa-location-filter` needs a `staff2@vipmotors.test` QA user; `qa-bulk-actions` needs submitted weekly-report revisions covering the seeded dates (admin/staff). Temporary QA fixtures were created for this audit and removed afterwards. `scripts/qa-bulk-actions.mjs` was updated to send a `location_id` on clock-in and `scripts/qa-location-filter.mjs` was updated for current page copy. Required QA env: `DATABASE_URL`, `BASE_URL`, `QA_ADMIN_EMAIL/PASSWORD`, `QA_STAFF_EMAIL/PASSWORD`, optional `QA_MANAGER_*`, `AUTH_SECRET`, `LOCAL_FILE_STORAGE_DIR`.

## 11. Completed fixes

- `db/migrations/033_session_version.sql`, `lib/auth.ts`: add/check `users.session_version` in session JWT; reject stale/missing version.
- `app/api/auth/reset-password/route.ts`: increment session version on reset; write `auth.password_reset` audit event.
- `app/api/auth/logout/route.ts`: increment session version so copied cookies stop working.
- `app/api/admin/security/users/[id]/reset/route.ts`: increment session version on admin 2FA reset.
- `app/api/users/[id]/reset-link/route.ts`: require `canManageRole` for other accounts (403 for admins targeting admins/Master Admins); reject inactive target; write `user.password_reset_link_created` audit event.
- `components/UsersManager.tsx`: hide reset-password action for accounts the actor cannot manage; show "Master Admin only"/"Managed by a Master Admin".
- `scripts/qa-security-audit.mjs`: new security/authorization/file/headers/audit regression suite (90 checks).
- `scripts/qa-bulk-actions.mjs`, `scripts/qa-location-filter.mjs`: stale QA expectations corrected (clock-in location, current weekly copy).

## 12. Outstanding bugs and incomplete features

- `AUD-004` location authorization gap (blocked on business rules).
- `AUD-005` user deactivation/reactivation/role-change/edit/profile management missing.
- `AUD-006` attachment download/delete authorization broad.
- `AUD-007`–`AUD-010` security hardening items listed in Section 8.
- Expense create/edit end-to-end UI, weekly Excel export, break tracking UI, and browser/mobile visual review remain to be verified in the next QA pass.

## 13. Known integrations and configuration requirements

- **NHTSA vPIC VIN decode** — outbound HTTPS required; no API key; live decode succeeded during audit.
- **Vercel Blob private storage** — requires `BLOB_READ_WRITE_TOKEN`; local/QA fallback uses `LOCAL_FILE_STORAGE_DIR`. Files are never served from public Blob URLs.
- **PostgreSQL/Neon** — `DATABASE_URL` runtime; `DATABASE_URL_UNPOOLED` for migrations and `scripts/backup.mjs` (`pg_dump` required).
- **Vercel** — build runs `node scripts/migrate.mjs && next build`; migrations apply automatically. Back up before deploying migrations.
- No email/SMS/third-party auth provider is integrated; password reset links are generated by admins.

## 14. Deployment and environment requirements

- Vercel production branch `main`; do not deploy unverified changes or without explicit authorization.
- Required production env: `DATABASE_URL`, `AUTH_SECRET` (32+ chars), `INITIAL_ADMIN_EMAIL`, and `BLOB_READ_WRITE_TOKEN` for uploads. `DATABASE_URL_UNPOOLED` recommended for migrations/backup.
- Run `npm run db:backup` before schema changes. Never edit applied migrations; add the next numbered file.
- After deploy verify: `/login`, admin setup/sign-in, one real Blob upload/preview/download, VIN decode external call, and migrations status.
- Do not reset production data or delete user accounts/legacy schema without explicit owner approval.

## 15. Data integrity and backup considerations

- `audit_log` is append-only by DB trigger; audit actor/target FKs use `ON DELETE SET NULL`. Permanent user deletion is not exposed by the app.
- Submitted weekly report revisions store immutable snapshots; backdated rate/payment/expense/title changes must not silently rewrite them (verified by earnings/bulk/location tests).
- Title transactions, time entry audits, payment audits and deadline overrides preserve history; corrections require reasons. Archive is recoverable; permanent purges are admin-only with dependency and submitted-report locks.
- Location snapshots preserve historical dealership/title/time/BMV context when directories change (verified by location tests and migration `023`/`031`).
- Backups: `npm run db:backup` produces custom-format `pg_dump` output under `backups/`; Blob files are stored separately and must be backed up/retained according to Vercel Blob retention. Backup/restore was not exercised in this audit.
- `users.email` has a unique lower(email) index; app checks duplicates and returns 409.

## 16. Remaining launch blockers

1. **`AUD-004` / `AUD-005` (P0):** decide and enforce per-location access rules, and implement user deactivation/reactivation and role management before relying on the app for offboarding or cross-location confidentiality.
2. **`AUD-006` (P0/P1):** define and enforce attachment ownership/location rules (especially delete/download across locations).
3. Verify production Blob uploads/previews/downloads, production migrations, backups/restore, and a real mobile/browser pass.
4. Complete verification of Expenses create/edit UI, weekly Excel export, and break tracking UI.

No known CRITICAL defect remains after the fixes above; the platform is **CONDITIONAL GO** (see audit report). Do not issue GO until the P0 decisions/implementations and production verification are complete.

## 17. Next implementation priorities

See `VIP_MOTORS_COMPLETION_ROADMAP.md` for task IDs, dependencies, acceptance criteria and status. Order: P0 location access decision/enforcement, user lifecycle management, attachment permissions; P1 expenses UI verification, Excel export/break testing, shared/DB rate limiting, canonical app URL for reset links; P2 CSRF/origin hardening, timing-safe reauth compare, browser/mobile QA; P3 polish and documentation/test fixtures.

## 18. Verification checklist and conventions

- Permissions: server-side `requireUser`/`requireAdmin`/`requireMasterAdmin` and domain role checks; UI hiding is supplementary. Always test direct API requests as staff/manager/admin/master.
- All dynamic IDs validated with `isUuid()`; parameterized SQL only; whitelist dynamic table/column fragments.
- Dates sent to `<input type="date">` are `YYYY-MM-DD`; timestamps are ISO; business timezone is `America/New_York` unless overridden.
- Title history is append-only: insert a new transaction rather than editing history; completing a transfer is idempotent.
- Never expose private Blob paths or secrets; upload via authenticated routes only; use `fileRouteHeaders()`.
- Use existing UI components and plain Tailwind style; no new UI library or heavy animation.
- Dropdowns use the shared tokens/classes in `app/globals.css` (`--dropdown-*`) and the primitives in `components/Dropdown.tsx` (`DropdownTrigger`, `DropdownMenu`, `useDropdownKeyboard`). Native selects get the same 44px height, arrow, focus, error and disabled rules globally. Floating menus stay inside the viewport; multi-select form filters keep selection in component state with hidden inputs so closing the menu does not drop values. Use `.label` (8px bottom margin) and `gap-4` field grids.
- Before finishing a change: run `npm run typecheck`, relevant QA suite(s), and `npm run build` for route/schema/UI changes. Do not claim work is verified without executing it.
- Legacy `legacy` schema must not be dropped without owner approval.

## Platform Completion Addendum (2026-12-17)

**Branch:** `feature/platform-completion`. **Migrations added:** `038_bmv_submission_restore.sql`, `039_rate_limit_counters.sql`, `040_time_entry_breaks.sql`, `041_self_service_permissions.sql`. Full requirement matrix, QA counts, migration/backup/rollback plan and production verdict are in `VIP_MOTORS_COMPLETION_REPORT.md`.

Implemented/verified in this pass:

- **Access control (`AUD-004`, `AUD-005`):** `user_locations` assignment and `all_locations` explicit permission; every API/page/export/attachment/dashboard query uses server-side location scope. User management supports create/edit names/email/role, location assignment, activate/deactivate/reactivate, password reset links, MFA reset and session-version revocation with audit records. Last-active Master Admin and escalation safeguards enforced server-side.
- **Attachments (`AUD-006`):** uploads inherit parent location; list/download require access to the parent record; delete requires uploader/`canSupervise`/admin + permission; payment proofs remain protected and are not directly deletable.
- **Earnings and timekeeping:** per-title earnings are created only by a saved qualifying BMV submission; a second new submission for the same vehicle is rejected (409) so resubmits do not duplicate pay; edits reuse the same submission. Reverse/restore require admin + reason, write `title_earnings_audits` (`reversed`/`restored`) and flag submitted weeks without rewriting snapshots. Rate corrections preserve superseded rates for historical per-title earnings while recalculating live hourly pay and flagging submitted weeks. Break tracking adds `time_entries.break_started_at`, `break_start`/`break_end` clock actions and break deductions in weekly totals. Self-service permissions migration `041` restores baseline employee timesheet/earnings/expense/weekly-summary access.
- **Exports:** weekly summary Excel + PDF; employee timesheet Excel + PDF; expense Excel + PDF; earnings/payment history Excel + PDF (`/api/earnings/export?format=xlsx|pdf`). Exports enforce the same permission and location scope as their pages.
- **Security (`AUD-007`–`AUD-010`):** durable PostgreSQL rate limiter fails closed (503) on errors; reset/invite links use canonical `APP_URL`/Vercel URL and ignore spoofed forwarded host; recovery codes use `crypto.timingSafeEqual` with length-safe handling; CSRF middleware validates Origin/`Sec-Fetch-Site` for state-changing `/api/*` requests.
- **UX:** shared `RefreshButton` calls `router.refresh()` while preserving route, query string, location cookie, filters and unsaved client state; wired to desktop header, sidebar and mobile More. Mobile bottom nav remains Dashboard, Vehicles, Customers, Time Clock, More with 44px targets.
- **BMV library:** shared template/form create/edit/archive requires `bmv:manage` (admin/master); viewers keep read access.

### Final automated verification

`tsc --noEmit` passed; `npm run build` passed. 966 QA checks passed, 0 failed across 11 suites: security 94, date-audit 20, contacts/timeclock 50, BMV documents 116, BMV location/directory 75, title deadlines 80, location filter 85, bulk actions 118, RBAC/earnings 136, platform completion 101, earnings 91. Legacy pre-BMV-trigger `qa-earnings.mjs` was replaced with a current-model suite and archived at `scripts/legacy/qa-earnings-legacy.mjs.bak`.

### Production readiness verdict: CONDITIONALLY READY

Local QA production build, database migrations `038`–`041`, API/DB workflows, local private storage and HTML/mobile markup checks passed. Remaining conditions before production: run migrations on a staging/production-like Neon clone after a verified backup; set `APP_URL` and verify private `BLOB_READ_WRITE_TOKEN` storage in a nonproduction environment; perform an interactive browser/device visual sweep; obtain explicit deploy/merge authorization. Do not run production migrations or deploy without that authorization.
