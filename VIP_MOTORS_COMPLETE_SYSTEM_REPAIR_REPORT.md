# VIP Motors — Complete System Repair Report

**Report date:** 2026-12-23
**Repository:** `feature/navigation-redesign` working tree (uncommitted, HEAD `edf9478`)
**Migration added:** `db/migrations/062_title_integrity_verification.sql`
**Production branch `br-frosty-king-bby0nfn7`:** untouched
**Validation branch `br-aged-tree-bbuj832a`:** **not reached from this environment**; no schema or record was changed there

## 1. Executive summary

The application logic and schema were audited and repaired for the defects that could be established from the repository and the local QA database. The fixes stop the application from marking a title location verified without evidence, creating duplicate or wrongly linked deals, saving a sold vehicle without a deal, creating retail deals for wholesale vehicles, and losing deal linkage during a vehicle merge. Deal documents are now supported. A read-only 24-check database audit script was added.

The Neon validation branch could not be inspected because no Neon connection string or credential exists in this environment. The record-level baseline items (115 vehicles, 8 wholesale, 4 sold vehicles, Tahoe, 109 unverified titles) therefore remain **unchanged and unverified on that branch**. They are listed for human review. A ready migration and audit script can be run on the branch as soon as its connection string is saved as the project secret `DATABASE_URL_UNPOOLED`.

The local QA database and a disposable fresh database were migrated and tested. TypeScript, the production build, the new integrity repair suite and the affected regression suites pass.

## 2. Defects fixed

| ID | Defect | Fix | Status |
| --- | --- | --- | --- |
| INT-01 | Physical title location could be marked verified without a verifier, time, notes or evidence | Migration 062 adds verification evidence columns and a check constraint. New records start unverified. Movements clear verification. A new `verify_location` action requires a real location plus notes or an attached document. Receive/return/file and handoff acknowledgment record the actor and time. | Fixed and tested |
| INT-02 | Title form edits could create or sync physical location and leave verification stale | `updateTitleRecord` keeps physical location independent; when the old title location matches physical location and title location changes, physical location follows and verification/evidence are cleared | Fixed and tested |
| INT-03 | Deal sync could duplicate a deal number or reassign an existing deal to another vehicle | `syncDealForVehicle` rejects deals linked to another vehicle or customer, rejects duplicate normalized numbers, reuses an unmatched deal, updates the same row, and detaches the old link without deleting history | Fixed and tested |
| INT-04 | No database uniqueness for deal numbers | Migration 062 conditionally creates `deals_number_unique` on `lower(btrim(deal_number))`; if duplicate groups exist it reports them and leaves rows for review | Fixed and tested |
| INT-05 | Sold vehicle could be saved with no deal number | `validateVehicleInput` requires a deal number for `status = 'sold'` | Fixed and tested |
| INT-06 | Wholesale vehicles created retail deal rows | Deal sync does not create a new deal for wholesale vehicles; the reference number stays on the vehicle and existing links are preserved | Fixed and tested |
| INT-07 | Vehicle merge did not reconcile deal links | Merge handles deals explicitly, prevents duplicate normalized deal numbers on the primary (leaves conflicts for review), sets the primary `deal_id` when it was empty, and saves `fields_reconciled` | Fixed and tested |
| INT-08 | Documents could not attach to a deal | Migration 062 adds `deal` to the attachment entity check; code adds parent-location lookup, existence check, entity type and customer document inclusion | Fixed and tested |
| INT-09 | No repeatable cross-table database audit | Added `scripts/audit-database-integrity.mjs` (read-only, 24 checks, `--details`, `--json`) | Added and run |
| INT-10 | QA fixture inserted a verified location without evidence | `qa-title-custody.mjs` now seeds verification metadata; verification tests use the new workflow | Fixed and tested |

## 3. Database records changed

### Local QA database (`vip_qa`, 127.0.0.1:55432)

- Migration `061_customer_management_center.sql` and `062_title_integrity_verification.sql` were applied (prior outstanding migration 061 plus the new repair migration).
- Migration 062 added the five verification columns, indexes and check constraint on `title_records`; added the conditional unique deal-number index; and added `deal` to `attachments_entity_type_check`.
- Existing verified title rows: only provenance metadata was backfilled (`physical_location_verified_at` from `physical_location_updated_at` / `updated_at`, and a note that evidence was not recorded before the new fields existed). No verified boolean, title status, vehicle status, deal, customer or historical row was changed by the migration.
- Local QA fixture cleanup: 97 orphaned `title_movements` rows and 1 orphaned `title_record` attachment left by earlier QA runs (deleted vehicles without matching history cleanup) were removed from the local QA database so the audit reflects real integrity. These were QA artifacts, not validation or production data.
- No vehicle, deal, customer, title status or title transaction record was auto-corrected by this work.

### Fresh disposable database (`vip_migration_test`)

- Created, all 62 migrations applied in order, audit run, then dropped. Migration chain succeeds from an empty database.

### Neon validation branch and production

- No connection was made. No record, schema, migration or file was changed on either branch.

## 4. Migrations applied

| Migration | Where applied | Purpose |
| --- | --- | --- |
| `061_customer_management_center.sql` | Local QA and fresh test DB | Prior uncommitted customer workspace migration applied to keep local schema current |
| `062_title_integrity_verification.sql` | Local QA and fresh test DB | Verification evidence columns/check, conditional deal unique index, deal attachment entity type |

Migration 062 is additive and safe to re-run. Rollback notes are at the end of the file. It is **not yet applied to the Neon validation branch**.

## 5. Before and after values

### Schema / behavior (verified locally)

| Item | Before | After |
| --- | --- | --- |
| New title record physical location | `title_location` copied into physical location; verified true unless waiting | Physical location starts `NULL`; verified false; no verification timestamp |
| Title edit | Could populate physical location; no verification reset | Physical location kept separate; when it follows a changed title location, verification/evidence reset |
| Movement | Most movements set `physical_location_verified = true` | Movement sets verified false and clears evidence; explicit `verify_location` sets true only with notes or a document |
| Receive/return/file and handoff acknowledgment | Verified true, no verifier/time | Verified true with actor, name, time, note, and attachment when present |
| Deal number uniqueness | No unique index; duplicate rows possible | Conditional `deals_number_unique`; application rejects duplicates before write |
| Sold vehicle without deal number | Allowed | Rejected with field error on `deal_number` |
| Wholesale vehicle with deal number | Created retail `deals` row | No new retail deal; reference number kept on vehicle |
| Deal attached to another vehicle | Could silently reassign or duplicate | Rejected with 409; existing link retained |
| Deal documents | Unsupported | `entity_type = 'deal'` supported for upload, list, download authorization and customer document aggregation |
| Vehicle merge with deals | Generic FK move; primary `deal_id` could remain empty/stale | Explicit deal handling, primary `deal_id` filled when empty, duplicate-number conflict left for review |

### Reported baseline records (not changed here)

| Record/group | Before (owner-reported) | After on validation branch |
| --- | --- | --- |
| 8 wholesale vehicles | `status = 'wholesale'` | Unchanged; migration does not touch status |
| 4 sold vehicles (Equinox, Encore, Fusion, MKZ) | `sold`, no deal relationship | Unchanged; flagged for human review |
| 2017 Chevrolet Tahoe | `physical_location = NULL`, custodian `NULL`, waiting to receive | Unchanged; must be verified by a person once the title source is confirmed |
| 109 title records unverified | `physical_location_verified` not true | Unchanged; verifier/evidence fields backfilled only where verified was already true |
| Production | live branch | Untouched |

## 6. Tests executed and results

Environment: local QA PostgreSQL `vip_qa`, production build served on `127.0.0.1:3001`.

| Check / suite | Result | Notes |
| --- | --- | --- |
| `npx tsc --noEmit` | PASS | No type errors after code changes |
| `npm run build` | PASS | Production build completed |
| `node scripts/test-file-headers.mjs` | PASS | File response headers unchanged |
| `node scripts/qa-data-integrity-repair.mjs` | **18/18 PASS** | New suite: sold/deal rules, duplicate/reassignment rejection, wholesale no-deal, deal document upload/list, verification evidence rules, DB check constraint |
| `node scripts/qa-vehicle-management.mjs` | 40/40 PASS | Merge/archive/restore/permissions with deal handling |
| `node scripts/qa-title-operations.mjs` | 41/41 PASS | End-to-end title workflow with explicit verification |
| `node scripts/qa-unified-title-operations.mjs` | 44/44 PASS | Custody, movement, exceptions, verification |
| `node scripts/qa-title-custody.mjs` | 29/29 PASS | Structured custody transfer and history |
| `node scripts/qa-customer-management.mjs` | 30/30 PASS | Customer workspace unchanged |
| `node scripts/qa-customer-deal-numbers.mjs` | 25/25 PASS | Customer deal-number workspace unchanged |
| `node scripts/qa-data-visibility.mjs` | 55/55 PASS | Visibility and historical counts unchanged |
| `node scripts/qa-vehicle-title-refinement.mjs` | 39/39 PASS | Vehicle/title workspace unchanged |
| `node scripts/qa-title-transactions-ui.mjs` | 24/24 PASS | Transactions UI unchanged; dashboard intact |
| `node scripts/qa-title-operations-upgrade.mjs` | 35/35 PASS | Title operations upgrade unchanged |
| `node scripts/qa-navigation-redesign.mjs` | 26/26 PASS | Navigation unchanged |
| `node scripts/audit-database-integrity.mjs` (fresh DB) | 23 PASS / 1 FINDING | Empty DB finding is "active states with no configured document requirements" (review only) |
| `node scripts/audit-database-integrity.mjs` (local QA, after cleanup) | 21 PASS / 3 FINDING | 7 local QA title records with no/unverified physical location; 3 active states with no configured document requirements in QA (review only) |

Legacy dashboard-dependent suites (`qa-title-deadlines`, `qa-contacts-timeclock`) were not rerun in this pass; prior known failures were dashboard summary-card assertions and the dashboard was not modified.

## 7. Remaining issues

1. **Neon validation branch not audited or migrated.** The actual baseline records were not queried here. The audit script and migration are ready to run there.
2. **Ambiguous sold vehicles (4) and Tahoe/MKZ title source.** Business facts are not established. No status, deal, customer or location was guessed.
3. **Unverified physical title locations.** Existing unverified records remain unverified. Staff must verify with notes or evidence. Existing six verified rows keep their flag; migration labels them as verified before evidence fields existed.
4. **Possible duplicate deal numbers on the validation branch.** If present, migration 062 reports the count and skips the unique index; they need a human decision before the index can be created.
5. **State workflow configuration.** State tables (`bmv_states`, `temp_tag_rules`, `title_state_brand_rules`, `title_document_requirements`, BMV templates) were preserved. Local QA has no `title_document_requirements` rows and no BMV templates, so state-specific legal requirements could not be validated against real configured rules. No legal requirement was invented.
6. **Legacy overlapping title fields.** `title_records.title_status`, `processing_status`, `physical_location`, `title_location` and the history tables remain for backward compatibility. The application keeps them in sync transactionally, but the model still has more fields than the target "one source of truth" design; a future destructive consolidation would need a separate reviewed plan.
7. **Local QA fixture title records.** Seven active local QA vehicles have no physical location because they are waiting-title fixtures; not validation data.

## 8. Records requiring human confirmation

- 2023 Chevrolet Equinox — `3GNAXHEG5PL167379`: sale type, customer and deal relationship; physical location verification.
- 2016 Buick Encore — `KL4CJBSB4GB743192`: BMV/title status and deal relationship.
- 2019 Ford Fusion — `3FA6P0D99KR184667`: priority investigation of title source and sold discrepancy.
- 2017 Lincoln MKZ — `3LN6L5E90HR660519`: confirm retail vs wholesale; do not auto-classify.
- 2017 Chevrolet Tahoe — `1GNSCBKC5HR164541`: where the original title is expected from and who has custody.
- All 109 title records with unverified locations: verify physically, record notes/evidence.
- Any duplicate deal-number group reported by migration 062 or the audit.
- State-specific legal requirements for Indiana, Ohio, Kentucky and any expanded state set.

## 9. Production deployment readiness

**Verdict: NOT PRODUCTION READY.**

The application code and migration are ready for validation-branch testing, but production must not be touched while the validation branch is unaudited and the human-decision records above are open.

### Exact steps before production approval

1. Save the Neon **validation branch** connection string in Freebuff under Settings → Project settings → Secrets as `DATABASE_URL_UNPOOLED` (and `DATABASE_URL` if needed). Never use the production branch string.
2. Snapshot/back up the validation branch in Neon.
3. Run the read-only audit:
   ```bash
   DATABASE_URL_UNPOOLED="<validation branch url>" node scripts/audit-database-integrity.mjs --details
   ```
   Save the output as the record-level baseline evidence.
4. Apply migrations on the validation branch only:
   ```bash
   DATABASE_URL_UNPOOLED="<validation branch url>" npm run db:migrate
   ```
   Check the migration output for the deal-duplicate notice.
5. Re-run the audit and compare. Resolve any duplicate deal groups and all human-confirmation items in section 8. Do not bulk-verify title locations.
6. Deploy the working tree to a validation environment connected to the validation branch and re-run the full QA set, including:
   ```bash
   node scripts/qa-data-integrity-repair.mjs
   node scripts/audit-database-integrity.mjs --details
   ```
7. Review the diff with the owner. Only after validation passes and the owner approves a separate production backup/migration/deployment plan may production migration 062 be applied. This report does not authorize production deployment, merge or push.
