# VIP Motors — Data Integrity Audit (Baseline 2026-12-18)

Audit-only. **No database reset, no dropped tables, no truncation, no reseeding, no deleted or recreated production records, no removed constraints.** All checks used an isolated local PostgreSQL 19 QA database migrated from empty with `db/migrations/001`–`053`, synthetic QA users and records, and the production build served locally. Production data comparison was **not possible** (no production access — blocker BM-03).

---

## 1. Reported symptoms under investigation

- Existing vehicles disappearing from Vehicles & Titles.
- Existing customers disappearing from customer lists.
- Duplicate detection recognising records that are not visible.
- Customer creation returning a 404.
- Records saved without appearing correctly in the application.

## 2. Findings summary

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| VM-002 | CRITICAL | Customers auto-created by title transfer are saved with `dealership_location_id = NULL`; restricted staff get 404 detail/API and 0 search results, but duplicate detection still finds them | **Reproduced** |
| VM-003 | HIGH | Any record with `dealership_location_id = NULL` is “Unassigned”: hidden from location-filtered lists and 404 to restricted users; migration backfill only matches exact location text | Confirmed by code + suite failures |
| VM-001 | CRITICAL | Pre-RBAC staff (`role='user'`, `role_key NULL`) get 403 on vehicles/customers after migrations 035–041 | **Reproduced** |
| VM-006 | MEDIUM | Free-text vehicle/title locations auto-create `locations` rows flagged `is_dealership = true` | **Reproduced** (Auction row) |
| — | Observation | Duplicate detection intentionally searches archived/inactive contacts and cross-role contacts (customer/dealer) independent of list visibility filters | Confirmed; labelled “inactive” in UI, links only when a customer profile exists |
| — | PASS | Direct customer creation (UI + API) no longer produces 404 for restricted users; duplicate VIN/customer logic returns existing IDs correctly | Verified |

---

## 3. Traced customer creation processes

### 3a. Direct customer creation (Customers → Add Customer)

1. **Frontend submission:** `CustomerForm` (modal) validates client-side/duplicate pre-check via `GET /api/customers/check-duplicates`; posts to `POST /api/customers`.
2. **API request/validation:** `requireAccess("customers:create")`; `validateCustomerInput` validates names (or splits a full name), phone, email, state, lengths.
3. **Restricted-user location validation:** `deployment_location` must resolve to an active dealership location in the user's `user_locations` (`write` path: 400 if missing/unmatched, 403 if outside scope). This specifically prevents “saved then 404” behaviour.
4. **Duplicate detection:** `findDuplicateCustomers` → `checkContactDuplicates` (name, phone digits, email, business name; returns contact/customer/dealer roles and archived flag). If duplicates exist and `confirmDuplicate` is not true, returns 409 with duplicate details; UI offers “Use this existing customer/contact” or “Save anyway”.
5. **Database insert:** `createCustomer` runs one transaction: resolve dealership → `createContactForRole("customer")` → insert `customers` with `dealership_location_id`, `dealership_location`, `contact_id` and `created_by` → `logCustomerActivity("customer.created")`.
6. **Returned record / response:** `getCustomer(id)` reloads with `LEFT JOIN locations`; response `{ customer }`, status 201.
7. **Redirect:** `CustomerForm`/`CustomerDialogs` calls `router.push("/customers/<id>")` then `router.refresh()`.
8. **Customer detail page:** `getCustomerProfile(id, accessLocationScope(access))`; `notFound()` if missing or outside assigned scope; otherwise 200. Archived customers remain reachable from the warning link even under a different global view filter.
9. **Customer list/search:** `listCustomers` searched by name, phone digits, email, customer number, linked vehicle VIN (direct or via `customer_vehicles`), deal number, or `deals`; status filter defaults to **active** (archived hidden unless selected); location scope and dealership text filter applied; sorted allow-list with NULLS LAST; default limit 200 (page uses 500, API caps 500).
10. **Observed result:** Browser creation at 390 px as Master Admin redirected to `/customers/<uuid>` with the correct h1 and no 404. `qa-data-visibility` 55/55 verified admin/restricted creation, search, duplicate reuse and link behaviour, and entity counts returned to baseline.

**Conclusion for the reported “customer creation 404”:** the direct create path is fixed on this build for restricted users (explicit location validation + scope-aware detail page + redirect). **However, the same symptom is still reproducible when a customer is auto-created by the transfer flow (3b).**

### 3b. Auto-created customer during Customer Title Transfer (reproduces the 404)

1. **Frontend/API:** `POST /api/transfers` receives `vehicle_id`, optional `customer_id`, or typed `customer_name`/`customer_phone`.
2. **`prepareLinks` (lib/transfers.ts):** calls `findOrCreateCustomer(client, { customer_id, name, phone })`.
3. **`findOrCreateCustomer` (lib/customers.ts):** matches existing customer by name + phone digits; if none, creates a contact (`dealership_location: null`) and inserts `customers (first_name, last_name, phone, email, contact_id)` — **no dealership location columns**. Returns the new id.
4. **Transfer row:** receives `dealership_location_id` from the selected dealership or vehicle (`VIP Motors IN` in QA).
5. **Response:** 201 with `transfer.customer_id`.
6. **DB state (observed):** customer `dealership_location_id = NULL`, `dealership_location = NULL`; contact also unassigned.
7. **Staff detail:** `/customers/<id>` → **404**; `GET /api/customers/<id>` → **404** (scope check: `locationScopeMatches(scope, null)` is false for restricted users).
8. **Staff list/search:** `GET /api/customers?search=<last name>` → **0 results** (scope clause excludes NULL location; default active status matches).
9. **Duplicate detection:** `GET /api/customers/check-duplicates?name=<name>` → returns the hidden customer (contact lookup is not location-scoped).
10. **Admin view:** same search returns **1** result because all-locations access bypasses the scope clause.
11. **Root cause:** missing location propagation in `findOrCreateCustomer`/`prepareLinks`; scope exclusion of NULL locations; duplicate lookup intentionally broader than list visibility.
12. **Recommended correction:** see VM-002 in the bug register (propagate vehicle/transfer dealership location inside the same transaction; validate against actor scope; audited backfill of already-created records where derivable).

---

## 4. Database connection consistency, pooling, transactions

- One `pg.Pool` per process (`global.__vipPool`), `max: 5`, `idleTimeoutMillis: 30s`, `connectionTimeoutMillis: 10s`; SSL disabled for localhost and `rejectUnauthorized: false` otherwise. Runtime and migrations use the same `DATABASE_URL` (migrations prefer `DATABASE_URL_UNPOOLED`). No second pool or alternate connection path exists.
- Multi-step writes use `withTransaction` (BEGIN/COMMIT/ROLLBACK + `client.release()` in finally). Examples inspected: `createCustomer`, `updateCustomer`, `archiveCustomer`, vehicle create/update + deal/title sync, insurance intake, bulk actions, title submissions + earnings. No email/notification call was found inside these domain transactions (code inspection) and email failures are logged without throwing; `qa-platform-completion` confirmed successful writes are not rolled back by skipped email.
- Type parsers: DATE `1082` and TIMESTAMP `1114` as plain strings, BIGINT `20` as number — consistent date handling.
- Potential concerns to monitor at scale: pool size 5 per serverless instance, no statement timeout, read-modify-write flows rely on `FOR UPDATE` row locks where inspected (customers/deals/vehicles); no optimistic locking for all edit screens; concurrent edit behavior was not stress-tested.

---

## 5. Joins, filters, archives, pagination, sorting, caching

- **INNER JOIN audit:** ~60+ non-LEFT joins exist. Customer/vehicle/title list queries use LEFT JOINs for optional relations (`title_records`, `customers`, `locations`, latest submission laterally). Spot checks found no list query that INNER JOINs an optional relation in a way that hides vehicles/customers without a title, customer, or deal. Customer profile lists use inner joins only to fetch rows whose parent is required (e.g., title records joined to their vehicle; scans still constrain by vehicle association). `qa-data-visibility` explicitly confirms a customer with zero title records stays visible and linked vehicles without title records still appear.
- **Archive/deleted handling:** list predicates exclude `deleted_at`/archived rows. Customers default to `status=active`, archived hidden (selectable). Vehicles/soft-delete filters applied in `buildWhere` and profile subqueries. Bulk restore and archived open behaviour verified (`qa-bulk-actions`, `qa-data-visibility`).
- **Dealership filters:** `locations`-based id scope plus optional text match (`ILIKE %location%` on `COALESCE(l.name, text)`). A record with a NULL id and text not matching the directory name is hidden under any location filter. Global location selector persists via cookie (`vip_location_filter`) and is intersected with the user's assigned scope; it can narrow but not widen access.
- **Pagination/sorting:** Vehicles paginate (page/pageSize ≤100), Customers cap at 500 with allow-listed sorts and `NULLS LAST`, Expenses paginate 25 (≤100). Sorting whitespace/safe columns mapped. No cursor pagination; large data sets (>500 customers) would truncate in the page UI without a pager — note for scale review (not observed with current data).
- **Duplicate VIN / title transactions:** unique VIN constraint plus case/space normalization; manager override path for a deliberate duplicate is permission-gated. Multiple title transactions per VIN are allowed by design and verified (`qa-unified-title-compensation`: multiple categories/submissions; duplicate *BMV submission* per vehicle is intentionally rejected 409 with edit/“new_transaction” handling). Legitimate repeat transactions with the same VIN passed.
- **Cache/revalidation:** pages are `force-dynamic` (server-rendered per request); `router.refresh()` used after mutations; VIN decode cache is per-instance in-memory; no stale-data cache layer found. After creation redirects use `router.push` + `router.refresh()`.
- **API response consistency:** errors use `{ error, fields? }`; success payloads vary by module (`{ customer }`, `{ vehicle }`, `{ transfer }`, etc.) as consumed by components; suites exercised these paths. No inconsistent record data between list and detail was observed except the deliberate scope visibility differences above.

---

## 6. Historical data migration risk (production comparison required)

Migrations `017` and `019` backfill `dealership_location_id` by exact case-insensitive name match from `locations`. Migration `023` snapshots location ids onto title transactions, transfers and expenses from vehicles. `022` intentionally leaves legacy `time_entries.location_id` NULL. Records with legacy free-text location names that do not exactly match directory rows remain NULL. Combined with strict scope (restricted users never see NULL-location records) and the default status filter, these are the most plausible mechanisms by which pre-existing vehicles/customers would “disappear” from the UI without being deleted.

Recommended read-only production checks (do not run on production during this audit; needs approval):

```sql
-- Count visible vs unassigned/legacy-location records
SELECT 'vehicles' t, count(*) total,
       count(*) FILTER (WHERE dealership_location_id IS NULL) null_loc,
       count(*) FILTER (WHERE dealership_location_id IS NULL AND COALESCE(btrim(dealership_location),'') <> '') text_only,
       count(*) FILTER (WHERE deleted_at IS NOT NULL) deleted
  FROM vehicles
UNION ALL
SELECT 'customers', count(*),
       count(*) FILTER (WHERE dealership_location_id IS NULL),
       count(*) FILTER (WHERE dealership_location_id IS NULL AND COALESCE(btrim(dealership_location),'') <> ''),
       count(*) FILTER (WHERE archived_at IS NOT NULL)
  FROM customers;

-- Legacy staff role distribution (VM-001 exposure sizing)
SELECT role, role_key, is_active, count(*) FROM users GROUP BY 1,2,3 ORDER BY 1,2,3;

-- Auto-created customers with no location (VM-002 evidence)
SELECT c.id, c.first_name, c.last_name, c.created_at,
       count(ct.id) AS transfers
  FROM customers c
  LEFT JOIN customer_transfers ct ON ct.customer_id = c.id
 WHERE c.dealership_location_id IS NULL
 GROUP BY c.id ORDER BY c.created_at DESC LIMIT 50;

-- Locations flagged as dealerships that were auto-created (VM-006)
SELECT name, is_dealership, active, created_at FROM locations WHERE is_dealership = true ORDER BY name;
```

---

## 7. What passed (no data loss observed)

- `qa-data-visibility` 55/55: creation/retrieval visibility for vehicles, customers and archived records; restricted-user validation; duplicate detection returns existing ID without duplicating; created records visible in lists/pages; counts return to baseline; historical title/earnings/payment/migration counts unchanged after cleanup.
- `qa-bulk-actions` 118/118: atomic archive/restore/purge, dependency blocking, snapshot preservation, audit rows survive purge, single open shift rule, rollback on mixed batch failure.
- `qa-employee-payment-allocations` 28/28 and `qa-unified-title-compensation` 54/54: allocation limits, append-only adjustments, idempotency, no duplicate earnings, outbox retry, snapshots preserved.
- `qa-platform-completion` 101/101 and `qa-earnings` 90/91 (one stale SQLSTATE assertion; DB guard still blocks duplicate allocation).
- Receipt/file deletion restrictions and append-only audit triggers verified by the same suites.
- Migrations 001–053 applied cleanly in sequence on PostgreSQL 19 with no errors.

---

## 8. Data safety statement

No production database was accessed. No migration was run against production. No existing records were deleted, recreated, truncated, or reseeded. All QA fixtures were synthetic; QA-only rows remain in the local `/tmp/qa-pg-data` database, not in the repository or production. `.env.local` holds only locally generated QA values and is git-ignored.
