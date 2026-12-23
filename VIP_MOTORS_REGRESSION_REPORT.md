# VIP Motors — Regression Report (Baseline Audit 2026-12-18)

Audit-only. **No fixes were implemented, so no defect is marked FIXED AND VERIFIED.** This report lists what must be re-tested for each finding, which existing checks are stale and need alignment, and the regression commands to run after remediation on a clean isolated QA database.

---

## 1. Regression baseline to preserve

These behaviours passed in the baseline and must keep passing after any change:

| Area | Baseline evidence |
| --- | --- |
| Migrations 001–053 on empty DB | PASS |
| `tsc --noEmit`, `next build`, `test:file-headers` (4/4) | PASS |
| Direct customer create/edit/archive/search/duplicates (`qa-data-visibility` 55/55) | PASS |
| Auth, sessions, reset/invite, 2FA, CSRF, rate limits (`qa-security-audit`, `qa-rbac-earnings`) | PASS (apart from fixture failures listed below) |
| RBAC lifecycle, privacy, role permissions (`qa-rbac-earnings` 136/136, `qa-platform-completion` 101/101) | PASS |
| Title operations, upgrades, bulk VIN import (`41/41`, `35/35`, `40/40`) | PASS |
| Unified title compensation, earnings, allocation (`54/54`, `90/91`*, `28/28`) | PASS |
| Bulk actions + Recently Deleted (`118/118`) | PASS |
| Transfers/deadlines (`qa-date-audit` 20/20, `qa-title-deadlines` 79/80*), BMV locations 75/75 | PASS |
| Customer list/vehicle list visibility with assigned locations and returned counts | PASS |
| Weekly summary snapshots, exports, location filtering | PASS |
| Local file upload/preview/download/delete and no-rollback on email failure | PASS |

\* Single failing check in each suite is test drift, not a functional regression (see section 3).

---

## 2. Regression tests required per finding

| Finding | Required regression test(s) | Suites/areas to rerun |
| --- | --- | --- |
| **VM-001** legacy staff lockout | Seed a pre-migration DB with `role='user'`, `role_key NULL`; run migrations; verify the account maps to the approved role key, signs in, and receives 200 on vehicles/customers/titles/transfers/own timesheet while admin endpoints stay 403; verify an explicit new `employee` account still gets least privilege | `qa-rbac-earnings`, `qa-security-audit`, new migration-upgrade test |
| **VM-002** transfer auto-create unassigned customer | As restricted staff, create a transfer with a new customer name; assert returned customer has the transfer/vehicle `dealership_location_id`, detail page 200, API 200, list/search includes it, duplicate check agrees. Assert no customer row is created with NULL location by this path. As restricted staff, unassignable location must yield validation error, not silent save | `qa-data-visibility`, `qa-contacts-timeclock`, `qa-title-deadlines`, `qa-bmv-documents` |
| **VM-003** NULL-location records hidden | Seed records with exact location, alias, and blank location; assert visibility with and without location filters for restricted and all-location users; if an “Unassigned review” rule is added, test it. Backfill (when approved) must be idempotent and reported | `qa-location-filter`, `qa-security-audit`, `qa-data-visibility` |
| **VM-004** standalone BMV workflow 404 | Admin starts a vehicle-less workflow for a restricted assignee; assignee uploads requirement document, advances to completed, sees it in lists; unrelated restricted user still gets 404/403 | `qa-bmv-documents` (Kentucky standalone checks) |
| **VM-005** reimbursements | If implemented: submit → pending → approve/reject → partial reimbursement → second reimbursement → outstanding 0; multiple payments per expense; weekly summary totals; audit rows; wages unaffected. If descoped: record owner decision and update requirement docs | New reimbursement suite; `qa-platform-completion`; Scenario 5 |
| **VM-006** `ensureLocation` | Creating a vehicle/title transaction with a new location name creates a non-dealership location; dealership selector/filters exclude it; clock-in rejects it; admin can promote it explicitly | `qa-title-operations`, `qa-bulk-actions`, `qa-contacts-timeclock` |
| **VM-007** users table overflow | Automated overflow check on `/settings/admin/users` at 768/1024/1280/1440: `scrollWidth <= innerWidth+1`; all columns reachable via internal scroll or cards | Visual/Playwright check; page load |
| **VM-008** customer deal numbers | Add two deals to a customer without vehicles, edit one, remove one; profile/search update; audit entries; vehicle-linked deals unaffected; location scope enforced | `qa-contacts-timeclock`, `qa-data-visibility` |
| **VM-009** QA suite drift | Fresh DB + migrate + bootstrap → all suites pass without manual pre-seeding; each fixed finding above has its own check; no assertion weakened to hide failures | All `scripts/qa-*.mjs` |
| **VM-010** dependencies | `npm audit --omit=dev` reviewed; build, typecheck, Excel/PDF exports, upload/download, Blob tests pass after upgrades | `qa-platform-completion`, `qa-earnings`, `qa-bulk-actions` |
| **VM-011** clock-in status | Non-dealership location → 400; valid dealership not assigned → 403; invalid id → 400 | `qa-contacts-timeclock` |
| **VM-012** deadline wording | Dashboard shows approved label and missing-expiration indicator for a fixture without target date | `qa-title-deadlines` |
| **VM-013** time clock hooks | Stable test hooks/aria labels on `QuickClock`/timesheet; touch targets ≥44 px | `qa-contacts-timeclock` |
| **VM-014** pending disposition | Create/update insurance record with “pending disposition”; UI and API accept and display it | New insurance suite |
| **VM-015** duplicate admin routes | Canonical routes reachable by permitted roles; aliases redirect; unauthorized roles blocked | `qa-security-audit`, `qa-rbac-earnings` |
| **VM-016** rate limits | Exceeding limits returns 429 on newly protected endpoints; normal workflows unaffected | New API limit checks |
| **VM-017** email provider | `EMAIL_PROVIDER=console` suite passes; Brevo mock/provider diagnostics pass; one controlled staging delivery logged | `qa-insurance-email-health`, `qa-brevo-provider` |

---

## 3. Existing checks that failed in baseline and their classification

| Suite | Failed checks | Classification | Recommended action |
| --- | --- | --- | --- |
| `qa-security-audit` (7) | HTML upload rejected 400; PDF upload 201; file download 200; response headers/MIME; manager download; admin delete (all cascade from no attachment) | Stale fixture: script inserts a vehicle via SQL with text location only; restricted staff is correctly denied by location scope (VM-003 design) | Update fixture to set `dealership_location_id` (and keep a separate explicit test for the unassigned-record policy) |
| `qa-contacts-timeclock` (3) | BMV location clock-in status; dashboard `CLOCK IN` string; timesheet `min-h-[64px]` class | VM-011 (code status choice) + VM-013 (test coupling) | Agree 400/403 contract; add stable test hooks |
| `qa-title-deadlines` (1) | Dashboard label/“Missing Tag Expiration” | VM-012 copy drift | Align copy or test |
| `qa-earnings` (1) | Duplicate allocation SQLSTATE expected 23505, trigger raises 23514 | Stale expectation; duplicate is blocked | Update test to accept either unique or limit-trigger block, or reorder trigger/constraint |
| `qa-bmv-documents` (3) | Kentucky standalone document upload 404; workflow completion 404/409; completed workflows list missing | **Real defect VM-004** | Fix workflow location and rerun suite |
| `qa-location-filter` (4) | Vehicle/customer detail 404 expectations for admin; customer profile cross-location hiding; historical transaction location filter | Stale expectations after per-user assigned-location design replaced global-filter-gated detail pages | Update tests to assert assigned-location scope for restricted users and document new admin detail behaviour |
| `qa-insurance-email-health` (blocked) | Provider expected `console`, got `none` | Environment blocker (BM-01) | Run with `EMAIL_PROVIDER=console` in QA |
| `qa-brevo-provider` (blocked) | Real Brevo key validation returned “Invalid API Key” instead of simulated responses | Environment blocker (BM-01) | Run against mock `BREVO_API_BASE_URL` or approved test key |
| `qa-bulk-actions` initial run (1) | Staff clock-in 403 at auto-picked “Auction” dealership | Caused by VM-006 fixture pollution | Fixed test pollution by demoting `Auction`; VM-006 fix prevents recurrence |

---

## 4. Clean regression command sequence (after remediation, isolated QA only)

1. Create empty QA database; run `npm run db:migrate` (expect all migrations apply cleanly, including new migrations).
2. Optionally seed a legacy `role='user'` account before the RBAC migration range to verify VM-001 upgrade behavior.
3. Take a `pg_dump` backup of the QA database before running suites.
4. Bootstrap QA users/locations/BMV office using the new shared bootstrap (VM-009) or documented fixtures.
5. Run `npm run typecheck`, `npm run test:file-headers`, `npm run build`.
6. Start the production build with QA env (`BASE_URL`, `APP_URL` matching the test origin, `LOCAL_FILE_STORAGE_DIR` or non-production Blob token, `EMAIL_PROVIDER=console` for email tests).
7. Run every suite in `scripts/qa-*.mjs` and report PASS/FAIL/BLOCKED counts. **Do not mark any untested item as passed.**
8. Run the targeted regressions in section 2, plus the fresh-DB bootstrap check.
9. Compare before/after record counts and snapshots; verify no unexpected deletions.
10. Only then request re-audit / final readiness review.

---

## 5. Regression risk notes for remediation

- Changing customer creation/transfer location logic touches `customers`, `contacts`, `customer_transfers`, `customer_vehicles`, `deals`, `title_transactions` flows; re-run `qa-data-visibility`, `qa-contacts-timeclock`, `qa-title-deadlines`, `qa-platform-completion`.
- Adding a legacy role mapping changes authorization for existing users; re-run `qa-rbac-earnings` and `qa-security-audit`, and confirm no admin escalation.
- Changing BMV workflow location derivation touches workflow listing, document upload, completion and customer-profile workflow lists; re-run `qa-bmv-documents`, `qa-bmv-location-directory`.
- Changing `ensureLocation` affects vehicle creation, title transactions, bulk VIN import and clock-in validation; re-run `qa-title-operations`, `qa-bulk-vin-import`, `qa-bulk-actions`, `qa-contacts-timeclock`.
- Adding reimbursement functionality must not alter wage calculations or existing expense totals; re-run `qa-earnings`, Scenario 5, `qa-platform-completion`.
