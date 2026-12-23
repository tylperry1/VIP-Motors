# VIP Motors — Title System Pre-Migration Check Results

Run date: 2026-12-23
Script: `VIP_MOTORS_TITLE_PRE_MIGRATION_CHECKS.sql` (22 SELECT statements, read-only)
Engine: PostgreSQL 19.0 (local embedded server, port 55432)
Migrations applied: all 53 files in `db/migrations/` (001–053), via `scripts/migrate.mjs`

This was **not** run against production. No production data was read or changed. No migration, schema change, or deploy was made.

## How the script was run

- Each pass connected to a local QA database, ran `BEGIN TRANSACTION READ ONLY`, ran every statement in order, then ran `ROLLBACK`.
- The runner split statements only on top-level semicolons (string literals and comments ignored). Each statement ran inside a savepoint so one error could not hide later results.
- Two local databases were created for this check:
  1. `vipmotors_qa` — fresh database with the 53 migrations and no business rows. This shows the baseline on an empty install.
  2. `vipmotors_qa_fixture` — fresh database with the 53 migrations plus **synthetic fixture rows** created to prove each check detects the problem it is meant to find. The fixture rows are not real customer data.

## SQL errors

None in the final runs. 22 of 22 statements completed on both databases (30 ms on the fixture database).

## Schema mismatches found while running

1. **`deals.needs_review` does not exist (fixed in the script).** The first run failed on query 1C with `column d.needs_review does not exist`. Migration 009 created `deals.needs_review`, but migration 019 recreated `public.deals` without it. No app code uses it today. I removed `needs_review` from query 1C; duplicate detection does not depend on it. All other column and table names matched the live schema.
2. **Foreign keys prevent two of the states you asked me to check.** `deals.vehicle_id` references `vehicles(id)` and `vehicles.deal_id` references `deals(id)` (both `ON DELETE SET NULL`). So while these foreign keys are in place, a deal cannot point to a deleted (missing) vehicle row, and a vehicle cannot point to a deleted (missing) deal row. The checks for "missing row" are kept as guards and return 0. A deal **can** still point to a soft-deleted vehicle (returned 1 row in the fixture), and pointers can disagree with each other.
3. **Location name is unique.** `locations` has `locations_name_unique` on `lower(name)`, and migrations seed `VIP Motors IN`. The fixture used a separate name (`QA Fixture Motors`). This is not a mismatch in the script; it is noted because it affects how a fixture can be built.

---

## Pass 1 — `vipmotors_qa` (fresh migrated database, no business data)

### Summary counts

| Query | Summary result |
|---|---|
| 1A duplicate groups (same number, same location) | duplicate_groups_same_location 0, deal_rows_in_groups 0, extra_rows_beyond_first 0 |
| 1B duplicate numbers (any location) | deal_numbers_used_more_than_once 0, total_rows_using_those_numbers 0 |
| 2A title location state | active_title_records 0, missing_physical_location 0, placeholder_unknown_location 0, not_verified 0, missing_title_location_id 0, both_location_fields_empty 0 |
| 2B by dealership | no rows (no title records) |
| 2D verified state | populated_but_not_verified 0, populated_and_verified 0 |
| 3A legacy role accounts | total_users 0, role_is_user 0, role_key_is_null 0, legacy_accounts 0, active_legacy_accounts 0, active_legacy_with_locations 0 |
| 3B role distribution | no rows (no users) |
| 4A vehicles without deal | active_vehicles 0, no_deal_id 0, no_deal_id_but_has_deal_number_text 0, no_deal_id_and_no_deal_number 0, linked_to_deal 0, soft_deleted_vehicles 0 |
| 4B by dealership | no rows |
| 5A deal pointer state | total_deals 0, deals_without_vehicle_id 0, deals_pointing_to_missing_vehicle 0, deals_pointing_to_soft_deleted_vehicle 0, deals_whose_vehicle_points_elsewhere_or_nowhere 0, deals_whose_vehicle_has_no_deal_link 0 |
| 5C vehicle pointer state | active_vehicles_with_deal_id 0, vehicle_points_to_missing_deal 0, deal_has_no_vehicle_id 0, deal_points_to_another_vehicle 0 |
| 5E missing/deleted vehicle | deals_with_missing_vehicle 0, deals_with_soft_deleted_vehicle 0 |
| 5G duplicate relationships | vehicles_with_multiple_deals 0, deal_rows_on_those_vehicles 0, deals_linked_to_multiple_vehicles 0, vehicle_rows_on_those_deals 0 |

### Affected record listings

None. All 12 detail queries returned 0 rows.

This is the expected result for an empty database. It shows the script runs cleanly on the current schema and returns zero findings when no data exists.

---

## Pass 2 — `vipmotors_qa_fixture` (synthetic rows to prove detection)

Fixture rows (inserted before the read-only run):

- 1 location (`QA Fixture Motors`), 2 customers (John Doe, Jane Roe).
- 5 users: 1 admin, 1 title processor, 2 active legacy (`role='user'`, `role_key` NULL), 1 inactive legacy. One active legacy user has a `user_locations` row.
- 7 vehicles: 6 active, 1 soft-deleted. Deal pointers chosen to create mismatches (below).
- 10 deals with chosen pointer states, duplicate number, and duplicate links.
- 6 title records (the record for the soft-deleted vehicle is excluded by the active-only filter).

### Summary counts

| Query | Summary result |
|---|---|
| 1A duplicate groups (same number, same location) | duplicate_groups_same_location **1**, deal_rows_in_groups **3**, extra_rows_beyond_first **2** |
| 1B duplicate numbers (any location) | deal_numbers_used_more_than_once **1**, total_rows_using_those_numbers **3** |
| 2A title location state | active_title_records 5, missing_physical_location **2**, placeholder_unknown_location **1**, not_verified **4**, missing_title_location_id **4**, both_location_fields_empty 0 |
| 2D verified state | populated_but_not_verified **1**, populated_and_verified 1 |
| 3A legacy role accounts | total_users 5, role_is_user **3**, role_key_is_null **3**, legacy_accounts **3**, active_legacy_accounts **2**, active_legacy_with_locations **1** |
| 4A vehicles without deal | active_vehicles 6, no_deal_id **1**, no_deal_id_but_has_deal_number_text **1**, no_deal_id_and_no_deal_number 0, linked_to_deal 5, soft_deleted_vehicles 1 |
| 5A deal pointer state | total_deals 10, deals_without_vehicle_id **4**, deals_pointing_to_missing_vehicle 0, deals_pointing_to_soft_deleted_vehicle **1**, deals_whose_vehicle_points_elsewhere_or_nowhere **3**, deals_whose_vehicle_has_no_deal_link **1** |
| 5C vehicle pointer state | active_vehicles_with_deal_id 5, vehicle_points_to_missing_deal 0, deal_has_no_vehicle_id **2**, deal_points_to_another_vehicle **3** |
| 5E missing/deleted vehicle | deals_with_missing_vehicle 0, deals_with_soft_deleted_vehicle **1** |
| 5G duplicate relationships | vehicles_with_multiple_deals **2**, deal_rows_on_those_vehicles **4**, deals_linked_to_multiple_vehicles **1**, vehicle_rows_on_those_deals **2** |

### 2B — unassigned title locations by dealership

| dealership | active_title_records | unassigned_or_unknown | not_verified |
|---|---|---|---|
| QA Fixture Motors | 5 | 3 | 4 |

### 4B — vehicles without a linked deal by dealership

| dealership | vehicles_without_deal | with_deal_number_text_only | active_vehicles |
|---|---|---|---|
| QA Fixture Motors | 1 | 1 | 6 |

### 3B — role distribution

| role | role_key | is_active | accounts |
|---|---|---|---|
| admin | admin | true | 1 |
| title_processor | title_processor | true | 1 |
| user | (NULL) | true | 2 |
| user | (NULL) | false | 1 |

### Affected record listings

#### 1C — deals in a duplicate number group (3 rows, number `d-100` at QA Fixture Motors)

| deal_id | deal_number as entered | vehicle | customer |
|---|---|---|---|
| 50000000-0000-0000-0000-000000000007 | `D-100 ` (trailing space) | none | John Doe |
| 50000000-0000-0000-0000-000000000008 | `D-100` | 1FTEST00000000001 (2021 Ford F-150) | John Doe |
| 50000000-0000-0000-0000-000000000010 | `d-100` | none | John Doe |

The match is on `lower(btrim(deal_number))`, so case and surrounding spaces are ignored. All three are the same location.

#### 2C — title records with no usable location or an unverified location (4 rows)

| VIN | vehicle | title_status | processing_status | physical_location | verified | reason |
|---|---|---|---|---|---|---|
| 1FTEST00000000003 | 2021 Ford Explorer | in_house | ready_for_bmv | QA Fixture Motors | false | location set but not verified |
| 1FTEST00000000001 | 2021 Ford F-150 | waiting_to_receive | awaiting_original_title | (empty) | false | missing physical location |
| 1FTEST00000000006 | 2022 Ford Edge | in_house | ready_for_bmv | (empty) | false | missing physical location |
| 1FTEST00000000002 | 2021 Ford Escape | in_house | ready_for_bmv | Unknown / Needs Verification | false | placeholder unknown location |

The record with `physical_location = 'Office Safe'` and `physical_location_verified = true` (Ford Bronco) is correctly excluded. The record for the soft-deleted Fusion is excluded by the active-vehicle filter.

#### 3C — legacy role accounts (3 rows)

| name | email | role | role_key | is_active | all_locations | last_login_at | assigned_locations |
|---|---|---|---|---|---|---|---|
| Legacy Active | legacy.active@example.test | user | NULL | true | false | set | 0 |
| Legacy With Location | legacy.location@example.test | user | NULL | true | false | set | 1 |
| Legacy Inactive | legacy.inactive@example.test | user | NULL | false | false | NULL | 0 |

`Admin Active` and `Title Processor` are not listed because they have a valid `role_key`.

#### 4C — active vehicles with no deal link (1 row)

| VIN | vehicle | deal_number text | status | customer | title_status | processing_status |
|---|---|---|---|---|---|---|
| 1FTEST00000000001 | 2021 Ford F-150 | D-100 | sold | John Doe | waiting_to_receive | awaiting_original_title |

#### 5B — deals whose vehicle pointer does not match the vehicle's back pointer (3 rows)

| deal | deal points to vehicle | vehicle.deal_id | vehicle linked deal | mismatch |
|---|---|---|---|---|
| D-100 (`…0008`) | 1FTEST00000000001 (2021 Ford F-150) | NULL | none | vehicle.deal_id is empty |
| D-300 (`…0003`) | 1FTEST00000000002 (2021 Ford Escape) | `…0002` | D-200 | vehicle.deal_id points to another deal |
| D-405 (`…0005`) | 1FTEST00000000004 (2021 Ford Bronco) | `…0004` | D-400 | vehicle.deal_id points to another deal |

(`…000N` = `50000000-0000-0000-0000-00000000000N`.)

#### 5D — vehicles whose deal pointer does not match the deal's vehicle pointer (3 rows)

| VIN | vehicle | vehicle.deal_id | deal | deal.vehicle_id | deal-linked vehicle | mismatch |
|---|---|---|---|---|---|---|
| 1FTEST00000000003 | 2021 Ford Explorer | D-300 | D-300 | 1FTEST00000000002 | 2021 Ford Escape | deal.vehicle_id points to another vehicle |
| 1FTEST00000000006 | 2022 Ford Edge | D-1100 | D-1100 | (empty) | none | deal.vehicle_id is empty |
| 1FTEST00000000007 | 2022 Ford Ranger | D-1100 | D-1100 | (empty) | none | deal.vehicle_id is empty |

#### 5F — deals that reference a soft-deleted vehicle (1 row)

| deal | deal.vehicle_id | problem | vehicle | deleted_at |
|---|---|---|---|---|
| D-060 (`…0006`) | `…0005` | vehicle is soft deleted | 1FTEST00000000005 (2020 Ford Fusion) | set (2026-12-23) |

No deal points to a missing vehicle row (0 rows), because the foreign key does not allow it.

#### 5H — vehicles linked to more than one deal (2 rows)

| VIN | vehicle | deal_count | deal numbers | vehicle.deal_id |
|---|---|---|---|---|
| 1FTEST00000000002 | 2021 Ford Escape | 2 | D-200, D-300 | D-200 (one of the deals) |
| 1FTEST00000000004 | 2021 Ford Bronco | 2 | D-400, D-405 | D-400 (one of the deals) |

#### 5I — deals linked to more than one active vehicle (1 row)

| deal | deal_number | deal.vehicle_id | vehicle_count | vehicles |
|---|---|---|---|---|
| `…0011` | D-1100 | (empty) | 2 | 1FTEST00000000006 (2022 Ford Edge), 1FTEST00000000007 (2022 Ford Ranger) |

---

## What each finding means

- **Duplicate deal numbers (section 1).** Two or more deal rows use the same number after trimming spaces and ignoring case. The same-location count (1A) is the one that matters for staff confusion; the any-location count (1B) catches numbers reused across stores. Nothing in the database stops these rows from being created, so a cleanup rule or unique index needs a decision first.
- **Unassigned title locations (section 2).** The physical paper title has no reliable place on record. `missing_physical_location` means the field is empty. `placeholder_unknown_location` means it still holds "Unknown / Needs Verification", which the audit warns can mask a title that has not arrived. `location set but not verified` (new) means a location was typed in, but no one confirmed the title is physically there. `not_verified` counts all records whose `physical_location_verified` is false; `missing_title_location_id` counts records with no link to the locations table.
- **Legacy role accounts (section 3).** These users have `role = 'user'` and a NULL `role_key`. The audit's QA baseline says such accounts can sign in but get "forbidden" on vehicle and customer pages. `active_legacy_accounts` are the people affected now; `active_legacy_with_locations` shows they may already be assigned to a dealership, so locking them out or reassigning them needs a plan.
- **Vehicles without a linked deal (section 4).** The vehicle has no `deal_id`. If a free-text `vehicles.deal_number` exists, the text can still be matched to a deal during migration. If both are empty, only a manual review can link it. Soft-deleted vehicles are counted separately and left out of the listing.
- **Inconsistent deal relationships (section 5).** A deal and a vehicle point at each other in two fields, and nothing keeps the two in sync. 5B and 5D show where the two pointers disagree, so a migration that picks one side as the truth will change the other side. 5E/5F show deals left linked to a vehicle that was soft-deleted. 5G/5H/5I show one vehicle claimed by several deals, or one deal claiming several active vehicles; choosing the "real" deal per vehicle needs a business rule. The "missing row" counts are 0 by construction while the foreign keys exist, and the checks guard against future schema changes.

## Limits

- The QA databases were created locally for this run and hold only migration seed rows and the synthetic fixture. The counts above are **not** counts of production data.
- To get real counts, run the same script in a read-only transaction against a copy or read replica. Check results before adding any unique rule or backfill.
