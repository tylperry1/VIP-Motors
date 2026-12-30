# VIP Motors — Physical Title Location Workflow Redesign

QA-only implementation. No production data changes, no production deployment, no push to `main`, no new migration, and no commit (changes remain uncommitted in this workspace).

## 1. Root cause of the conflicting location information

The application mixed four separate concepts:

1. **Dealership/location assignment** — `vehicles.dealership_location_id` / `title_records.title_location` / `title_transactions.new_location` were treated as if they described where the paper title physically was.
2. **Physical title custody** — `title_records.physical_location`, `physical_custodian` and verification fields existed but were not always authoritative.
3. **Title processing status** — stage/status helpers were allowed to move physical custody and auto-verify it.
4. **Location verification** — verification was effectively inferred from a location value instead of being an explicit state.

Specific defects found in the audit:

- Vehicle overview fell back to legacy `title_location` (a dealership/location name) when `physical_location` was empty, so it displayed a dealership while the physical location was actually unknown.
- `completeTitleStageAction` accepted a dealership fallback and auto-marked the location verified; the receive/return forms defaulted to the dealership/filing cabinet.
- `createTitleTransaction` defaulted `title_received` and `bmv_return` to a dealership/location and fell back to `title_location`; it also did not consistently distinguish a physical location snapshot from a legacy location.
- Next-action logic checked “verify physical title location” before the original title was received and after BMV submission, and the engine treated any unverified title as unknown.
- A stale `title_transactions.next_required_action` could override the live engine result.
- Transaction mapping fell back to legacy `new_location` / `title_holder`.
- A pending handoff/mailed title was recorded at its destination before receipt was confirmed.
- Uploading a scanned original title was not cleanly separated from confirming physical receipt.

## 2. Existing fields and relationships reused

No new tables or columns were added.

| Purpose | Existing data |
| --- | --- |
| Authoritative current physical title location | `title_records.physical_location`, `physical_location_type`, `physical_location_details` |
| Authoritative current custodian | `title_records.physical_custodian`, `physical_custodian_type`, `physical_custodian_user_id`, `physical_custodian_contact_id`, `physical_custodian_details` |
| Verification | `title_records.physical_location_verified`, `physical_location_verified_at`, `physical_location_verified_by`, `physical_location_verified_by_name`, `physical_location_verification_notes`, `physical_location_verification_attachment_id` |
| Per-transaction snapshot | `title_transactions.physical_location`, `physical_location_type`, `physical_location_details`, `physical_custodian`, `physical_custodian_type`, `physical_location_updated_at` |
| Receipt confirmation | `title_records.original_title_received`, receipt date/recorded-by fields and the existing title-receipt action; `title_transactions.processing_status` |
| Location history | `title_movements` (previous/new location and custodian, actor, reason, notes, timestamps, handoff/ack fields, `new_location_details` JSON), `title_processing_history`, `audit_log` |
| Verification exception | `title_exceptions` with exception type `title_location_unknown` and `title_exception_events` |
| Documents | `attachments` linked to the vehicle and/or title transaction; surfaced by `GET /api/title-custody/options?vehicle_id=...` |
| Dealerships, offices and custody locations | `locations` (`location_type = 'dealership'`), `bmv_locations`, `title_custody_locations` |
| Permissions and scope | existing roles (title processors and administrators can update/verify) and dealership access scope from existing auth/scope helpers |

Legacy `title_records.title_location` and `title_transactions.new_location` are now explicitly legacy dealership/location fields. They are **not** used as fallbacks for physical title location.

## 3. Data mapping changes

- `lib/vehicle-workspace.ts`: the latest transaction uses the authoritative title record bundle for location, custodian and verification. Historical transactions use only their own `physical_location` / `physical_custodian` snapshot, preventing an old transaction from overwriting or displaying another title's current location. Added `physicalLocationVerificationStatus`, `originalTitleReceived` and supporting-document metadata to the bundle.
- `lib/titles.ts`: removed physical-location sync from legacy `title_location`; removed the dealership fallback for `title_received` and `bmv_return`; require explicit locations for those events.
  - `title_received`: records explicit receiving location/custodian, sets `original_title_received`, and writes a movement.
  - `bmv_submission`: maps the selected BMV office or `In Transit` when tracking/mail is used.
  - `bmv_return`: uses `returned_to_dealership` processing status and records the actual receiving location/employee.
  - `customer_title_transfer`: records `Customer`, delivery method, date and recipient.
  - `title_sent` / `dealer_handoff`: sets current physical location to `In Transit`; the destination is stored in history details and is not treated as arrived.
  - Every movement writes previous/new location and custodian, actor, reason, notes, tracking/delivery/recipient details and verification metadata into `title_movements.new_location_details`.
- `lib/title-operations.ts`:
  - `completeTitleStageAction` requires an explicit location and explicit verification choice; it never defaults to dealership or auto-verifies. It accepts verification date/by/notes, updates the authoritative record, and syncs the latest transaction snapshot/status so overview and transaction stay consistent.
  - `resolveTitleLocation` supports `unknown`, explicit `verification_status`, verification date/by, documents, exception handling, historical-transaction guard (only the latest transaction can update active location) and movement history. Accepts active dealerships, BMV offices and custody locations as valid physical locations without assuming any of them is the current location.
  - `acknowledgeTitleMovement` confirms destination receipt, sets the destination from the pending handoff details, marks it verified and appends an acknowledgment movement.
  - `recordTitleMovement` records pending handoffs as `In Transit` with `handoff_destination` in details.
  - `buildingNextActions` and location logic no longer infer physical movement from unrelated status changes or document uploads.
- `lib/title-custody.ts`: added the four-state verification helper (`verified`, `unverified`, `unknown`, `verification_required`), labels/tones and vehicle document options.

## 4. Status calculation changes

- Four independent states:
  - **Physical title location** — where the paper title is; `Unknown / Needs Verification` when not recorded.
  - **Current custodian** — separate person/party, never derived from location.
  - **Title status** — receipt, BMV submission/awaiting, return, delivery and filing state.
  - **Location verification** — derived by `titleLocationVerificationStatus`:
    - `verified`: a real location exists and is explicitly verified.
    - `verification_required`: location missing with an open `title_location_unknown` exception or receipt confirmed with no location; or a real location with an open exception.
    - `unknown`: missing and no verification trigger.
    - `unverified`: real location recorded but not verified.
- Selecting a saved dealership/location never auto-verifies it. Verification requires an explicit verified status plus notes/confirmation.
- Next-action rules in `lib/next-action-engine.ts` and `buildingNextActions`:
  - Original not received → `Obtain original title`.
  - Original received and location unknown/unverified → `Verify physical title location`.
  - Verified location → no `Verify physical title location` action.
  - BMV submitted/awaiting/returned → BMV workflow actions, not location verification.
  - Unrelated document upload does not resolve the physical-location requirement; it only prompts or leaves receipt confirmation and location verification as separate steps.
- The live engine action is preferred over a stale transaction `next_required_action`.

## 5. Interface changes

- `components/TitleLocationResolver.tsx` is now one contextual **Update Physical Title Location** form:
  - Actual physical location (saved location/dealership/BMV/person/new/unknown) or add when authorized.
  - Separate current custodian (keep/set/manual).
  - Verification status (`Verified`, `Unverified`, `Unknown`, `Verification required`), date verified, verified by, optional notes and supporting document.
  - Verified selection requires confirmation notes; no auto-verification when a saved location is selected.
  - Reloads saved options whenever opened and shows the current authoritative location/custodian/verification.
- `app/(app)/vehicles/[id]/page.tsx`: overview shows physical title location, current custodian and four-state verification from the authoritative bundle; removed legacy `title_location`/`title_holder` fallbacks; warning text changes with state; all location actions scroll to the unified resolver.
- `components/TransactionWorkspaceList.tsx`: removed the duplicate custody-transfer widget; added verification status and details to the overview and Location & Custody tab; primary action is **Update Physical Title Location**; transaction history displays verification, tracking, delivery/recipient and document links.
- `components/TitleOperationsPanel.tsx`: replaced the old custody transfer widget with the unified resolver; composite receive/return/file forms now include verification fields and no longer default to Filing Cabinet; status badge uses the four-state helper.
- `components/TitleActivityForm.tsx`: removed dealership defaults for receipt/return and requires explicit locations.
- `components/TitleRecordForm.tsx`: legacy office/location field is labeled as legacy, not physical custody.
- `app/api/title-custody/options/route.ts`: accepts `?vehicle_id=` and returns vehicle/title documents for supporting evidence.

## 5a. Review-pass fixes

A fresh review of the uncommitted changes found and fixed these gaps:

- Explicit `Unverified`, `Unknown` or `Verification required` now clears a stale verified flag instead of keeping it.
- A custodian-only update writes a `title_movements` row (same location, old → new custodian) and keeps verification.
- Re-saving the same location name and type does not count as a move, so metadata normalization does not clear verification.
- `verifyTitleLocation` now appends verification history, updates the latest transaction snapshot and closes open location exceptions.
- Handoff acknowledgment now locks the movement, rejects a movement that is not a pending handoff and rejects a second acknowledgment. It resolves open location exceptions and syncs the active transaction even when the movement has no transaction id.
- `recordTitleMovement` rejects a historical transaction id, defaults to the latest transaction for the snapshot, stores verification metadata in movement history and closes location exceptions when verifying.
- `completeTitleStageAction` stores the real resolved location type (dealership, BMV or saved location), closes location exceptions on verification and no longer passes unused SQL parameters.
- Location updates without an explicit transaction id update the latest transaction snapshot so overview and transaction stay consistent.
- `awaiting_documents` now asks to verify the physical location when receipt is confirmed and the location is unknown or unverified.
- Removed the unused `TitleCustodyTransfer` component (replaced by `TitleLocationResolver`).

## 6. Location history implementation

Every event writes an append-only `title_movements` row (never overwriting history) with:

- previous/new physical location;
- previous/new custodian;
- date/time, releasing and receiving employee;
- reason and notes;
- tracking number, delivery method, recipient, handoff destination (in `new_location_details`);
- verification status, verification date, verifier and verification notes;
- attachment link when a document supports the change.

Pending handoffs/mailed titles record **QA North Motors → In Transit** with `handoff_destination` and a pending acknowledgment badge. **Acknowledge receipt** sets the destination, marks it verified, updates the latest transaction snapshot and appends an `In Transit → destination` acknowledgment movement. Verification changes also close/reuse the existing `title_location_unknown` exception and write exception/processing/audit history.

## 7. QA results

Script: `scripts/qa-physical-title-location.mjs`  
QA database: isolated local `vip_qa` on `127.0.0.1:55432`; server on `127.0.0.1:3001`.  
Result file: `artifacts/physical-title-location-qa/results.json`  
Final run: **218 passed, 0 failed**.

The script covers login for master admin, title processor, office employee, dealership admin and out-of-scope employee; then scenarios A–K with assertions for bundle data, vehicle overview HTML, title transaction HTML, next actions, history, documents, permissions and final consistency between overview, transaction and latest history:

| Scenario | Result | Verified outcome |
| --- | --- | --- |
| A — unknown physical title location | Pass | Overview and transaction both show `Unknown / Needs Verification` + `Verification required`; next action `Verify physical title location`; processor/admin can verify; after verification both show verified with no outdated warning. |
| B — dealership assigned, original not received | Pass | Dealership is not used as physical title location; next action `Obtain original title`. |
| Scanned title upload / separate receipt | Pass | Upload attaches to the vehicle and does not confirm receipt, set location or verify; separate receipt confirmation sets `original_title_received` without inventing location/verification; next action then becomes `Verify physical title location`. |
| C — original received at dealership | Pass | Explicit dealership location and custodian recorded; verification required (not auto-verified); next action `Verify physical title location`; history records receipt. |
| D — received by specific employee and verified | Pass | Location/custodian (`QA Title Processor`), verification date/verifier stored; next action advances to `Prepare BMV submission`; no outdated verification warning. |
| E — submitted to BMV | Pass | BMV office location/custodian, pending BMV next action, submission movement details and matching transaction snapshot. |
| F — returned from BMV | Pass | Receiving location/employee recorded, status `returned_to_dealership`, next action `Complete transaction`; movement preserves BMV → receiving location. |
| G — transferred between dealerships | Pass | Pending handoff shows `In Transit` at origin custodian until acknowledgment; acknowledgment moves to destination and verifies; history shows origin → In Transit → destination receipt. |
| H — mailed awaiting delivery | Pass | Shows `In Transit` with tracking and destination in history, not arrived; receipt confirmation action remains pending. |
| I — delivered to customer | Pass | `Customer` location, delivery method/date/recipient and preserved history. |
| J — multiple title transactions | Pass | Old transaction retains its own snapshot; only the latest transaction updates active location; overview and latest transaction agree. |
| K — existing location exception | Pass | Existing `title_location_unknown` exception drives `Verification required`; resolving with verified location closes it and records verification history. |
| Permissions | Pass | Title processor and dealership admin can update/verify; office employee and unauthorized employee are blocked; out-of-scope employee cannot view the bundle; North processor cannot update South vehicle. |
| Final consistency A–K | Pass | Overview, title transaction and latest history match for location, custodian and verification state. |

Note: the QA fixtures are left in isolated `vip_qa` for screenshot review (`--keep`).

## 8. Screenshots

All screenshots are captured from the running QA app using the seeded QA fixtures.

- [01 — B overview: unknown location, verification required, next action Verify physical title location](artifacts/physical-title-location-qa/screenshots/01-B-unknown-verification-required-overview.png)
- [02 — B title transaction location view](artifacts/physical-title-location-qa/screenshots/02-B-title-transaction-location.png)
- [03 — Update Physical Title Location form](artifacts/physical-title-location-qa/screenshots/03-update-physical-title-location-form.png)
- [04 — D overview: verified location and no outdated warning](artifacts/physical-title-location-qa/screenshots/04-D-verified-overview.png)
- [05 — H overview: mailed / In Transit](artifacts/physical-title-location-qa/screenshots/05-H-in-transit-mailed-overview.png)
- [06 — H title transaction Location & Custody history: In Transit with tracking](artifacts/physical-title-location-qa/screenshots/06-H-title-transaction-history.png)
- [07 — G overview: inter-dealership transfer history and verified destination](artifacts/physical-title-location-qa/screenshots/07-G-interdealership-transfer-history.png)
- [08 — I overview: delivered to customer](artifacts/physical-title-location-qa/screenshots/08-I-delivered-to-customer.png)
- [09 — J multiple title transactions](artifacts/physical-title-location-qa/screenshots/09-J-multiple-title-transactions.png)

## 9. Checks

- `npm run typecheck` — passed.
- `npm run build` — passed.
- `node scripts/qa-physical-title-location.mjs` — **218/218 passed**.
- No migration, deployment, push, or commit was performed.
