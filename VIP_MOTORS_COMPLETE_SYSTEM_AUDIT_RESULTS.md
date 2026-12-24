# VIP Motors — Complete System Audit Results

**Audit date:** 2026-12-23
**Repository branch:** `feature/navigation-redesign` (HEAD `edf9478`, uncommitted working tree)
**Target validation branch named by the owner:** Neon project `vip-motors-db` (`jolly-dawn-91209052`), branch `vip-title-audit-validation-2026-12-23` (`br-aged-tree-bbuj832a`), production `br-frosty-king-bby0nfn7`.
**Environment actually inspected:** repository code and SQL migrations; local QA PostgreSQL database `vip_qa` on `127.0.0.1:55432`; local production build on `127.0.0.1:3001`.

## 1. Evidence limitation (must be read first)

The Neon validation branch **was not reachable from this execution environment**. No `DATABASE_URL` / `DATABASE_URL_UNPOOLED` secret for Neon was present, and no Neon credential or CLI session exists here. Production was never opened, changed, merged, or deployed.

Therefore:

- Every **database record change** reported below was applied and verified only on the **local QA database** (`vip_qa`) and on a disposable fresh database (`vip_migration_test`, created and dropped).
- The record findings supplied by the owner (115 vehicles, 109 without `deal_id`, 8 confirmed wholesale vehicles, 4 remaining sold vehicles, title verification counts, 2017 Chevrolet Tahoe) are recorded as **reported baseline findings** and were **not independently re-queried on the Neon validation branch**.
- A ready-to-run, read-only audit script (`scripts/audit-database-integrity.mjs`) and migration (`db/migrations/062_title_integrity_verification.sql`) must be run on the validation branch to obtain the actual record-level before/after evidence and to apply the correction there.
- Exact commands are in `VIP_MOTORS_COMPLETE_SYSTEM_REPAIR_REPORT.md`, section 9.

## 2. Architecture and source of truth established

| Data category | Authoritative model | Legacy / secondary fields kept |
| --- | --- | --- |
| Vehicle identity | `vehicles` keyed by VIN; unique active VIN index (`vehicles_vin_active_unique`) | Archived/merged rows retained with `deleted_at`, `merged_into_vehicle_id` |
| Vehicle lifecycle history | `vehicle_lifecycle_audit` (immutable), `vehicle_merges`, `vehicle_merge_moved_records` | — |
| Title transaction history | `title_transactions` (one VIN can have many rows; never overwritten) | `title_processing_history`, `title_movements`, `title_transaction_events` are event/history logs, not competing current state |
| Current title situation | `title_records` (one active row per vehicle) | `title_status` (legacy holder state) and `processing_status` (workflow stage) coexist; the application keeps them in sync on stage changes |
| Physical title location and custodian | `title_records.physical_location*` and `physical_custodian*`; every movement appended to `title_movements` | `title_location` is the holder/location label and is not proof of physical custody |
| Location verification | `title_records.physical_location_verified` plus new evidence fields in migration 062 (`verified_at`, `verified_by`, `verified_by_name`, `verification_notes`, `verification_attachment_id`) | Existing verified flags preserved; verifier/evidence was not captured before migration 062 |
| Deal identity | `deals`; one normalized deal number per deal; `vehicles.deal_id` and `deals.vehicle_id` must agree | `vehicles.deal_number` and `customer_deal_numbers` remain convenience references |
| Customer relationship | `customers` + `customer_vehicles` current/history links; `vehicles.customer_id` mirrors the current link | `deals.customer_id`, `customer_transfers.customer_id` |
| Documents | `attachments` rows with entity type and ID; files stored once under `vip-motors/attachments/<entityType>/<entityId>/` | Replacement updates the same row; soft delete keeps history |
| BMV submission records | `title_bmv_submissions` linked one-to-one to the `title_transactions` BMV row | `bmv_workflows` is the separate document-checklist workflow |
| State rules | `bmv_states` + `bmv_template_requirements` (snapshotted per workflow) + `temp_tag_rules` + `title_document_requirements` | Legal rule content was not invented; existing configuration is preserved |

### Intentionally retained overlapping tables

`title_processing_history`, `title_movements`, `title_transaction_events` and `title_bmv_submissions` remain separate because they answer different questions (stage changes, physical custody chain, transaction events, compensation-qualifying submissions). No legacy table was dropped and no historical row was deleted. The application writes one action to the appropriate authoritative row and appends to the history logs in the same database transaction.

## 3. Defects found in the application and schema

| ID | Severity | Defect | Root cause / evidence | Correction made |
| --- | --- | --- | --- | --- |
| INT-01 | HIGH | Physical title location could be marked verified with no evidence, verifier or timestamp | `lib/titles.ts` set `physical_location_verified = true` on new/edited records; `recordTitleMovement` set `verified = !handoffRequired`; `completeTitleStageAction` and `acknowledgeTitleMovement` set true with no verifier fields; no verification columns existed | Migration 062 adds evidence columns and a DB check; new records/edits/movements start unverified; explicit `verify_location` action requires a real location and notes or an attached document; receipt acknowledgment and receive/return/file actions record actor, time and note |
| INT-02 | HIGH | Editing the title form could silently create or overwrite physical location and leave verification stale | `lib/titles.ts` copied `title_location` into `physical_location` when blank and never cleared verification | Physical location is now preserved independently; it only follows a title-location change when it was equal to the old title location, and then verification is cleared |
| INT-03 | HIGH | Deal sync could duplicate a deal number or reassign an existing deal to another vehicle | `lib/deals.ts` fell through to insert a new deal when the selected deal belonged to another vehicle; no normalized-number lookup; commented rejection of duplicate numbers as "own deal row"; `deals` had no unique index | `syncDealForVehicle` now rejects deals linked to another vehicle or customer, rejects duplicate normalized numbers, reuses an unlinked matching deal, detaches the previous deal link on change, and updates the same deal row |
| INT-04 | MEDIUM | "One deal number, one deal" was not enforced by the database | `deals` had only a non-unique `deals_number_idx` | Migration 062 creates `deals_number_unique` on `lower(btrim(deal_number))` when existing data has no duplicate groups; if duplicates exist it reports the count and leaves data for review instead of deleting or failing |
| INT-05 | HIGH | A sold vehicle could be saved with no deal number, creating a sale with no deal record | `validateVehicleInput` validated status and deal fields independently | Sold vehicles now require a deal number; inventory, pending and wholesale vehicles remain valid without a retail deal |
| INT-06 | MEDIUM | Wholesale vehicles created retail deal rows | Deal sync ran for every status when a deal number was present | Wholesale vehicles keep the reference number on the vehicle but do not get a new retail `deals` row; existing links are preserved |
| INT-07 | MEDIUM | Vehicle merge moved `deals.vehicle_id` generically and did not reconcile `vehicles.deal_id` | `deals` was not in `handledFkTables`; generic FK move could leave the primary `deal_id` stale or create duplicate deal-number rows | Merge handles deals explicitly, avoids duplicate normalized numbers on the primary (leaves conflict for review instead of deleting), sets the primary `deal_id` when it was empty, and persists `fields_reconciled` |
| INT-08 | MEDIUM | Documents could not be attached to a Deal | `attachments` entity-type check and `lib/document-paths.ts` list had no `deal`; no parent-location or existence mapping | Migration 062 adds `deal` to the check; code adds deal parent SQL, existence check, entity type, and includes deal documents in the customer document list |
| INT-09 | MEDIUM | No repeatable evidence-based database audit existed | Prior QA scripts test workflows but not cross-table reconciliation | Added read-only `scripts/audit-database-integrity.mjs` with 24 checks and optional `--json` / `--details` evidence output |
| INT-10 | MEDIUM | QA fixture seeded a verified location without evidence and failed the new check | `scripts/qa-title-custody.mjs` inserted `physical_location_verified = true` without the new fields | Fixture updated to include verification timestamp and note; QA updated to use the explicit verification workflow |
| INT-11 | INFORMATIONAL | Legacy title status, processing status, physical location and holder location are still separate fields on `title_records` | Historical schema and screens depend on both fields | Kept for backward compatibility; the application updates them in one transaction and separates "physical custody" from "legacy holder status". No destructive consolidation was performed |

## 4. Database reconciliation checks executed

`scripts/audit-database-integrity.mjs` was run on local QA (`vip_qa`) and on a fresh migrated database. The checks cover:

1. Duplicate active VINs.
2. Sold vehicles without a linked deal.
3. Sold vehicles without a deal number.
4. Wholesale vehicles linked to a retail deal row.
5. `vehicles.deal_id` vs `deals.vehicle_id` disagreement.
6. Duplicate normalized deal numbers.
7. Multiple deals linked to one vehicle.
8. Vehicle/deal number mismatch.
9. Verified physical location without a real location.
10. Verified physical location without a verification timestamp.
11. Unverified or missing physical location.
12. Title records with no title transaction.
13. Title transactions for missing vehicles (archived vehicle history is preserved and excluded).
14. Title movements for missing vehicles.
15. Current physical location vs latest movement.
16. Current custodian vs latest movement custodian.
17. Title records with no physical location.
18. Vehicle customer vs current `customer_vehicles` link.
19. Deal customer vs vehicle customer.
20. Multiple current customer links for one vehicle.
21. Attachments whose parent record does not exist.
22. Qualifying BMV submissions without their transaction.
23. Wholesale vehicle with title still marked `with_customer`.
24. Active states with no configured document requirements.

### Local QA result after migration 062 and cleanup

- Checked: 24; PASS: 21; FINDING: 3; ERROR/SKIP: 0.
- Local QA fixture cleanup removed 97 orphaned `title_movements` rows and 1 orphan `title_record` attachment left by earlier QA runs that disabled foreign-key checks during cleanup. No validation or production records were touched.
- Remaining findings are local QA fixture observations, not validation data:
  - 7 active local QA title records with `physical_location = NULL` and status `waiting_to_receive` (expected until a title is physically received).
  - 3 active states with no configured `title_document_requirements` rows in the QA database (review only; no legal rules were invented).
- All deal, VIN, relationship, verification-evidence and orphan-title checks passed on local QA.
- Fresh migration test: all 62 migrations applied from an empty database; audit reported 23 PASS and 1 FINDING (active states with no configured document requirements in an empty QA database).

## 5. Reported baseline findings that still require record-level review on the validation branch

These come from the owner's baseline. They were not changed here because the validation database was not reachable and because several need a business decision.

- **115 active vehicles / 109 without `deal_id` / 6 with deals.** Inventory and wholesale vehicles may legitimately have no retail deal. No fake deals were created. The new application rule requires a deal number when a vehicle is saved as `sold`; existing records are not rewritten automatically.
- **8 confirmed wholesale vehicles.** Their `status = 'wholesale'` is preserved. No retail deal is created for wholesale vehicles. Migration 062 does not change vehicle statuses or title statuses.
- **4 remaining sold vehicles:** 2023 Chevrolet Equinox (`3GNAXHEG5PL167379`), 2016 Buick Encore (`KL4CJBSB4GB743192`), 2019 Ford Fusion (`3FA6P0D99KR184667`), 2017 Lincoln MKZ (`3LN6L5E90HR660519`). They need a human decision before any status, deal or customer change. The audit flags them as `sold_without_deal` / `sold_without_deal_number`.
- **2017 Chevrolet Tahoe (`1GNSCBKC5HR164541`).** Missing physical location and custodian; legacy title location says VIP Motors IN. The audit reports it under missing physical location. The correct source of the original title (previous owner, auction, dealer, other) must be confirmed by a person. The new workflow keeps it unverified until a physical movement and evidence-backed verification are recorded.
- **109 unverified title locations, 108 populated, 1 missing, 6 verified.** The repair does not bulk-set these to verified. Existing verified rows keep their flag; migration 062 adds a timestamp from the last update and a note stating evidence was not recorded before the new fields existed. A person must verify each remaining title with notes or evidence.
- **Possible duplicate deal numbers.** Migration 062 creates the unique index only when no duplicate groups exist; otherwise it raises a notice with the group count and leaves the rows untouched. Run the audit script with `--details` to list them.

## 6. Scope not changed

- Dashboard: no changes.
- Production Neon branch: untouched.
- Existing IDs, relationships, timestamps, audit rows, documents, title history, BMV submissions, expenses, timesheets and earnings: preserved; no destructive migration was written.
- No commit, merge, push or deploy was performed.
- No legal requirement was invented for Indiana, Ohio, Kentucky or any other state. State configuration tables were inspected and left intact; missing requirement rows in the QA database are reported for review.
