# VIP Motors — Database Repair Plan

**Date:** 2026-12-23
**Migration added:** `db/migrations/062_title_integrity_verification.sql`
**Validation target:** Neon branch `vip-title-audit-validation-2026-12-23` (`br-aged-tree-bbuj832a`), project `vip-motors-db` (`jolly-dawn-91209052`)
**Production:** `br-frosty-king-bby0nfn7` — **do not apply**

> Execution status: this plan was implemented and verified on the local QA database and a fresh disposable database. The Neon validation branch was not reachable from this environment, so no Neon record or schema was changed. Run the commands in section 5 on the validation branch after saving its connection string as the project secret `DATABASE_URL_UNPOOLED`.

## 1. Repair principles

- Additive migrations only; no table, row, document, history or identifier is deleted.
- Every data change is transactional and limited by an explicit `WHERE` condition.
- Ambiguous records stay unchanged and are flagged for human review.
- The application enforces the same rules as the database backstop so defects cannot be recreated.
- No production access, merge or deployment.

## 2. Issues and exact corrections

### RP-01 — Physical title location verification had no evidence

- **What is wrong:** `title_records.physical_location_verified` could be true without a verification time, verifier, notes or evidence. New records, title edits and most movements set it to true automatically.
- **Why it is wrong:** a populated location string does not prove the paper title is physically there. It blocks real custody work and hides missing titles such as the Tahoe.
- **Affected records:** every title record the application created or moved; on the owner's baseline, 109 unverified, 108 populated, 1 missing, 6 verified. Local QA: 5 title records with `physical_location = NULL`, 1 legacy verified row.
- **Type:** schema + business logic + UI.
- **Proposed correction (implemented):**
  - Add `physical_location_verified_at`, `physical_location_verified_by`, `physical_location_verified_by_name`, `physical_location_verification_notes`, `physical_location_verification_attachment_id` to `title_records`.
  - Backfill only provenance for existing `verified = true` rows: timestamp from `physical_location_updated_at` / `updated_at`, note saying evidence was not recorded before the new fields existed. Do not change the boolean.
  - Add check constraint `title_records_verified_requires_location`: verified rows need a real location (not blank, not Unknown/Needs Verification) and a verification time. Added `NOT VALID`, validated only when existing data permits.
  - Application: new title records unverified; title edits and movements clear verification and evidence; explicit `POST /api/vehicles/:id/title-operations` action `verify_location` requires notes or an attached evidence document and records actor/time; receive/return/file and handoff acknowledgment record actor/time/note; UI adds a verification form and displays verification details.
- **Risk:** low/medium. Existing verified flags are preserved. A record with `verified = true` and an invalid location would remain untouched because the check is `NOT VALID` until valid.
- **Human confirmation required:** yes, for each of the 109 baseline unverified/missing records if someone wants them verified. The system must not bulk-verify them.
- **Verification:** `scripts/qa-data-integrity-repair.mjs` checks 11–17; `scripts/qa-title-operations.mjs` 41/41; `scripts/qa-unified-title-operations.mjs` 44/44; `scripts/qa-title-custody.mjs` 29/29; database check constraint tested directly.

### RP-02 — Duplicate or reassigned deal records

- **What is wrong:** `syncDealForVehicle` could create a second deal row for an existing deal number, could take a deal linked to another vehicle, and could leave the previous deal still pointing at the vehicle. `deals` had no uniqueness constraint.
- **Why it is wrong:** deal numbers appeared in more than one record and could attach the wrong vehicle/customer to a sale.
- **Affected records:** all `deals` rows; reported baseline had 6 deals and no duplicate groups.
- **Type:** schema + business logic.
- **Proposed correction (implemented):**
  - Validate before write: reject a selected deal linked to another vehicle or another customer; reject duplicate normalized deal numbers; reuse an unlinked matching deal; update the existing vehicle deal row instead of inserting; detach the old deal link without deleting the deal row.
  - Add unique index `deals_number_unique` on `lower(btrim(deal_number))` where the number is not blank. The migration checks for duplicate groups first; if any exist it raises a notice and skips index creation so records are preserved for review.
  - Queue/vehicle merge handles deals explicitly and avoids duplicate normalized numbers on the merged primary; conflicts are left for review.
- **Risk:** low. Index creation is conditional. No deal row is deleted or renumbered by the migration.
- **Human confirmation required:** only if the migration reports duplicate deal-number groups. Then choose the surviving deal for each group manually.
- **Verification:** QA suite checks 4–9 and 18; existing `qa-vehicle-management.mjs` 40/40; `qa-customer-deal-numbers.mjs` 25/25.

### RP-03 — Sold vehicles with no deal / wholesale vehicles receiving retail deals

- **What is wrong:** a vehicle could be saved as `sold` with no deal number, and a `wholesale` vehicle with a deal number created a retail `deals` row.
- **Why it is wrong:** a retail sale without a deal breaks reporting and title/customer linkage; wholesale dealer transfers are not retail sales.
- **Affected records:** the 4 remaining sold vehicles from the owner's baseline were not changed. The 8 wholesale vehicles stay `wholesale`.
- **Type:** business logic.
- **Proposed correction (implemented):** `validateVehicleInput` requires `deal_number` when `status = 'sold'`. `syncDealForVehicle` skips creating a new deal row for `wholesale`, while keeping the vehicle's reference number and any existing history. Existing records are not rewritten by migration 062.
- **Risk:** low. Existing sold vehicles without deals remain visible in the audit and require human review.
- **Human confirmation required:** yes for the 4 sold vehicles and the Lincoln MKZ transaction type. Do not copy or invent deals/customers.
- **Verification:** QA suite checks 3, 4 and 9.

### RP-04 — Deal-level document association missing

- **What is wrong:** `attachments.entity_type` allowed vehicle, title record, title transaction, customer, dealer, expense, etc., but not `deal`.
- **Why it is wrong:** deal documents had to be attached to another record, which caused ambiguity and duplicate uploads.
- **Affected records:** none changed; existing attachments keep their current entity type and IDs.
- **Type:** schema + application + document authorization.
- **Proposed correction (implemented):** migration 062 adds `deal` to `attachments_entity_type_check`; `lib/attachments.ts` adds parent-location lookup, existence check, upload support and customer document listing; `lib/document-paths.ts` adds the entity type. Files remain stored once under `vip-motors/attachments/deal/<dealId>/`.
- **Risk:** low.
- **Human confirmation required:** no.
- **Verification:** QA suite check 10 (upload and list for a deal). Fresh migration applies cleanly.

### RP-05 — No repeatable database reconciliation audit

- **What is wrong:** existing QA suites test workflows but did not produce a cross-table integrity inventory.
- **Why it is wrong:** reconciliation findings could not be reproduced or compared before/after.
- **Type:** tooling.
- **Proposed correction (implemented):** `scripts/audit-database-integrity.mjs`, read-only, 24 checks, optional `--details` and `--json`. It never writes data.
- **Risk:** none (SELECT only).
- **Human confirmation required:** no.
- **Verification:** run on local QA and fresh DB; results recorded in the report.

### RP-06 — Ambiguous baseline records (no automatic change)

| Record | Finding | Plan | Human confirmation |
| --- | --- | --- | --- |
| 2023 Chevrolet Equinox `3GNAXHEG5PL167379` | Sold, title completed, physical location populated but not verified, customer not established | Leave unchanged. Query with audit; validate location through the new verification flow once a person confirms; do not create a deal/customer until sale evidence exists | Yes |
| 2016 Buick Encore `KL4CJBSB4GB743192` | Sold, title at BMV/pending, CVR custody verified | Leave unchanged; confirm BMV submission/title record and whether a retail deal exists in legacy data | Yes |
| 2019 Ford Fusion `3FA6P0D99KR184667` | Sold, awaiting original title, physical location VIP Motors IN, not verified | Leave unchanged; investigate title source and sale status before any correction | Yes, priority |
| 2017 Lincoln MKZ `3LN6L5E90HR660519` | Sold, customer Legacy Auto Motor LLC, location not verified | Do not classify as wholesale automatically. Leave status/type unchanged and flag for review | Yes |
| 2017 Chevrolet Tahoe `1GNSCBKC5HR164541` | In inventory, waiting to receive, physical location and custodian NULL | Leave unchanged. Create/record the actual custody once the source is confirmed; then verify with evidence | Yes |
| 109 unverified title locations | Populated but not verified | Leave boolean false. Staff verify each record through the new workflow | Yes, per record |
| 8 wholesale vehicles | Confirmed wholesale | Preserve status. No retail deals created | No (already confirmed) |
| Duplicate deal numbers (if any) | Migration reports count only | Review `--details` list and choose one surviving deal per number | Yes |

## 3. Migration safety and rollback

- Migration file: `db/migrations/062_title_integrity_verification.sql`.
- Applied by the existing ordered runner `scripts/migrate.mjs` inside a transaction and recorded in `schema_migrations`.
- Safe to re-run: all `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, conditional constraint creation.
- Rollback notes are included at the bottom of the migration. The columns and indexes can be dropped only after confirming no application data depends on them.
- The migration does not update vehicle statuses, deal rows, customer records, title statuses, documents or historical transactions.
- Before applying on Neon, run the read-only audit and take a branch backup / snapshot.

## 4. Application files changed for this repair

- `db/migrations/062_title_integrity_verification.sql` (new)
- `lib/deals.ts`
- `lib/vehicles.ts`
- `lib/titles.ts`
- `lib/title-operations.ts`
- `lib/vehicle-management.ts`
- `lib/attachments.ts`
- `lib/document-paths.ts`
- `app/api/vehicles/[id]/title-operations/route.ts`
- `components/TitleOperationsPanel.tsx`
- `scripts/audit-database-integrity.mjs` (new)
- `scripts/qa-data-integrity-repair.mjs` (new)
- `scripts/qa-title-custody.mjs`, `scripts/qa-title-operations.mjs`, `scripts/qa-unified-title-operations.mjs` (test contract updates)

## 5. Exact commands for the Neon validation branch

Use the **validation branch** connection string only. Save it in Freebuff under Settings → Project settings → Secrets as `DATABASE_URL_UNPOOLED` (and optionally `DATABASE_URL`).

```bash
# 1. Read-only baseline evidence
node scripts/audit-database-integrity.mjs --details

# 2. Back up/snapshot the validation branch in Neon (console), then apply migrations
npm run db:migrate

# 3. Re-run the audit and compare
node scripts/audit-database-integrity.mjs --details

# 4. Optional machine-readable evidence
node scripts/audit-database-integrity.mjs --json > validation-audit-after.json
```

Do not run these commands against the production branch.

## 6. Production approval conditions

Production is **not ready** until:

1. Migration 062 is applied and audited on the validation branch.
2. Duplicate deal-number groups (if reported) are resolved by a person.
3. The 4 sold vehicles and the Tahoe/MKZ cases receive human decisions.
4. The 109 unverified title locations are reviewed by staff using the evidence workflow; no bulk verification.
5. The full QA set, including the new integrity repair suite, passes on the validation deployment.
6. A separate backup and deployment approval is obtained for production.
