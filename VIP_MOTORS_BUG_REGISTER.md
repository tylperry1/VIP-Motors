# VIP Motors — Bug Register (Baseline Audit 2026-12-18)

Audit-only output. No fixes were applied. Every entry includes ID, module, severity, description, reproduction steps, expected behavior, actual behavior, root cause (where established), recommended correction, and required regression test.

Severity key: **CRITICAL** = data loss, security exposure, or major system failure. **HIGH** = major business workflow broken or significant incorrect behavior. **MEDIUM** = partial functionality failure or substantial usability problem. **LOW** = minor visual, cosmetic, or usability issue.

Status key for this audit: all items are **OPEN** unless noted. No item is marked FIXED AND VERIFIED.

---

## VM-001 — Legacy staff accounts lose operational access after RBAC migrations

- **Severity:** CRITICAL
- **Module:** Auth / User Management / RBAC
- **Status:** OPEN
- **Description:** Any pre-existing account with `users.role = 'user'` (the default in `db/migrations/001_init.sql`) and `role_key = NULL` resolves to an effective role named `user` that has no row in `roles` and therefore no `role_permissions`. Migrations 035–041 only grant permissions to the `employee` role (plus self-service grants that target a nonexistent `user` role). Such accounts keep self-service timesheets but lose vehicles, titles, customers, transfers, BMV, documents, expenses beyond self, etc.
- **Reproduction steps:**
  1. On a migrated QA database (001–053), insert a user with `role = 'user'`, `role_key = NULL`, active, assigned to a dealership.
  2. Sign in via `POST /api/auth/login` → 200.
  3. Call `GET /api/vehicles` → **403**; `GET /api/customers` → **403**; `GET /api/timesheet` → 200; page `/vehicles` → 200 (renders with permission-blocked content/errors).
- **Expected behavior:** An existing staff account retains the operational access it had before RBAC (vehicles, titles, customers, transfers, etc., within its dealership locations), consistent with the documented role model.
- **Actual behavior:** 403 on core APIs; effectively locked out of the business modules until an administrator manually changes its role.
- **Root cause:** `037_user_role_key.sql` backfills `role_key = role` only when a matching `roles` row exists; no `user` role row exists (035 seeds `employee`). `lib/access.ts` looks up permissions by effective role key, so `user` yields an empty set (only `IMPLICIT_SELF_PERMISSIONS` are added). `041_self_service_permissions.sql` references `r.key IN (..., 'user', ...)`, which silently matches nothing.
- **Recommended correction:** Data migration that maps legacy `users.role = 'user'` accounts to a real role key chosen by the business (recommended default: `title_processor` for operational staff, or `employee` for clock-only staff), after a read-only production count/listing for owner review. Alternatively insert a `user` role row and baseline grants matching the pre-RBAC staff permissions, and keep `role_key` consistent. Never silently elevate to admin/master. Add an upgrade test with a pre-existing `user` account.
- **Required regression test:** Migrate a database seeded with a legacy `role='user'` account; assert login works and authorized endpoints (vehicles, customers, titles, transfers, own timesheet) return 200 while admin endpoints remain 403; assert `role_key` is non-null and matches the approved mapping.

---

## VM-002 — Customers auto-created by title transfers are saved unassigned and hidden (404 / disappearing / duplicate mismatch)

- **Severity:** CRITICAL
- **Module:** Customers / Customer Title Transfers / Data Integrity
- **Status:** OPEN
- **Description:** Creating a customer title transfer with a typed customer name (no `customer_id`) calls `findOrCreateCustomer`, which inserts the customer without `dealership_location_id` or `dealership_location` (and its contact without a location). The transfer itself receives the selected dealership location. The new customer is therefore “Unassigned”: restricted staff get a 404 on the detail page and API, it never appears in their list/search, yet duplicate detection (which searches customers/contacts independently) still finds it. Admin users see it normally. This reproduces the reported symptoms: customer 404, disappearing customers, and duplicate detection recognising records that are not visible.
- **Reproduction steps (QA stack):**
  1. As a restricted staff user assigned to VIP Motors IN (`title_processor` with location assignment), create a transfer via `POST /api/transfers` with `vehicle_id` (a vehicle in scope), `customer_name: "Auto Transfer Customer <suffix>"`, `customer_phone`, `purchase_state: "OH"`, `purchase_date`, `tag_confirmed: true`, `actual_expiration_date`, `dealership_location: "VIP Motors IN"`. Response: 201 with `transfer.customer_id`.
  2. Inspect `customers` row: `dealership_location_id = NULL`, `dealership_location = NULL`.
  3. As the same staff user: `GET /customers/<id>` → **404**; `GET /api/customers/<id>` → **404**; `GET /api/customers?search=<name>` → **0 results**.
  4. As Master Admin: `GET /api/customers?search=<name>` → **1 result**.
  5. As the staff user: `GET /api/customers/check-duplicates?name=<name>` → returns that hidden customer.
- **Expected behavior:** The customer created during a transfer inherits the transfer's / vehicle's dealership location, is immediately visible to staff in that location, opens on its detail page without 404, and duplicate detection and search visibility agree. Alternatively, if a customer cannot be located, creation should fail with a clear validation error rather than silently saving an invisible record.
- **Actual behavior:** Saved with NULL location; 404 for restricted staff; hidden from their searches; duplicate checker still finds it.
- **Root cause:** `lib/customers.ts` → `findOrCreateCustomer()` inserts into `customers` without location columns; `lib/transfers.ts` → `prepareLinks()` calls it without passing the vehicle/transfer dealership location. `lib/record-scope.ts` / `lib/location-filter.ts` exclude NULL-location rows for restricted users, and the customer detail page calls `notFound()` when the record is outside scope.
- **Recommended correction:** Resolve the location (`values.dealership_location_id ?? vehicle.dealership_location_id`) before creating the customer and write `dealership_location_id` and `dealership_location` (and the contact's location) inside the same transaction; validate that the location is within the actor's allowed scope. Add a one-time audited backfill for existing auto-created customers where the location can be derived from linked transfers/vehicles, with owner approval.
- **Required regression test:** As a restricted staff user, create a transfer with a new customer name; assert the returned `customer_id` has the transfer's location, `GET /customers/<id>` = 200, list/search includes it, duplicate check and search agree. Repeat for an existing customer (no duplicate creation). Add a test asserting no customer with NULL location is created by transfer submission.

---

## VM-003 — NULL-location records are hidden from filtered lists and 404 for restricted users; backfill matches exact names only

- **Severity:** HIGH
- **Module:** Data Integrity / Location Scope (Vehicles, Customers, Transfers, Expenses, Title Transactions)
- **Status:** OPEN
- **Description:** Location scope treats any record with `dealership_location_id IS NULL` as “Unassigned”. Restricted users never see Unassigned records (by design of the completion pass), and any list filtered to a specific location hides them. Migrations 017/019 backfill `dealership_location_id` only when the stored text exactly (case-insensitively, trimmed) matches a `locations` row. Legacy rows with renamed/typo/abbreviated location text stay NULL and effectively disappear under the new UI. This is the most likely shared root cause for historical “vehicles/customers disappeared” reports after the location-scope release, in addition to VM-002.
- **Reproduction steps:**
  1. Insert a vehicle/customer with legacy text `dealership_location = 'VIP Motors - IN'` (or any text not exactly equal to a directory name) and `dealership_location_id = NULL` (this is the state produced when the backfill cannot match).
  2. View the Vehicles/Customers list as a restricted user assigned to VIP Motors IN → record is absent.
  3. Open the detail page/API as that user → 404.
  4. (Observed in suite failures) `qa-security-audit` creates a vehicle via direct SQL with text location only; restricted staff uploads to it return 403 “You do not have access to this record.”
- **Expected behavior:** Historical records remain visible to their dealership's staff and administrators, or are surfaced in an explicit Unassigned/review queue with counts and a remediation action, instead of silently vanishing.
- **Actual behavior:** Records with NULL `dealership_location_id` are excluded from location filters and inaccessible to restricted users; only all-location users see them.
- **Root cause:** Strict scope clause on `dealership_location_id`; exact-match backfill; no UI warning that a location-filtered view hides unassigned history; auto-created products (VM-002) and free-text `ensureLocation` produce more NULL/location anomalies.
- **Recommended correction:** Run a read-only production audit query (below) to size the problem. For records whose text matches a dealer alias, inside the approved mapping. For remaining NULL records, either (a) allow restricted users to view records where they are the creator/assignee (explicit rule), or (b) provide an administrator “Unassigned review” queue with bulk assign, or (c) at minimum show a clear banner/count in filtered views and search. Do not auto-assign ambiguous history without owner approval.
- **Diagnostic SQL (read-only):**
  ```sql
  SELECT 'vehicles' AS table_name, count(*) FILTER (WHERE dealership_location_id IS NULL) AS null_location,
         count(*) FILTER (WHERE dealership_location_id IS NULL AND COALESCE(btrim(dealership_location),'') <> '') AS text_only
    FROM vehicles WHERE deleted_at IS NULL
  UNION ALL
  SELECT 'customers', count(*) FILTER (WHERE dealership_location_id IS NULL),
         count(*) FILTER (WHERE dealership_location_id IS NULL AND COALESCE(btrim(dealership_location),'') <> '') FROM customers WHERE archived_at IS NULL;
  ```
- **Required regression test:** Seed records with exact, alias and blank locations; as restricted staff assert list visibility rules and 404 behavior are intentional and covered; as admin/Unassigned view assert records remain reachable and countable. Backfill script (when approved) must be idempotent and reported.

---

## VM-004 — Standalone BMV workflows without a vehicle are 404 for restricted staff

- **Severity:** HIGH
- **Module:** BMV Document Center
- **Status:** OPEN
- **Description:** An administrator can start a standalone BMV workflow without a vehicle and assign it to a restricted staff member. Because the workflow has no vehicle/office-derived `dealership_location_id`, the restricted staff member receives 404 when uploading a requirement document or viewing the workflow, even though `assigned_user_id` is that user.
- **Reproduction steps:**
  1. As Master Admin, the workflow automation in `qa-bmv-documents` starts a KY standalone workflow (`vehicle_id` absent, `assigned_user_id` = restricted staff).
  2. Observe admin-created workflow detail has `vehicle_id = null`, `dealership_location_id = null`.
  3. As the assigned staff member, `POST /api/bmv/workflows/<id>/requirements/<req>/documents` → **404**.
  4. Workflow completion steps return 404/409 and the completed workflow is absent from the staff member's workflow list.
- **Expected behavior:** A workflow assigned to a staff member is accessible to that assignee (and to staff with location access to its BMV office/creator location) for document upload and status changes; location scope must not make an explicitly assigned work item vanish.
- **Actual behavior:** 404 for the assignee; `qa-bmv-documents` 113/116 with these three failures.
- **Root cause:** `assertRecordLocation(..., "bmv_workflow")` scopes on `bmv_workflows.dealership_location_id`; standalone workflows created without a location stay NULL and are excluded for non-all-location users. The creation path does not derive a dealership location from the creator, BMV office, or assignee.
- **Recommended correction:** Set `dealership_location_id` on workflow creation (from an explicitly chosen dealership location, else the BMV office's mapped dealership/creator's primary dealership, else the assignee's single location), validated against the creator's scope. Additionally allow the `assigned_user_id` to access their workflow within permission checks. Add migration/backfill for existing standalone workflows.
- **Required regression test:** Admin starts a workflow without a vehicle for a restricted assignee at a dealership; assert the assignee can list it, upload documents, advance status to completion, and that an unrelated restricted user still gets 404/403.

---

## VM-005 — Employee expense reimbursement workflow is not implemented

- **Severity:** HIGH
- **Module:** Expenses & Reimbursements
- **Status:** OPEN / NEEDS DECISION
- **Description:** `db/migrations/007_title_tracking_expenses.sql` added `reimbursement_status` and `reimbursement_date` to `expenses`, but a repository-wide search finds **no application code** reading or writing any reimbursement field. Expenses are general dealership expenses with amount, payment method, category, vehicle/dealer/customer links and receipts. There is no employee-submitted expense flow, no approval/rejection state, no partial/multiple reimbursement payments, no outstanding reimbursement balance, and no weekly-summary or report integration for reimbursements.
- **Reproduction steps:**
  1. Open `/expenses` or `/expenses/new`; only general expense fields appear.
  2. Inspect `lib/expenses.ts`, `app/api/expenses/*`, components — no employee/reimbursement fields or actions.
  3. Scenario 5 request: submit three employee expenses of $45 total ($30 approved/reimbursed, $15 pending) — there is no state or endpoint to represent “pending” or “reimbursed”, partial reimbursement, or reimbursement payments.
- **Expected behavior:** Per the specification, employees can submit expenses with receipts; authorized users approve/reject; reimbursements can be partial and multiple; outstanding balances are visible and appear in weekly summaries/reports; reimbursements remain separate from wages.
- **Actual behavior:** Only general expense CRUD + receipts + filters + exports exist. Expenses are not linked to an employee beyond `created_by` (never exposed as reimbursement), and are not included in weekly summaries.
- **Root cause:** Feature not built in the current codebase (columns unused).
- **Recommended correction:** Owner decision required: either (a) implement an additive reimbursement module (status workflow, reimbursement payment records with allocations, outstanding calculations, weekly summary/report integration, permissions, audits, migrations), preserving the existing expenses table; or (b) formally descope reimbursements from the platform and update the requirement/roadmap. Do not deduct expenses from wages.
- **Required regression test:** Once implemented: submit → pending → approve/reject → partial reimbursement → second reimbursement → outstanding balance 0; multiple payments against one expense; unchanged wages; role permissions; audit rows; weekly summary figures; Scenario 5 expense numbers ($45/$30/$15) reproduce.

---

## VM-006 — Free-text location names are auto-created as dealership locations

- **Severity:** MEDIUM
- **Module:** Locations / Vehicles & Titles
- **Status:** OPEN
- **Description:** `ensureLocation()` (`lib/locations.ts`) inserts unknown location names into the central `locations` table using only `INSERT INTO locations (name)`. Migration 024 set `is_dealership boolean NOT NULL DEFAULT true`, so any typed vehicle/title location such as “Auction”, “Copart” or a dealer name becomes a selectable **dealership** location for global filters, vehicle/customer forms, user assignments and clock-in validation.
- **Reproduction steps:**
  1. Create a vehicle with `vehicle_location: "Auction"` (as `qa-title-operations` does) or record a title transaction with a new free-text location.
  2. Query `SELECT name, is_dealership FROM locations WHERE name = 'Auction'` → row present with `is_dealership = true`.
  3. Run `qa-bulk-actions`: it picks the first active dealership ordered by name, gets “Auction”, and the staff clock-in test fails with 403 until the flag is corrected.
- **Expected behavior:** Auto-created locations used as vehicle/title custody locations should not be classified as dealership locations unless an administrator explicitly marks them; the dealership selector should show only true dealerships.
- **Actual behavior:** Every new name is silently a dealership.
- **Root cause:** Default column value `true` and `ensureLocation` not setting `is_dealership = false` for auto-created rows.
- **Recommended correction:** In `ensureLocation`, insert with `is_dealership = false` (or classify against a known alias list), and let administrators promote a location to dealership in Settings → Locations. Provide a read-only audit query to list auto-created locations currently flagged as dealerships for review. Preserve historical references.
- **Required regression test:** Creating a vehicle/title transaction with a new location name adds a non-dealership location; dealership selector/location-filter excludes it; clock-in still rejects it; administrator can explicitly promote it.

---

## VM-007 — Users & Permissions page overflows horizontally at tablet/laptop widths

- **Severity:** MEDIUM
- **Module:** User Management UI (responsive/visual)
- **Status:** OPEN
- **Description:** `/settings/admin/users` exceeds the viewport width at 768 px (by 369 px), 1024 px (by 369 px) and 1280 px (by 113 px). The 1120 px-min-width employee table inside `overflow-x-auto` expands the page because ancestor containers lack a min-width constraint; the right-side columns (role, status, actions) are clipped outside the visible frame. At 390 px and 1440 px the layout is fine.
- **Reproduction steps:**
  1. Sign in as Master Admin.
  2. Open `/settings/admin/users` at viewport widths 768, 1024 and 1280.
  3. Measure `document.documentElement.scrollWidth > window.innerWidth` (results: 1137 vs 768; 1137 vs 1024; 1137 vs 1280) and observe clipped “Role” column/toolbar; screenshot evidence `artifacts/audit-evidence/mobile/users_768.png`, `users_1024.png`.
- **Expected behavior:** No horizontal page scrolling; wide data tables scroll inside their own container or switch to the mobile card list at tablet widths.
- **Actual behavior:** Whole page scrolls horizontally; table is cut off at the right edge.
- **Root cause:** `components/admin/users/UsersPermissionsConsole.tsx` desktop table wrapper (`hidden overflow-x-auto md:block`) with `table min-w-[1120px]`; parent flex/grid item lacks `min-w-0`, so the wrapper cannot shrink and the min-width propagates to the page. The mobile card list only shows below `md`.
- **Recommended correction:** Add `min-w-0` to the flex/grid ancestors and constrain the card/section width (`w-full max-w-full`), and/or raise the `hidden md:block` breakpoint to `lg`/`xl` so the card list is used on tablet widths. Verify no other wide table leaks (the other tested pages did not overflow).
- **Required regression test:** Automated viewport overflow check for `/settings/admin/users` at 768, 1024, 1280, 1440 asserting `scrollWidth <= innerWidth + 1` and that all table columns are reachable via the container's horizontal scroll or cards.

---

## VM-008 — Customer deal numbers cannot be added, edited, or removed on the customer profile

- **Severity:** MEDIUM
- **Module:** Customers / Deals
- **Status:** OPEN
- **Description:** Deal numbers are a property of `vehicles`/`deals`. `syncDealForVehicle` creates or updates a deal row from a vehicle's deal number, customer and location. The customer profile only lists deals; there is no UI or API (`/api/deals` is GET-only) to add a standalone deal number to a customer, edit it, or remove it. Multiple deal numbers per customer exist only by creating multiple vehicles. Clearing a vehicle's deal number detaches the deal from the vehicle (`vehicle_id = NULL`) but leaves the old deal row attached to the customer.
- **Reproduction steps:**
  1. Open a customer profile `/customers/<id>`; the Deals sections are read-only lists.
  2. Inspect `app/api/deals/route.ts` → only `export async function GET`.
  3. Try to edit/remove a deal number from the customer profile — no control exists.
- **Expected behavior (per specification):** Deal numbers remain a simple customer-profile feature: add a deal number, have multiple deal numbers per customer, edit and remove them, with history preserved and no separate deal-management system.
- **Actual behavior:** Read-only derived list; management only via vehicle forms.
- **Root cause:** Feature scope: only vehicle-synced deals were implemented; no customer-level deal endpoints/UI.
- **Recommended correction:** Add minimal authenticated endpoints/actions on the customer profile to add/edit/remove a deal number (audited customer activity; location-scoped; no vehicle required), while keeping existing vehicle-synced deals. Removing a deal should be soft/audited or detached rather than hard-deleted where history exists. Do not build a separate deal-management module.
- **Required regression test:** Add two deal numbers to a customer without vehicles, edit one, remove one; assert profile and search reflect changes, audit entries exist, vehicle-linked deals are unaffected, and restricted users cannot manage customers outside scope.

---

## VM-009 — QA scripts have stale assertions and undocumented fixture prerequisites

- **Severity:** MEDIUM
- **Module:** QA Tooling
- **Status:** OPEN
- **Description:** Several existing QA suites fail on a clean, fully migrated QA database for reasons unrelated to application defects, or abort because fixtures are missing. Root cause is partly documented in the roadmap (P2-05). Details in `VIP_MOTORS_FUNCTIONAL_TESTS.md`. Examples: scripts expect seeded BMV offices, `staff2@vipmotors.test`, a submitted weekly revision; `qa-security-audit` uploads a vehicle created via raw SQL without `dealership_location_id` and expects a restricted staff user to access it (conflicts with the location-scope design); `qa-location-filter` expects the global location filter to 404 detail pages for an all-locations admin (design changed to per-user assigned locations); `qa-contacts-timeclock` and `qa-title-deadlines` assert exact UI strings/classes that differ; `qa-earnings` expects SQLSTATE 23505 for duplicate allocation while the trigger correctly blocks earlier with 23514.
- **Reproduction steps:** Run each suite against a freshly migrated QA database with only `qa@vipmotors.test`, `manager@vipmotors.test`, `staff@vipmotors.test`; observe setup aborts and assertion failures listed in the functional test report.
- **Expected behavior:** Each QA suite is deterministic and self-seeding on a clean migrated QA database, or documents its prerequisites and skips cleanly; assertions match current intended behavior.
- **Actual behavior:** 15 checks fail due to stale expectations/fixtures; 2 suites abort at setup; some fixtures leak (the `Auction` location created by title-operations QA exposed VM-006).
- **Root cause:** Suites were written against earlier role models, UI copy, and scope semantics; they insert fixtures directly instead of using application setup paths; no shared fixture bootstrap.
- **Recommended correction:** Add a shared QA bootstrap that creates documented baseline users/locations/BMV offices and cleans up synthetic fixture rows; update stale assertions to current intended behavior (or change the application if the new behavior is judged wrong); run suites from a clean database in CI. Do not weaken security/data assertions to get green results.
- **Required regression test:** Fresh QA database + `npm run db:migrate` + bootstrap + all suites pass, with no manual pre-seeding; each fixed defect in this register gains a dedicated assertion.

---

## VM-010 — Production dependency vulnerabilities (npm audit)

- **Severity:** MEDIUM
- **Module:** Security / Dependencies
- **Status:** OPEN
- **Description:** `npm audit --omit=dev` reports 15 vulnerabilities (7 high, 8 moderate) in the installed production tree, including: `@vercel/blob` → `@vercel/oidc` (high), `@vercel/cli-config` → `zod` (high), `exceljs` → `unzipper` (Zip Slip, high) / `archiver` / `uuid`, `postcss` via `next` (high; XSS/arbitrary file read advisories), `fflate` (moderate; infinite loop on malformed ZIP64), `glob`, `rimraf`. Most are transitive through `exceljs` (used to write exports) and `@vercel/blob`.
- **Reproduction steps:** Run `npm audit --omit=dev` in the repository root.
- **Expected behavior:** No known high/critical advisories in shipped dependencies, or documented accepted risk with compensating controls.
- **Actual behavior:** 15 production advisories remain.
- **Root cause:** Pinned older transitive versions (`package-lock.json`).
- **Recommended correction:** Review advisories against actual usage (the app writes XLSX/PDF rather than parsing uploaded archives; uploaded XLSX files are stored as attachments, not unzipped by the app). Plan controlled dependency updates (e.g. newer `exceljs`/`@vercel/blob`/`next` patch line as compatible) with build + export tests; avoid blanket `audit fix --force` on a production app. Re-run `npm audit` after remediation.
- **Required regression test:** `npm audit --omit=dev` clean or risk-documented; `tsc`, build, export suites, upload/download and Blob tests pass after upgrades.

---

## VM-011 — Clock-in at a non-dealership returns 403 instead of 400

- **Severity:** LOW
- **Module:** Time Clock API
- **Status:** OPEN
- **Description:** Posting `clock_in` with the BMV location returns 403 `"You can only clock in at a dealership location assigned to you."` while `qa-contacts-timeclock` expects 400 for an invalid/non-dealership location (assignment errors are 403).
- **Reproduction steps:** As an employee assigned to a dealership, `POST /api/timesheet/clock {action:"in", location_id:<BMV location id>}` → 403.
- **Expected behavior:** 400 for a location type that cannot be used for time tracking; 403 for a location outside the user's assigned set (or documented consistent code used by tests).
- **Actual behavior:** 403 for both cases.
- **Root cause:** Single message/status branch in `app/api/timesheet/clock/route.ts` handles both “not a dealership” and “not assigned”.
- **Recommended correction:** Split the validation: non-dealership/inactive → 400 with a field error; valid dealership not assigned → 403. Update the QA expectation only if the owner prefers the combined rule.
- **Required regression test:** Clock-in with BMV/non-dealership → 400; clock-in with another dealership not assigned → 403; unassigned/invalid id → 400.

---

## VM-012 — Dashboard deadline summary wording differs from documented/tested labels

- **Severity:** LOW
- **Module:** Dashboard
- **Status:** OPEN
- **Description:** The dashboard renders `Waiting on customer: N` (lowercase c) rather than the `Waiting on Customer` label asserted by `qa-title-deadlines`; `Missing Tag Expiration` appears on the dashboard only when an upcoming record lacks a target date, so it was absent in that test run.
- **Reproduction steps:** Open `/dashboard` as admin with active deadline records; search HTML for the two strings.
- **Expected behavior:** A single consistent card/badge label used across dashboard, deadline cards and tests; missing-expiration indicator shown whenever a record has no verified expiration.
- **Actual behavior:** Wording differs; test fails 1/80.
- **Root cause:** Copy drift between `app/(app)/dashboard/page.tsx` (compact summary line) and `components/DeadlineRecordCard.tsx`/tests.
- **Recommended correction:** Align wording with the documented label (or update the test and docs together); verify the count logic for “Missing Tag Expiration” on the dashboard.
- **Required regression test:** Dashboard test asserts the approved wording and the presence of a missing-expiration indicator for a fixture without a target date.

---

## VM-013 — Time clock UI string/class drift from QA assertions

- **Severity:** LOW
- **Module:** Time Clock UI
- **Status:** OPEN
- **Description:** `qa-contacts-timeclock` looks for the literal `CLOCK IN` button text and `min-h-[64px]` on `/timesheet`; current UI uses `Clock In` (visually uppercased or normal) and 44 px+ touch targets without that exact class. Layout/touch targets are still ≥44 px.
- **Reproduction steps:** Render `/dashboard` and `/timesheet` as staff; inspect HTML text/classes.
- **Expected behavior:** Tests assert stable, meaningful attributes (e.g. `data-testid`, aria-label) rather than CSS utility strings.
- **Actual behavior:** 2 test assertions fail although the controls exist and are usable.
- **Root cause:** Test coupling to presentation strings/classes.
- **Recommended correction:** Add stable test hooks (data attributes/aria-labels) to `QuickClock` and `TimesheetClient`; update assertions. Optionally standardise capitalisation.
- **Required regression test:** Clock widget assertions use stable hooks and pass on `/dashboard` and `/timesheet`; touch target sizes ≥44 px retained.

---

## VM-014 — No explicit “Pending disposition” option in insurance

- **Severity:** LOW
- **Module:** Insurance Total Loss
- **Status:** OPEN
- **Description:** `INSURANCE_VEHICLE_DISPOSITIONS` offers owner_retains, insurer_acquires, salvage_yard, repair, other. The requirement lists “Pending disposition”. A user must leave disposition blank; passing `"pending"` is rejected 400.
- **Reproduction steps:** `POST /api/insurance` with `vehicle_disposition: "pending"` → 400 “Select a valid vehicle disposition.”
- **Expected behavior:** A clear “Pending / not yet determined” state is selectable, or the field is documented as optional with blank = pending.
- **Actual behavior:** Blank only; “pending” rejected.
- **Root cause:** Enum design.
- **Recommended correction:** Add a `pending` option (or label the empty choice “Pending disposition”) in constants, DB constraint if any, and UI; keep API tolerant.
- **Required regression test:** Creating and updating an insurance record with pending disposition works and displays correctly.

---

## VM-015 — Duplicate administration routes for the same screens

- **Severity:** LOW
- **Module:** Settings & Administration / Navigation
- **Status:** OPEN
- **Description:** Email templates are reachable at `/admin/email` and `/settings/admin/email`; system health and security also appear under multiple admin paths (`/admin/security`, `/settings/admin/system-health`, `/settings/admin/insurance`), and there are two user-management surfaces (`/settings/admin` legacy `UsersManager` and `/settings/admin/users` console). This creates confusing navigation and maintenance drift.
- **Reproduction steps:** Inspect `app/(app)` routes; open both routes.
- **Expected behavior:** One canonical route per admin function, with redirects for aliases.
- **Actual behavior:** Multiple equivalent routes exist.
- **Root cause:** Incremental feature additions without route consolidation.
- **Recommended correction:** Choose canonical paths and redirect/remove duplicates after owner sign-off (not in a baseline audit).
- **Required regression test:** Route/navigation snapshot test; canonical URLs reachable by permitted roles and 403/redirect for others.

---

## VM-016 — Rate limiting covers only a subset of write APIs

- **Severity:** LOW
- **Module:** API Security
- **Status:** OPEN
- **Description:** Durable rate limiting (`checkRateLimit`) is applied to login, MFA, forgot/reset password, setup, user creation/reset-link, bulk VIN import (preview/import), VIN decode and email library test. Other create/update/delete APIs (vehicles, customers, transfers, expenses, earnings payments, bulk actions) rely on session/auth and CSRF checks only.
- **Reproduction steps:** Inspect `grep -rl checkRateLimit app/api` → 13 routes.
- **Expected behavior:** Sensitive or expensive write endpoints have an appropriate abuse limit (or the risk is explicitly accepted).
- **Actual behavior:** No rate limit on most CRUD endpoints.
- **Root cause:** Scope of prior hardening pass.
- **Recommended correction:** Add conservative per-user limits on high-cost or sensitive operations (bulk actions, earnings payments/adjustments, exports, email tests) using the existing durable limiter; avoid breaking normal workflows.
- **Required regression test:** Exceed limit on a protected endpoint → 429; normal usage under limit succeeds.

---

## VM-017 — Fresh installs have email provider disabled (`none`)

- **Severity:** LOW
- **Module:** Email / Settings
- **Status:** OPEN (blocked for real delivery verification)
- **Description:** With no Brevo configuration or `EMAIL_PROVIDER=console`, the email provider resolves to `none`; admin invitation/password-reset flows still create records/links and log deliveries as skipped/failed, but no email is sent. `qa-insurance-email-health` requires test mode (`EMAIL_PROVIDER=console`) and `qa-brevo-provider` requires a mocked or real Brevo key; both were blocked in this environment.
- **Reproduction steps:** Inspect `/api/admin/email` provider state on a fresh database → `provider=none`; run email QA suites → setup failure.
- **Expected behavior:** Fresh deployments clearly show email is unconfigured; critical emails (invites/resets) are delivered once configured; failures are logged and never roll back successful database writes.
- **Actual behavior:** Behaviour is safe (no crash, writes preserved), but delivery is unverified here.
- **Root cause:** Missing environment/DB credentials (expected for QA).
- **Recommended correction:** Document required first-run email setup; verify console mode and a mocked Brevo response in QA; verify real delivery to an approved test address in a non-production environment.
- **Required regression test:** Console provider suite passes in QA; Brevo mock/provider diagnostics suite passes; a single controlled test email is delivered and logged in staging.

---

## Blockers (not application defects)

| ID | Blocker | Impact | Required to clear |
| --- | --- | --- | --- |
| BM-01 | No Brevo credentials / mock endpoint in this environment | Real email delivery, webhook, retries, diagnostics not verified | Non-production Brevo key or mock `BREVO_API_BASE_URL`; `EMAIL_PROVIDER=console` for test mode |
| BM-02 | No `BLOB_READ_WRITE_TOKEN` | Vercel private Blob upload/preview/download not verified (local private storage was used) | Non-production Blob token and store; then repeat upload/download/delete tests |
| BM-03 | No production/staging database or backup access | Cannot compare actual database records with application visibility, rehearse migrations 001–053 on real data, or test backup/restore | Approved read-only copy or staging clone + backup/PITR verification |
| BM-04 | No interactive mobile devices, keyboard/screen-reader run | Touch gestures, focus order, contrast tooling, screen-reader labels not fully verified | Browser/device accessibility sweep in a staging environment |
