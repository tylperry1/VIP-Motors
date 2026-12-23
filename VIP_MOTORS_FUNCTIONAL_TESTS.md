# VIP Motors — Functional Test Report (Baseline Audit 2026-12-18)

Audit-only. No tests, scripts or application files were modified. All tests ran against the isolated QA stack (local PostgreSQL 19 `vipmotors_qa`, local file storage, production build on `http://127.0.0.1:3001`).

Status values: **PASS**, **FAIL**, **BLOCKED**, **NOT TESTED**, **FIXED AND VERIFIED** (none in this baseline).

---

## 1. Build gates and environment

| Check | Result | Detail |
| --- | --- | --- |
| `npm ci` from lockfile | PASS | Installed existing lockfile versions only |
| `npm run db:migrate` on empty QA DB | PASS | Migrations 001–053 all applied in order |
| `npm run typecheck` (`tsc --noEmit`) | PASS | exit 0 |
| `npm run test:file-headers` | PASS | 4/4 |
| `npm run build` | PASS | Next.js 15.5.29 production build |
| Server start | PASS | production build served on 3001 (QA) and 3000 (preview host) |
| QA bootstrap users | PASS (created by auditor) | `qa@vipmotors.test` Master Admin, `manager@vipmotors.test` Manager (all locations), `staff@vipmotors.test` title_processor, `staff2@vipmotors.test` title_processor; BMV offices seeded manually (this is a fixture gap, see VM-009) |

Commands used:

```bash
set -a; . ./.env.local; set +a
export BASE_URL=http://127.0.0.1:3001 QA_ADMIN_EMAIL=qa@vipmotors.test QA_ADMIN_PASSWORD='QaPassw0rd!234' \
  QA_MANAGER_EMAIL=manager@vipmotors.test QA_MANAGER_PASSWORD='QaPassw0rd!234' \
  QA_STAFF_EMAIL=staff@vipmotors.test QA_STAFF_PASSWORD='QaPassw0rd!234'
node scripts/qa-<suite>.mjs
```

---

## 2. Automated suite results

| # | Suite | PASS | FAIL | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | `qa-data-visibility.mjs` | 55 | 0 | PASS | 55/55 |
| 2 | `qa-security-audit.mjs` | 87 | 7 | FAIL (stale fixture) | 7 failures all from a raw-SQL vehicle with no `dealership_location_id` that restricted staff cannot access by design; see VM-003/VM-009 |
| 3 | `qa-contacts-timeclock.mjs` | 47 | 3 | FAIL (2 stale UI assertions + 1 status-code mismatch) | VM-011, VM-013; clock in/out, breaks, location snapshot, audits pass |
| 4 | `qa-date-audit.mjs` | 20 | 0 | PASS | 20/20 after staff role fixture corrected |
| 5 | `qa-bmv-location-directory.mjs` | 75 | 0 | PASS | 75/75 |
| 6 | `qa-title-deadlines.mjs` | 79 | 1 | FAIL (copy drift) | VM-012; 79/80 |
| 7 | `qa-platform-completion.mjs` | 101 | 0 | PASS | 101/101; includes uploads/receipts/exports (local storage) |
| 8 | `qa-earnings.mjs` | 90 | 1 | FAIL (SQLSTATE assertion) | Duplicate allocation is blocked by trigger (23514) while test expects unique index 23505; functional protection passes; VM-009 |
| 9 | `qa-bmv-documents.mjs` | 113 | 3 | FAIL (real defect) | Kentucky standalone workflow 404 for restricted assignee; VM-004 |
| 10 | `qa-location-filter.mjs` | 81 | 4 | FAIL (stale expectations) | 4 checks expect global location filter to hide/404 detail pages for an all-locations admin; current design scopes details by assigned locations; VM-009 |
| 11 | `qa-bulk-actions.mjs` | 118 | 0 | PASS | 118/118 after removing the “Auction” dealership row created by another test (VM-006) |
| 12 | `qa-rbac-earnings.mjs` | 136 | 0 | PASS | 136/136 |
| 13 | `qa-unified-title-compensation.mjs` | 54 | 0 | PASS | 54/54 |
| 14 | `qa-title-operations.mjs` | 41 | 0 | PASS | 41/41 |
| 15 | `qa-title-operations-upgrade.mjs` | 35 | 0 | PASS | 35/35 |
| 16 | `qa-bulk-vin-import.mjs` | 40 | 0 | PASS | 40/40 (NHTSA live decode used) |
| 17 | `qa-employee-payment-allocations.mjs` | 28 | 0 | PASS | 28/28 |
| 18 | `qa-insurance-email-health.mjs` | 3 | 1 | BLOCKED | Setup requires `EMAIL_PROVIDER=console`; fresh DB provider is `none` (VM-017 / BM-01) |
| 19 | `qa-brevo-provider.mjs` | 19 | 3 | BLOCKED | Attempts real Brevo API with QA key → “Key not found”; needs mock endpoint/real key (BM-01) |
| — | **Totals** | **1,222** | **23** | 17 PASS/FAIL-complete suites, 2 blocked | 15 failures are stale expectations/fixtures; 3 = VM-004; others environment |

First-pass fixture notes (not defects): before seeding BMV offices and assigning staff to all three dealerships and changing staff's `role_key` to `title_processor`, several suites aborted at setup or failed permission checks. The QA scripts assume a role with title-processor permissions for `QA_STAFF`.

---

## 3. Module-by-module functional coverage

### A. Dashboard — PASS (with VM-012)

| Test | Result | Evidence |
| --- | --- | --- |
| Loads as authenticated user | PASS | 200; h1 “Dashboard”; 32–53 ms warm |
| Summary metrics and dealership filter | PASS | `qa-location-filter`, `qa-platform-completion` compare counts with DB |
| Deadline summary and links | PASS/FAIL | 79/80; wording drift (VM-012) |
| Title pipeline, priority work, insurance totals | PASS | rendered on dashboard; insurance API summary counts match; `qa-platform-completion` |
| Role-specific visibility | PASS | staff/nav filtered; `qa-rbac-earnings` |
| Quick actions/navigation links | PASS | all target routes return 200 in browser sweep |
| Clock widget | PASS (functional) / FAIL (string check) | `<QuickClock>` present, location selector + “Clock In” button ≥44 px; VM-013 |

### B. Vehicles & Titles — PASS core; FAIL data-scope edge

| Test | Result | Evidence |
| --- | --- | --- |
| Create vehicle (API/suite) | PASS | `qa-data-visibility`, `qa-platform-completion`; browser /vehicles/new 200 |
| Edit vehicle, location change, archive/restore | PASS | `qa-data-visibility`, `qa-bulk-actions`, `qa-title-operations` |
| Duplicate VIN detection and manager override | PASS | `qa-data-visibility`, `qa-platform-completion`, suites |
| Search by VIN/name/deal | PASS | suites |
| Title record edits and multiple title transactions | PASS | `qa-platform-completion`, `qa-title-operations`, `qa-unified-title-compensation` |
| BMV submission → earning trigger, duplicate 409 | PASS | `qa-earnings`, `qa-unified-title-compensation` |
| Title operations panel, stages, movements, checklist, exceptions, follow-ups, batches, QR, bulk VIN import | PASS | `qa-title-operations` 41/41, `qa-title-operations-upgrade` 35/35, `qa-bulk-vin-import` 40/40 |
| Vehicle create with new free-text `vehicle_location` | FAIL side-effect | VM-006 |
| Vehicle detail/page access for restricted users on unassigned records | FAIL (by design) | VM-003, causes `qa-security-audit` failures |
| Browser add/edit vehicle UI flow | NOT TESTED end-to-end | Fields/route load; API and QA cover creation; full in-browser save not repeated (Create Vehicle form depends on NHTSA decode which was verified live) |

### C. Customers — FAIL (VM-002), PASS direct path

| Test | Result | Evidence |
| --- | --- | --- |
| Create customer via API (admin and restricted) | PASS | `qa-data-visibility` 55/55; restricted user location validation 400/403 |
| Create customer via browser UI (modal → Save Customer → redirect) | PASS | Real Chromium at 390 px: navigated to `/customers/<uuid>`, h1 matched, no 404, screenshot `customer_detail_390.png` |
| Edit customer, archive constraints, search, dealership association | PASS | `qa-data-visibility`, `qa-contacts-timeclock` |
| Duplicate detection (name/phone/email/contact roles), use existing | PASS | `qa-data-visibility`, `qa-contacts-timeclock`; archived/inactive labelled |
| Title transfer auto-creates customer | **FAIL** | Created with NULL location; staff 404 detail/API, 0 search results; admin sees it; duplicate check finds it (VM-002) |
| Deal numbers: add/edit/remove on profile | **FAIL** | Not implemented (VM-008) |
| Customer detail page with linked vehicles/title/transfers/deadlines | PASS | `qa-data-visibility`, `qa-title-deadlines` |

### D. Insurance Total Loss — PASS (smoke); full workflow partly NOT TESTED

| Test | Result | Evidence |
| --- | --- | --- |
| Create intake on existing vehicle/title | PASS | `POST /api/insurance` → 201; earlier invalid disposition → 400 with field error |
| Update settlement/owner-retained disposition/follow-up | PASS | `PATCH /api/insurance/<id>` → 200 |
| Integration without duplicate vehicle/title | PASS | Vehicle count 1, title_records count 1 before/after, title_transactions increase |
| Multiple claims on one vehicle | PASS | Second claim 201; each creates its own transaction record |
| Insurer-acquired path, rejection/correction, proof uploads | NOT TESTED | No dedicated suite; code inspection only |

### E. BMV Document Center — FAIL (VM-004), 113/116

| Test | Result | Evidence |
| --- | --- | --- |
| Templates, states, library, workflow snapshots, vehicle-linked workflows, upload/download | PASS | `qa-bmv-documents` |
| Standalone (no-vehicle) workflow assigned to restricted staff | **FAIL** | Upload 404, completion blocked, not listed (VM-004) |
| File validation/failed upload/size | PASS (validation) / NOT TESTED live (25 MB boundary, Blob failure) | `qa-platform-completion`, `qa-security-audit` with local storage |

### F. BMV Locations — PASS 75/75

Search by city/ZIP/state, dedupe per state/address, picker state filter, deactivation/history: PASS (`qa-bmv-location-directory`).

### G. Employee Center / Time Clock — PASS 47/50 (stale assertions)

Clock in/out, location required, duplicate shift block, break start/end and deductions, manual entries, correction audit, approvals/unapprovals, weekly summary breakdown, dashboard widget presence: PASS. Two UI string assertions + BMV-location status code: VM-011/VM-013.

### H. Earnings & Payroll — PASS

| Test | Result | Evidence |
| --- | --- | --- |
| Hourly earnings from approved time × effective-dated rate | PASS | `qa-earnings`, Scenario 5 |
| Qualifying BMV submission triggers per-title earning; general title completion does not | PASS | `qa-earnings`, `qa-unified-title-compensation` |
| Submitting employee attribution, duplicate submission prevention (409), duplicate earning prevention | PASS | `qa-earnings`, `qa-unified-title-compensation` |
| Multiple qualifying transactions/categories; same VIN multiple legitimate transactions | PASS | `qa-unified-title-compensation`, `qa-title-operations-upgrade` |
| Historical rate/amount snapshots preserved | PASS | `qa-earnings`, `qa-rbac-earnings` |
| Partial payments, multiple payments, allocations across earnings/weeks, outstanding balances | PASS | `qa-earnings`, `qa-employee-payment-allocations` |
| Adjustments, reversal/restore, BMV status rejection flags, reconciliation/report, outbox retry | PASS | `qa-unified-title-compensation` (54/54; `update_bmv_status`/`adjust` suites cover APIs) |
| Compensation privacy (only Master Admin/authorised roles) | PASS | `qa-rbac-earnings` 136/136, probes: staff `/api/earnings/rates` 403, other employee's earnings 403 |
| No customer billing/collections features | PASS | none exist |
| DB duplicate-allocation protection | PASS (guard fires) | Trigger blocks duplicate with 23514 before unique index; suite expects 23505 (VM-009) |

### I. Expenses & Reimbursements — PASS CRUD; FAIL/Blocked reimbursement

Expense create/edit/delete, receipts upload/replace/delete, location scoping, filters, Excel/PDF exports: PASS (`qa-platform-completion`, `qa-bulk-actions`). Employee submission/approval/rejection/reimbursement/partial/multiple/outstanding/weekly-summary integration: **NOT IMPLEMENTED** (VM-005).

### J. Reports & Exports — PASS

Weekly summary snapshots/immutability, location-filtered report history/detail, revision flags, Excel/PDF exports (validated by parsing in `qa-platform-completion`/`qa-earnings`): PASS. Title-operations CSV/tracking sheets and reports API exercised by `qa-title-operations`/`qa-title-operations-upgrade`: PASS.

### K. User Management — PASS for new roles; FAIL legacy compatibility (VM-001)

Create employee (invitation only, no password accepted), role change, location assignment, deactivate/reactivate, reset links, session version bump, escalation guards, last Master Admin protection, activity log, role permission editing (Master only): PASS (`qa-platform-completion`, `qa-rbac-earnings`, `qa-security-audit`). Legacy `role='user'` compatibility: FAIL (VM-001).

### L. Settings & Administration — PASS with blockers

Locations directory, tag rules, bulk actions + Recently Deleted, security console/overview/audit, activity log, system health (overview/history/alerts), roles, insurance config page: pages 200 and APIs 200 for Master Admin; staff gets 403. Email: console/templates UI loads, provider `none` on fresh DB (VM-017, blocked suites).

---

## 4. Controlled Scenario 5 verification (independent)

Script `artifacts/scenario5.mjs` (QA-only). Environment: temp title_processor employee at VIP Cincy, week 2026-12-14..20, effective rate from 2026-11-01.

| Item | Expected | Actual | Result |
| --- | --- | --- | --- |
| Approved shifts | 40 hours (5 × 8h, Mon–Fri) | 40 hours; each shift created 201 and approved 200 | PASS |
| Hourly earnings | $720.00 (40 × $18) | $720 | PASS |
| Qualifying BMV submissions | 2 recorded by the employee | 2 × 201 | PASS |
| Title earnings | $10.00 (2 × $5) | $10 | PASS |
| Total wages earned | $730.00 | $730 | PASS |
| Employee payment | $300 recorded | 201 | PASS |
| Outstanding wages | $430.00 | $430 (weekly summary; dashboard `currentOutstandingBalance` $430) | PASS |
| Submitted expenses | $45 | No employee submission/reimbursement workflow | BLOCKED (VM-005) |
| Approved/reimbursed expenses | $30 | Not representable | BLOCKED (VM-005) |
| Pending expenses | $15 | Not representable | BLOCKED (VM-005) |

Note: the script's per-shift assertion read a field name not returned by the create response (`hours=undefined`); approval responses were 200 and the weekly summary independently confirmed 40 approved hours. This is a script-reporting detail, not an application failure. Wages and reimbursements remained separate (no wage deduction logic exists).

---

## 5. Additional targeted probes

| Probe | Result |
| --- | --- |
| Unauthenticated `GET /api/customers` | 401 |
| Staff `GET /api/admin/users` | 403 |
| Staff `GET /api/earnings/rates?userId=<admin>` | 403 |
| Staff `GET /api/earnings?userId=<admin>` | 403 |
| Staff `GET /api/admin/system-health` | 403 |
| Staff `DELETE /api/admin/users/<admin>` | 403 |
| Master Admin system health / security overview / activity / roles / health history | 200 / 200 / 200 / 200 / 200 |
| Legacy `role='user'` account login + API access | Login 200; vehicles 403; customers 403; timesheet 200 (VM-001) |
| Transfer auto-create customer visibility | Admin sees 1; staff search 0; staff detail 404; duplicate check finds it (VM-002) |
| Insurance create/patch/integration counts | PASS (see D) |
| Live NHTSA VIN decode (`1HGCM82633A004352`) | 200, 15 ms, decoded 2003 Honda Accord EX-V6 |
| `npm audit --omit=dev` | 15 vulnerabilities (7 high, 8 moderate) — VM-010 |
| Browser page sweeps (39 pages desktop, screenshots saved) | All 200; no console errors; no 404; one page overflows (VM-007) |
| Viewport overflow scans (10 widths, up to 40 pages) | No overflow at 320–430; no overflow at 768+ except `/settings/admin/users` (VM-007) |

---

## 6. Not tested / blocked (do not treat as passed)

- Production database record comparison and production migration/backup/restore (BM-03).
- Vercel Blob upload/preview/download/delete and Blob failure behavior (BM-02); local storage path used.
- Real Brevo delivery, webhook verification, retry/diagnostics (BM-01).
- Full interactive UI flows for every module (only login, customer creation, pages/screenshots, mobile nav geometry were driven in a browser; most workflows were exercised through HTTP/API/DB suites).
- Total-loss full lifecycle (insurer-acquired, reject/correct, proof uploads).
- Keyboard navigation/screen-reader audit and real touch devices (BM-004).
- Concurrency/double-click, network interruption, large-file boundary uploads (25 MB), simultaneous edit conflicts.
- 25 MB upload rejection live (code path inspected; smaller-file validation tested).
