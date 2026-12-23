# VIP Motors — Final Readiness Report (Baseline Audit 2026-12-18)

**Audit scope:** Audit-only baseline. No application code, schema, tests, permissions, credentials or production data were changed. Environment: isolated local QA stack (PostgreSQL 19 `vipmotors_qa`, local private file storage, production build served locally) with synthetic records only. No production access was available.

**Verdict: NOT READY**

Critical and high-severity issues remain open, and several important production checks could not be verified from this environment.

---

## 1. Executive summary

The VIP Motors platform is large and largely functional. Build, typecheck, migrations (001–053), and the broad automated QA suites pass in the isolated environment: **1,222 checks passed, 23 failed** across 17 completed suites, with 2 suites blocked by missing email configuration. Core flows — authentication, 2FA, RBAC for new role accounts, direct customer creation, vehicles/titles, title operations, BMV documents for vehicle-linked workflows, BMV locations, time clock and approvals, earnings/payroll calculations, payments/allocations, weekly summaries, reporting/exports, bulk actions, and insurance total-loss integration — behaved correctly in the tests run.

However, the audit reproduced the reported data-integrity symptoms and found a deployment-blocking compatibility defect:

1. **VM-001 (CRITICAL):** Existing pre-RBAC staff accounts (`role='user'`, `role_key NULL` — the historical default) lose access to vehicles, customers and other operational modules after migrations 035–041 (403 on APIs; only self-service timesheet works).
2. **VM-002 (CRITICAL):** Customers created automatically by a Customer Title Transfer are saved with no dealership location. Restricted staff get 404 on the customer page/API, see zero search results, yet duplicate detection still finds the hidden customer; admins see it normally. This matches the reported 404, disappearing customers, and “duplicate detection recognises invisible records.”
3. **VM-003 (HIGH):** Records with `dealership_location_id = NULL` are “Unassigned”: hidden from location-filtered lists and 404 to restricted users. Migrations backfill only exact location-name matches. This is a plausible cause of historical vehicles/customers appearing to disappear.
4. **VM-004 (HIGH):** Standalone BMV workflows with no vehicle are 404 to their restricted assignee, blocking document upload and completion.
5. **VM-005 (HIGH):** Employee expense submission/approval/reimbursement is not implemented (database columns exist, no code uses them). Scenario 5's expense figures cannot be represented.
6. **VM-007 (MEDIUM):** Users & Permissions page overflows horizontally at 768/1024/1280 px.

Positive results worth retaining: direct customer creation works end-to-end in a real browser (no 404); `qa-data-visibility` proves existing records stay visible when location ids are valid; duplicate detection returns existing IDs and preserves counts; payroll wages match the Scenario 5 figures exactly ($720 hourly + $10 title = $730; $300 payment → $430 outstanding); total-loss transactions integrate with existing vehicles/title records without duplicates; no SQL injection, XSS, CSRF bypass, auth bypass or private-file exposure was found in tested paths; mobile layout (320–430 px) has no horizontal overflow on any tested page.

---

## 2. Required deliverable metrics

| # | Metric | Value |
| --- | --- | --- |
| 1 | Overall platform health | Core build and most workflows pass; critical data-visibility and role-migration defects block release; email/Blob/production checks blocked |
| 2 | Modules inspected | 15 (Auth, Dashboard, Vehicles & Titles, Customers/Contacts/Dealers, Transfers & Deadlines, Insurance, BMV Documents & Locations, Employee Center/Time Clock, Earnings & Payroll, Expenses, Weekly Summary & Reports, User Management, Settings/Admin, Attachments, Cross-cutting security/integrations) |
| 3 | Tests performed | 1,245 automated checks (17 completed suites + 2 blocked suites), plus 4 file-header checks, 53 migration applications, 39 authenticated browser page loads, 148 responsive loads, 24 timing samples, ~30 targeted probes (see counts below) |
| 4 | Passed | 1,222 automated checks; 12 core Scenario 5 wage checks; all 39 browser page loads returned 200; 147/148 responsive loads clean; targeted probes: VIN decode, insurance create/update/integration, 11 permission probes passed as expected |
| 5 | Failed | 23 automated checks (15 stale test expectations/fixtures, 3 real VM-004, 5 environment/other classified in functional report); targeted probes revealed 2 critical defects (VM-001, VM-002), 1 visual (VM-007), 1 location side-effect (VM-006) |
| 6 | Blocked | 2 automated suites (email/email provider), plus reimbursement Scenario 5 expense checks (VM-005), Vercel Blob checks, production/staging checks, device/keyboard audit |
| 7 | Untested areas | Production DB record comparison; production migration/backup/restore; Vercel Blob; real Brevo delivery/webhook; total-loss full lifecycle (insurer-acquired/reject/correct); interactive mobile drawer; touch/keyboard/screen-reader; double-click/network-interruption/concurrency; 25 MB upload boundary; exact CSV tracking-sheet inspection |
| 8 | Critical and high issues | Critical: VM-001, VM-002. High: VM-003, VM-004, VM-005. Medium: VM-006..VM-010. Low: VM-011..VM-017 |
| 9 | Data integrity findings | Transfer auto-create leaves customer unassigned (VM-002); NULL-location scope/backfill risk (VM-003); legacy staff lockout (VM-001); free-text location becomes dealership (VM-006). No record deletion, reset, truncation or constraint removal occurred; suites confirm atomic rollback, append-only audits and count preservation |
| 10 | Security findings | No auth bypass, privilege escalation, SQL injection, CSRF bypass or private file exposure found in tested paths; `npm audit`: 15 production advisories (7 high, 8 moderate) — VM-010; rate limits only on 13 routes — VM-016; legacy role lockout VM-001 |
| 11 | Visual and mobile findings | One responsive defect: Users & Permissions overflows at 768/1024/1280 (VM-007). No other overflow at 320–430/768–1920 tested pages; mobile nav 75×60 px targets, modal works; minor copy/class inconsistencies (VM-012/VM-013) and duplicate admin routes (VM-015) |
| 12 | Performance findings | Local warm pages 11–58 ms, APIs 3–46 ms; First Load JS ~103–154 kB; no caching layer issues; scalability notes: 500-row customer cap, search ILIKE patterns, pool max 5, no statement timeout. No production-scale or load test performed |

---

## 3. Critical and high issues (must resolve before readiness)

| ID | Severity | Summary | Complexity |
| --- | --- | --- | --- |
| VM-001 | CRITICAL | Legacy `role='user'` accounts have no effective permissions after RBAC migrations | M — data migration + mapping decision + tests |
| VM-002 | CRITICAL | Transfer auto-creates customers with NULL location → 404/hidden but duplicate-visible | M — fix location propagation in `findOrCreateCustomer`/transfer transaction + backfill + tests |
| VM-003 | HIGH | NULL-location records hidden/404 under location scope; exact-match-only backfill | M — production read-only audit, policy decision, optional backfill/review queue |
| VM-004 | HIGH | Standalone BMV workflows 404 for restricted assignee | S–M — set workflow location on creation + assignee access + backfill |
| VM-005 | HIGH | Expense reimbursement workflow not implemented | L implementation or explicit owner descope |
| VM-007 | MEDIUM | Users & Permissions table overflows 768–1280 viewports | S — layout constraint |

---

## 4. Recommended repair sequence

1. **VM-001** legacy staff role mapping (after read-only production count/owner approval). Prevents staff lockout at deploy.
2. **VM-002 + VM-003** location propagation for auto-created customers and policy/backfill for unassigned historical records. Directly addresses user-reported disappearing records and 404s.
3. **VM-004** standalone BMV workflow dealership location/assignee access.
4. **VM-006** stop auto-flagging free-text locations as dealerships (prevents further pollution).
5. **VM-005** reimbursement workflow: owner decision to build (additive module) or descope in writing.
6. **VM-007** responsive fix for Users & Permissions table.
7. **VM-008** customer-profile deal number add/edit/remove.
8. **VM-009** QA suite alignment and self-seeding bootstrap (then rerun all suites).
9. **VM-010 / VM-016** dependency remediation and wider rate limiting as risk decisions.
10. **Low items** VM-011..VM-017 grouped with related fixes.
11. **Production-like verification:** backup, migration 001–053 rehearsal on a staging copy, Vercel Blob upload/preview/download, console + staging Brevo delivery, interactive device/accessibility sweep. Only then request re-audit.

Complexity estimate totals: two critical items (M each), three high items (S–M / M / L), medium items (mostly S–M), verification pass M–L.

---

## 5. Readiness decision

Not all critical/high issues are resolved and important workflows (email delivery, Blob storage, reimbursement, production data comparison) remain unverified. In line with the audit rule — do not declare production readiness while critical or high issues remain or important workflows are unverified — the verdict is:

# NOT READY

**Next step:** owner review of this baseline and approval of the remediation plan (especially VM-001 role mapping, VM-003 unassigned-record policy, and VM-005 build-or-descope). No changes should be deployed or applied to production until that approval is given.
