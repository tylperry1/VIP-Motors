# VIP Motors — Full Platform QA Audit (Baseline)

**Audit date:** 2026-12-18
**Audit type:** Baseline, audit-only. No application code, schema, tests, or production data were changed.
**Branch inspected:** `freebuff/5c279e17eda62e278d06437c` (HEAD `dfcd8a9`)
**Audit environment:** Isolated local QA stack created for this audit — local PostgreSQL 19 (`vipmotors_qa`, port 55432, `/tmp/qa-pg-data`), local private file storage (`/tmp/vip-storage`), production build served on `127.0.0.1:3001` and a preview host on port 3000, synthetic QA users/records only. **No production database, secrets, files, emails, or deployments were touched.**

---

## 1. Executive summary

The application is a large, mature Next.js 15 / React 19 / PostgreSQL platform: 54 pages, 138 API routes, 88 UI components, ~34k lines of domain library code and ~25k lines of component code, with 53 ordered SQL migrations and 20 QA scripts.

The build is healthy: `tsc --noEmit` passes, `next build` passes, all 53 migrations apply cleanly to an empty PostgreSQL 19 database, file-header checks pass (4/4), and the existing automated QA suites execute against a real database and HTTP server. **1,222 checks passed and 23 failed across the executed suites.** Most failures are stale QA expectations or fixture gaps, but targeted testing reproduced two serious defects that match the reported production complaints:

1. **Pre-RBAC staff accounts can no longer use the platform.** Accounts with `users.role = 'user'` and `role_key = NULL` (the default role from migration 001) resolve to no role permissions after migrations 035–041. Such a user can sign in and open their timesheet, but `/api/vehicles` and `/api/customers` return **403**.
2. **Customers created automatically from a title transfer are saved without a dealership location.** Restricted staff see a **404** on the customer page and API, zero search results, yet duplicate detection still finds the hidden customer — exactly the reported "404 / disappearing customers / duplicate detection seeing invisible records" pattern. Admin users see the same customer normally.

Additional HIGH findings: records with `NULL dealership_location_id` are treated as Unassigned and disappear from location-filtered views; standalone BMV workflows without a vehicle are 404 for restricted assigned staff; and the employee expense reimbursement workflow is not implemented (database columns exist but no code uses them). On the positive side, direct customer creation (UI and API), duplicate detection/ID recovery, vehicle/title lifecycle, title transactions, total-loss integration, BMV documents/locations, time clock/approvals, per-title earnings and payment allocation, payroll math (Scenario 5 wages), exports, and role permission probes all behaved correctly in the isolated environment.

**Verdict: NOT READY.** Critical and high-severity issues remain open. Production data, Vercel Blob, and real Brevo email could not be verified from this environment.

---

## 2. Scope and method

- Repository discovery: `README.md`, `PLATFORM.md`, `VIP_MOTORS_QA_SECURITY_AUDIT.md`, `VIP_MOTORS_COMPLETION_ROADMAP.md`, `VIP_MOTORS_COMPLETION_REPORT.md`, `.env.example`, `package.json`, `middleware.ts`, `next.config.ts`, `vercel.json`.
- Schema: all 53 migrations inspected; applied in order to a fresh QA database (all succeeded).
- Code review: routing structure, 138 API routes, server pages, auth/access (`lib/auth.ts`, `lib/access.ts`, `lib/roles.ts`, `lib/record-scope.ts`, `lib/location-filter.ts`), customers/vehicles/transfers/deals, title operations, insurance, BMV, timesheets, earnings, expenses, attachments/storage, audit, email.
- Executed tests: 19 existing QA scripts plus 1 controlled Scenario 5 script; HTTP/login/role probes; 39 authenticated page loads in a real Chromium session at desktop width; overflow scans at 320/360/375/390/414/430/768/1024/1280/1440/1920 px; live NHTSA VIN decode; performance timing samples; `npm audit`.
- Safety: all test data was synthetic and isolated; no destructive action against production; production comparison was not possible and is listed as a blocker.

---

## 3. Test totals

| Metric | Result |
| --- | --- |
| Modules inspected | 15 (see inventory) |
| Pages in app | 54 |
| API routes | 138 |
| Components | 88 |
| Migrations applied in QA (001–053) | 53 / 53 |
| Completed automated QA suites | 17 |
| Blocked automated QA suites | 2 (`qa-insurance-email-health`, `qa-brevo-provider`) |
| Automated checks executed | 1,245 (1,222 PASS, 23 FAIL) |
| Gates: typecheck / build / file headers | PASS / PASS / 4/4 PASS |
| Authenticated browser page loads (desktop) | 39 (all HTTP 200; 1 page overflows at 768–1280) |
| Responsive overflow scans | 6 pages × 6 mobile widths + 31 pages × 2 widths + 10 pages × 5 tablet/desktop widths — 1 page fails at 768/1024/1280 |
| Targeted data-integrity/security/insurance probes | ~30, with 9 observed defects/failures |
| Untested or blocked areas | production data comparison, Vercel Blob, real Brevo delivery, production migrations/backup-restore, interactive touch/keyboard accessibility, concurrency/chaos |

Failure classification of the 23 automated failures: 15 are stale test expectations/fixture drift, 6 are environment blockers (email provider), 2 are caused by a real defect (`ensureLocation` polling a dealership row — surfaced as a clock-in failure before fixture cleanup), and 3 BMV-document failures are a real access defect for standalone workflows.

---

## 4. Application inventory

| # | Module | Routes / pages | API routes | Tables | Roles / access | External dependencies | Existing tests | Known limitations |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Auth, sessions, 2FA, security | `/login`, `/forgot-password`, `/reset-password`, `/setup`, `/account/security`, `/admin/security` | `/api/auth/*`, `/api/setup`, `/api/account/2fa/*`, `/api/admin/security/*` | `users`, `password_reset_tokens`, `user_recovery_codes`, `auth_challenges`, `auth_attempts`, `security_settings`, `audit_log` | Public auth pages; Master Admin for security console | bcryptjs, jose, DB, email (Brevo) for reset/invite | `qa-security-audit`, `qa-rbac-earnings`, `qa-platform-completion` | Email delivery not verifiable (provider `none`); legacy `user` role has no permissions |
| 2 | Dashboard | `/dashboard` | none dedicated (server page; `/api/dashboard` not a route) | aggregates most tables | Permission-filtered cards; location scope | NHTSA (indirect) | `qa-location-filter`, `qa-title-deadlines`, `qa-platform-completion` | Deadline summary copy differs from tests; counts verified against DB in suites |
| 3 | Vehicles & Titles | `/vehicles`, `/vehicles/new`, `/vehicles/[id]`, `/vehicles/import`, `/title-records` | `/api/vehicles*`, `/api/title-operations/*`, `/api/vin/decode`, `/api/tags`-rules | `vehicles`, `title_records`, `title_transactions`, `title_bmv_submissions`, `title_*`, `title_movement*`, `title_exception*`, `title_document_*`, `title_submission_batch*` | `vehicles:*`, `titles:*`, location scope | NHTSA vPIC, Vercel Blob/local storage | `qa-data-visibility`, `qa-title-operations`, `qa-title-operations-upgrade`, `qa-bulk-vin-import`, `qa-platform-completion` | `ensureLocation` creates dealership rows from free text; unassigned records hidden for restricted users |
| 4 | Customers, Contacts, Dealers, Deals | `/customers`, `/customers/[id]`, `/contacts`, `/dealers`, `/dealers/[id]` | `/api/customers*`, `/api/contacts*`, `/api/dealers*`, `/api/deals` (GET only) | `customers`, `contacts`, `contact_roles`, `contact_activities`, `customer_activities`, `customer_vehicles`, `dealers`, `deals` | `customers:*`, `dealers:*`, location scope | — | `qa-data-visibility`, `qa-contacts-timeclock` | Auto-created transfer customers unassigned; no deal-number edit/remove UI |
| 5 | Customer Title Transfers & Deadlines | `/transfers`, `/transfers/new`, `/transfers/[id]`, `/title-deadlines`, `/settings/tag-rules` | `/api/transfers*`, `/api/title-deadlines*`, `/api/title-deadline-settings`, `/api/tag-rules*` | `customer_transfers`, `temp_tag_rules`, `temp_tag_rule_versions`, `temporary_tag_records`, `title_deadline_*` | `transfers:*`, `titles:*`, state rules admin | — | `qa-title-deadlines`, `qa-date-audit`, `qa-location-filter` | Transfer auto-create leaves customer unassigned |
| 6 | Insurance Total Loss | `/insurance`, `/settings/admin/insurance` | `/api/insurance`, `/api/insurance/[id]`, `/api/insurance/[id]/brand`, `/api/insurance/config` | `insurance_total_loss_details`, `insurance_activity`, `title_brand_records`, `title_state_brand_rules`, `title_workflow_stages` | `titles:view/create/edit`, location scope | — | No dedicated QA suite; smoke-tested this audit | No explicit “Pending” disposition value; draft/incomplete states only partly exercised |
| 7 | BMV Document Center & Locations | `/bmv-documents/*`, `/settings/bmv-locations` | `/api/bmv/*`, `/api/bmv-locations/*` | `bmv_*`, `bmv_locations`, `attachments` | `bmv:*`, `documents:*` | Blob/local storage | `qa-bmv-documents`, `qa-bmv-location-directory`, `qa-platform-completion` | Standalone workflows without location 404 for restricted assigned staff |
| 8 | Employee Center (Time Clock, Timesheets) | `/timesheet` | `/api/timesheet`, `/api/timesheet/clock`, `/api/timesheet/entries/[id]` | `time_entries`, `time_entry_audits` | Self-service + `timesheets:approve/manage`; clock-in requires assigned dealership | — | `qa-contacts-timeclock`, `qa-platform-completion`, `qa-date-audit` | BMV location clock-in returns 403 (test expects 400) |
| 9 | Earnings & Payroll | `/earnings`, `/earnings/submissions`, `/earnings/settings`, `/earnings/history` | `/api/earnings*`, `/api/weekly-summary*` | `employee_compensation_rates`, `title_bmv_submissions`, `employee_title_earnings`, `employee_title_earning_adjustments`, `payment_allocations`, `payment_audits`, `employee_payments`, `weekly_*` | `earnings:*`, `payments:*`, `compensation:*`, self-scoped | — | `qa-earnings`, `qa-rbac-earnings`, `qa-unified-title-compensation`, `qa-employee-payment-allocations`, Scenario 5 script | No UI for `update_bmv_status`/`adjust` (APIs only); Scenario 5 reimbursements blocked |
| 10 | Expenses | `/expenses`, `/expenses/new`, `/expenses/[id]` | `/api/expenses*`, `/api/export/expenses` | `expenses`, `attachments` | `expenses:*`; receipts permissions | Blob/local storage | `qa-platform-completion`, `qa-bulk-actions`, `qa-location-filter` | No reimbursement workflow in code |
| 11 | Weekly Summary & Reports | `/weekly-summary`, `/weekly-summary/reports`, `/weekly-summary/reports/[revisionId]` | `/api/weekly-summary*`, `/api/title-operations/reports`, `/api/earnings/export`, `/api/export/*` | `weekly_reports`, `weekly_report_revisions`, `weekly_earnings_snapshots`, `weekly_report_review_flags` | `weekly_summary:*`, `reports:*` | exceljs, built-in PDF | `qa-location-filter`, `qa-platform-completion`, `qa-bulk-actions` | Excel export parsing covered for expenses/earnings/weekly in completion pass; title-ops CSV not re-run independently |
| 12 | User Management & RBAC | `/settings/admin/users`, `/settings/admin` | `/api/admin/users*`, `/api/admin/roles*`, `/api/admin/activity`, `/api/users*` | `users`, `roles`, `permissions`, `role_permissions`, `user_locations`, `user_activity_log`, `password_reset_tokens` | `users:*`, `administration:*`; Master-only role editing | Email for invitations | `qa-security-audit`, `qa-rbac-earnings`, `qa-platform-completion` | Legacy `user` accounts have no effective role; table overflows tablet widths |
| 13 | Settings & Administration | `/settings/locations`, `/settings/tag-rules`, `/settings/recently-deleted`, `/settings/admin/email`, `/admin/email`, `/settings/admin/system-health`, `/settings/account` | `/api/locations*`, `/api/tag-rules*`, `/api/bulk-actions/*`, `/api/admin/email*`, `/api/admin/system-health*`, `/api/email/webhook`, `/api/cron/email-jobs` | `locations`, `platform_state`, `platform_refreshes`, `email_*`, `system_*`, `rate_limit_counters`, `audit_log` | `administration:*`, Master Admin | Brevo (env/DB credentials), Vercel Blob | `qa-platform-completion`, `qa-insurance-email-health` (blocked), `qa-brevo-provider` (blocked) | Duplicate admin screens (`/admin/email` and `/settings/admin/email`, `/admin/security` and `/settings/admin/security`); email unconfigured in fresh DB |
| 14 | Attachments & Document Security | embedded in modules | `/api/attachments*` | `attachments` | `documents:*`, parent-record location, payment-proof rules | Vercel Blob (not tested); local storage (tested) | `qa-platform-completion`, `qa-security-audit` | Blob-specific integration unverified; unused `attachments.dealership_location_id` column (`036`) |
| 15 | Cross-cutting: Connections, Audit, Email | all | `/api/email/webhook`, `/api/cron/email-jobs` | `audit_log`, `rate_limit_counters`, `email_*` | `requireAccess`/`requirePagePermission` | PostgreSQL (Neon), NHTSA, Brevo, Vercel Blob, Vercel Cron | covered by suites | Pool `max: 5`; email delivery not verifiable here |

**Database connection:** single shared `pg.Pool` in `lib/db.ts` (global singleton), `DATABASE_URL` for runtime and `DATABASE_URL_UNPOOLED`/`DATABASE_URL` for migrations. All application operations use the same pool/connection string; no second connection path was found.

**External integrations found:** PostgreSQL (runtime/migrations), NHTSA vPIC (server-side, no key), Vercel Blob private storage (optional; local fallback directory `LOCAL_FILE_STORAGE_DIR`), Brevo transactional email (DB-stored encrypted key or `BREVO_API_KEY`; `EMAIL_PROVIDER=console` test mode), Vercel Cron (`/api/cron/email-jobs`, daily 13:00), Vercel hosting. **Stripe is not present or referenced anywhere** in code or dependencies. There is no customer payment/billing feature (correct per requirements).

**Environment configuration:** `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AUTH_SECRET`, `BLOB_READ_WRITE_TOKEN`, `INITIAL_ADMIN_EMAIL`, `APP_URL`, `VERCEL_URL`, `NEXT_PUBLIC_BUSINESS_TIMEZONE`, `LOCAL_FILE_STORAGE_DIR` (QA only), `EMAIL_CREDENTIALS_KEY`, `BREVO_*`, `RESEND_*` (legacy), `CRON_SECRET`, backup health labels. `.env.example` documents these; no secrets are stored in the repository; `.env.local` is git-ignored and was created only for this local QA run.

---

## 5. Module results (summary)

| Module | Result | Notes |
| --- | --- | --- |
| Auth / sessions / 2FA | PASS (80/81 security checks in that area; email blockers) | Login, cookie flags, generic errors, reset/invite, 2FA enrol/login/recovery, CSRF, rate limits verified in suites |
| Dashboard | PASS with LOW copy drift | 200; counts verified by suites; deadline label differs from test wording |
| Vehicles & Titles | PASS core; FAIL data scope | Create/edit/search/VIN decode/title transactions/bulk actions pass; unassigned records hidden; `ensureLocation` side-effect |
| Customers / Contacts / Dealers | FAIL (VM-002) | Direct create works end-to-end in browser; transfer auto-create produces unassigned customer with 404 + hidden from search |
| Customer Transfers & Deadlines | PASS (79/80) | Tag rules IN/OH/KY, dates, overrides, payments pass; dashboard label drift |
| Insurance Total Loss | PASS (smoke) | Create 201 and PATCH 200; no duplicate vehicle/title; title transactions created; full workflow not exhaustively tested |
| BMV Documents | FAIL for standalone workflows (VM-004), 113/116 | Vehicle-linked workflows, uploads, templates pass |
| BMV Locations | PASS 75/75 | Directory, dedupe, search, state filter pass |
| Time Clock / Timesheets | PASS 47/50; 3 stale assertions | Clock in/out, breaks, approvals, audits pass; BMV clock-in 403 vs 400 expectation |
| Earnings & Payroll | PASS | `qa-earnings` 90/91 (test expects SQLSTATE 23505; trigger raises 23514, duplicate still blocked), RBAC 136/136, unified compensation 54/54, allocations 28/28, Scenario 5 wages match all expected figures |
| Expenses | PASS CRUD; reimbursement NOT IMPLEMENTED | Receipts/exports/location scoping pass; no reimbursement workflow exists |
| Weekly Summary & Reports | PASS | Snapshots, location filtering, flags, exports verified by suites |
| User Management / RBAC | FAIL migration compatibility (VM-001) | Lifecycle/role tests pass for new roles; legacy `user` accounts lose access |
| Settings / Admin | PASS with blockers | Locations, tag rules, bulk actions, security, activity, system health APIs 200; email provider unconfigured |
| Attachments | PASS local; Blob BLOCKED | Upload validation, private headers, parent-record scope, delete permissions pass with local storage |

---

## 6. Workflow scenarios (Phase 4)

| Scenario | Result | Evidence |
| --- | --- | --- |
| 1. Customer purchase and title processing | PARTIAL — automated coverage passes for vehicles/titles/transfers/BMV/deadlines; **customer auto-create defect VM-002** | `qa-title-deadlines`, `qa-unified-title-compensation`, `qa-bmv-documents` |
| 2. Auction vehicle acquisition | PASS | `qa-title-operations`, `qa-unified-title-compensation` (auction categories), `qa-bmv-documents` |
| 3. Multiple legitimate transactions on one VIN | PASS | `qa-unified-title-compensation` (per-category), `qa-title-operations-upgrade`; duplicate submission per vehicle is rejected 409 by design (new submission requires edit or explicit new transaction path) |
| 4. Total-loss claim | PARTIAL | Create/patch/linked transaction passed; owner-retained set; full rejection/correction path not exhaustively driven |
| 5. Employee payroll | PASS for wages; **BLOCKED for reimbursements** | 40h × $18 = $720; 2 × $5 = $10; total $730; payment $300; outstanding $430 (API + weekly summary). Expense reimbursements: no application workflow, $45/$30/$15 cannot be represented |
| 6. BMV rejection | PASS | `qa-unified-title-compensation` (rejection requires reason, flags review, no auto-reversal; correction/resubmission does not duplicate earnings; duplicate submission 409) |
| 7. Employee access by role | PASS for configured roles | `qa-rbac-earnings` 136/136, `qa-security-audit`, targeted 401/403 probes; **legacy role `user` fails (VM-001)** |

---

## 7. Issues summary (full detail in `VIP_MOTORS_BUG_REGISTER.md`)

| ID | Severity | Module | Title |
| --- | --- | --- | --- |
| VM-001 | CRITICAL | User Management / Auth | Legacy staff accounts (`role='user'`, `role_key NULL`) lose operational access after RBAC migrations |
| VM-002 | CRITICAL | Customers / Transfers | Customers auto-created by title transfers are saved unassigned → 404 detail, invisible in list/search, but visible to duplicate detection |
| VM-003 | HIGH | Data Integrity / Location Scope | Records with `NULL dealership_location_id` are Unassigned: hidden from location-filtered views and 404 for restricted users; backfill only matches exact location names |
| VM-004 | HIGH | BMV Document Center | Standalone BMV workflows with no vehicle are 404 to restricted staff even when assigned |
| VM-005 | HIGH | Expenses | Employee expense submission/approval/reimbursement workflow not implemented (columns unused) |
| VM-006 | MEDIUM | Locations | Any new free-text location (e.g. “Auction”) is auto-created as a dealership (`is_dealership` default true) |
| VM-007 | MEDIUM | User Management UI | Users & Permissions table overflows the page horizontally at 768/1024/1280 px |
| VM-008 | MEDIUM | Customers / Deals | Deal numbers cannot be added, edited, or removed on a customer profile; deals only sync from vehicles |
| VM-009 | MEDIUM | QA Tooling | 15 QA checks have stale expectations or undocumented fixtures; suites are not self-seeding |
| VM-010 | MEDIUM | Security / Dependencies | `npm audit`: 15 production dependency vulnerabilities (7 high, 8 moderate) |
| VM-011 | LOW | Time Clock API | Non-dealership clock-in returns 403 instead of 400 |
| VM-012 | LOW | Dashboard | Deadline summary copy differs from documented labels (“Waiting on customer” vs “Waiting on Customer”) |
| VM-013 | LOW | Time Clock UI | Button text/classes differ from QA string assertions (“Clock In” vs “CLOCK IN”, missing `min-h-[64px]`) |
| VM-014 | LOW | Insurance | No explicit “Pending disposition” option; blank is used instead |
| VM-015 | LOW | Settings / Navigation | Duplicate admin/security/email routes create two paths for the same screens |
| VM-016 | LOW | API Security | Rate limiting exists on auth/import/test routes only; other write APIs have no rate limits |
| VM-017 | LOW | Email | Fresh installs have email provider `none`; admin invitation/reset links work but no email is sent until Brevo is configured |

Blockers (not code defects): BM-01 real Brevo delivery/test credentials unavailable; BM-02 Vercel Blob token unavailability; BM-03 no production/staging database access for record comparison, migration rehearsal, or backup/restore; BM-04 no interactive device/keyboard/screen-reader audit.

---

## 8. Recommended repair sequence and complexity

Audit-only; see `VIP_MOTORS_BUG_REGISTER.md` for acceptance and regression tests. Suggested order:

| Order | Item | Complexity | Why first |
| --- | --- | --- | --- |
| 1 | VM-001 — map/repair legacy `role='user'` accounts and seed a baseline staff role | M | Prevents existing staff lockout on deploy |
| 2 | VM-002 + VM-003 — set dealership location on auto-created customers; audit/backfill unassigned records; optional “include Assigned-less” policy for restricted users | M | Directly addresses disappearing customers/vehicles and 404 reports |
| 3 | VM-004 — give standalone BMV workflows a dealership location (office/creator/assignee) | S–M | Broken BMV workflow for restricted staff |
| 4 | VM-006 — stop auto-creating dealership locations from free text | S | Stops further location pollution |
| 5 | VM-005 — implement or formally descope reimbursement workflow | L (or decision) | Requirement gap; needs owner decision |
| 6 | VM-007 — fix Users & Permissions responsive overflow | S | Visible tablet/desktop defect |
| 7 | VM-008 — add/edit/remove customer deal numbers | M | Feature gap versus specification |
| 8 | VM-009 — align/stabilise QA suites and fixture bootstrap | M | Prevents contradictory pass/fail signals |
| 9 | VM-010 — dependency remediation plan and upgrades | M | Supply-chain risk |
| 10 | BM-01..BM-03 — production-like dry run: backup, migration 001–053 rehearsal, Blob and Brevo verification | M–L | Required before any production claim |

---

## 9. Audit evidence

- Full suite logs: `/tmp/qa-*.log`, `/tmp/vip-server.log` (local only, not committed).
- Screenshots: `artifacts/audit-evidence/desktop/*.png` (39 pages) and `artifacts/audit-evidence/mobile/*.png` (`login_390`, `dashboard_390`, `customer_modal_390`, `customer_detail_390`, `users_390/768/1024`).
- Controlled Scenario 5 script: `artifacts/scenario5.mjs` (local evidence only; git-ignored).
- Local `.env.local` contains only QA-generated values and is git-ignored. No secrets appear in this report.

**Final recommendation: NOT READY.** Complete controlled remediation for VM-001, VM-002, VM-003, VM-004, VM-005 (or an explicit written descope), then run a full regression plus production-like verification before re-audit.
