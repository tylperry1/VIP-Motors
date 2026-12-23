# VIP Motors — Title Processing, Tracking & Location System Audit

**Date:** 2026-12-18 · **Type:** Audit-only architecture and workflow review
**Scope:** Entire title-processing system — schema, backend services, APIs, pages and workflows.
**Rule followed:** No feature added, no screen redesigned, no schema or migration changed, no data changed, no deploy, no commit/push.

## How this audit was done

- Read all 53 migrations (`db/migrations/001`–`053`) and the current `PLATFORM.md` table inventory.
- Read the backend services that own title data: `lib/titles.ts`, `lib/title-operations.ts`, `lib/title-operations-workflows.ts`, `lib/title-deadlines.ts`, `lib/transfers.ts`, `lib/vehicles.ts`, `lib/bmv-documents.ts`, `lib/insurance.ts`, `lib/earnings.ts` (title/Bmv-submission parts), `lib/dashboard-priority.ts`, `lib/constants.ts`, `lib/title-workspace.ts`.
- Read the API routes under `app/api/vehicles/[id]/*`, `app/api/title-operations/*`, `app/api/transfers/*`, `app/api/bmv/*`, `app/api/insurance/*`, `app/api/deals/route.ts`.
- Read the vehicle page and panels: `app/(app)/vehicles/[id]/page.tsx`, `components/TitleOperationsPanel.tsx`, `components/TitleManagementPanel.tsx`, `components/TitleRecordForm.tsx`, `components/TitleActivityForm.tsx` and list pages (`/vehicles`, `/title-records`, `/transfers`, `/title-deadlines`, `/bmv-documents`, `/customers/[id]`).
- Used the earlier baseline QA run in this project (1,222 passing checks, 17 completed suites) as behavioural evidence only. No new destructive testing was done in this pass; no production data was touched.
- Method: trace **who writes each field**, and compare the same real-world fact across tables. Everything below is taken from code and schema. Where the answer needs an owner decision or legal verification, it is labelled.

Evidence shorthand: `M016` = `db/migrations/016_simple_title_manager.sql`, and so on. Finding IDs are `TS-nn`.

---

# A. Executive summary

The platform has a **strong data-collection layer** and a **weak process layer**.

- Client, vehicle, contact, dealer, transaction, movement, exception, document and deadline records are well modelled and auditable. History tables and snapshots are good.
- The core problem is that the system has **no single spine**. One title job is spread across **five independent sub-systems** that each have their own status, their own dates, their own BMV fields and their own completion signal:
  1. **Title record / Title Transaction panel** on the vehicle (`title_records` + `title_transactions` + `title_movements` + `title_processing_history` + `title_exceptions`).
  2. **BMV Document Center** (`bmv_workflows` + requirements + requirement documents).
  3. **Customer Title Transfers & Deadlines** (`customer_transfers` + tag/deadline/payment/completion tables).
  4. **Insurance Total Loss** (`insurance_total_loss_details` + `insurance_activity`).
  5. **BMV submissions & earnings** (`title_bmv_submissions` + `employee_title_earnings`).
- **Status is stored in 8 or more fields across six tables** for the same title job (`title_records.processing_status`, `title_records.title_status`, `title_bmv_submissions.bmv_status` and `.status`, `bmv_workflows.status`, `customer_transfers.status`, `insurance_total_loss_details.stage` and `.settlement_status`, `title_exceptions.status`). The code links some of them by hand on some paths, and forgets on others. Real divergences are shown in TS-02 and TS-07.
- **Physical title location is stored in two current fields plus three history tables.** A movement changes one field, a transaction changes the other, and a transfer completion changes a third. `title_status` and `processing_status` are both maintained in parallel for the same record even though one was meant to replace the other.
- **One vehicle has exactly one title record** (`title_records.vehicle_id UNIQUE`, M016). Therefore the requested "each title transaction has its own lifecycle" is **not implemented**. Every transaction on a VIN reads and writes the same stage, assignee, custody, checklist, next action and follow-ups. The "All Title Transactions" list shows the vehicle-level status on every transaction row.
- **Deal numbers live in six places** with no foreign key from transactions, transfers or title records to `deals.id`.
- **Documents cannot be linked**. `attachments` rows have one `entity_type` + `entity_id`; there is no link table and no deduplication. The vehicle checklist decides "present" by matching the requirement name against file names in a text heuristic, and it ignores documents uploaded in the BMV Document Center.
- **State requirements are spread over three unrelated tables**, and on a fresh database the general title checklist (`title_document_requirements`) and BMV templates (`bmv_workflow_templates`) are **empty** — they only exist after an admin creates them. Insurance has a third checklist (`title_state_brand_rules`, seeded identically for IN/OH/KY with a "verify" note).

**Most significant sources of complexity**

| # | Source | Effect on staff |
| --- | --- | --- |
| 1 | Five parallel sub-systems, no shared key, no shared status | Same job must be updated in 2–4 places; statuses disagree |
| 2 | Status duplicated at vehicle level, legacy level, submission level, workflow level, transfer level, insurance level | "What is the status?" has several answers |
| 3 | Vehicle-level lifecycle only | A VIN with two title jobs (for example dealer acquisition, then retail sale) cannot track them separately |
| 4 | Two title-location fields and six location dictionaries | Confusing labels; wrong "current location" shown to staff |
| 5 | No shared document link; three requirement sources; filename matching | Duplicate uploads; "missing document" warnings that are wrong |
| 6 | Overloaded vehicle page (6 cards, nested panels, 4 tabs, 22 buttons inside the title panel) | Staff must scroll and guess where to act |
| 7 | Every stage field, next action, follow-up, waiting-on, assignee is manual | Repeated entry; stale next actions |
| 8 | Customer transfer completion updates a different status field than the title panel | Completed customer transfer can stay "not completed" for the title workflow |

**Verdict for this audit:** The current title system is **over-layered and disconnected**. It should not receive more features. It needs a **consolidation pass** that makes one record the spine (the title transaction), derives status where possible, and keeps history append-only.

Full findings: TS-01 to TS-20. Phased plan: section 17. Items that need owner decisions: section 18.

---

# B. Current architecture map (`A`)

## B1. Records and their owners

```
                       CONTACT (contacts, contact_roles)  [M030]
                        /                         \
                 CUSTOMER (customers)          DEALER (dealers)
                    | customer_vehicles          |
                    | (history)                  |
                    v                            v
                 VEHICLE (vehicles)  <--- deals (deals, deal_number text)
                 |  dealership_location_id -> locations (is_dealership)
                 |  vehicle_location_id    -> locations
                 |  customer_id, deal_id, deal_number
                 |
     +-----------+---------------------------------------------------+
     |                                                                |
 TITLE RECORD  title_records  (UNIQUE vehicle_id, one per vehicle)   |
   title_status (8)          processing_status (23)                  |
   title_transaction_type (1 of 6 categories, latest wins)           |
   assigned_employee_id, next_required_action, action_due_date       |
   waiting_on, waiting_reason, follow_up_date, last_follow_up_at     |
   title_location(+id)  physical_location  physical_custodian(+id)    |
   filed_at, final_disposition                                       |
     |                                                                |
     +--> title_transactions (append-only event log, many per vehicle)
     |        transaction_type (13 event types) + title_transaction_type (6)
     |        previous/new location(+ids), holders, BMV office + snapshots
     |        customer_transfer_id -> customer_transfers
     |                                                                |
     +--> title_movements (append-only custody log, many per vehicle) |
     |                                                                |
     +--> title_processing_history (stage changes, trigger-written)   |
     |                                                                |
     +--> title_exceptions + title_exception_events                   |
     |                                                                |
     +--> title_bmv_submissions (one per bmv_submission transaction)  |
     |        bmv_status (4), proof fields, earnings_id               |
     |        --> employee_title_earnings (unique submission_id)      |
     |                                                                |
     +--> attachments (polymorphic, entity_type='title_record' etc.)  |
                                                                      |
 OTHER SYSTEMS (separate tables, same vehicle, no FK between them) ---+
   customer_transfers  status(6), dates, bmv_receipt, deadlines, tag,
        payment_status, completion -> title_completion_records
        + temporary_tag_records + title_deadline_calculations
        + title_deadline_overrides + title_deadline_payment_records
        + title_deadline_activity_history
        -> on complete: inserts title_transactions + updates title_records
   bmv_workflows  status(7), requirements snapshot, bmv_location snapshot,
        submission_date, receipt_number, tracking_number, return_date
        (vehicle_id nullable, also standalone)
   insurance_total_loss_details  stage, settlement, disposition,
        physical_title_location, next_required_action, follow_up_date
        -> sets title_records.processing_status to the SAME stage string
        + insurance_activity + title_brand_records
   title_submission_batches + items (draft -> submitted per ready_for_bmv)
   title_document_requirements + title_document_overrides  (checklist config)
   title_state_brand_rules (IN/OH/KY insurance checklist JSON)
   bmv_locations directory, locations directory, title_custody_locations
```

## B2. Who reads and writes what

| Fact | Stored in | Written by | Read by |
| --- | --- | --- | --- |
| Processing stage | `title_records.processing_status` | `updateTitleOperations` (panel PATCH), `completeTitleStageAction` (receive/return/file), `createTitleTransaction` (maps event), `updateTitleRecord` (maps legacy status), `bulk` stage action, `insurance.create/update`, `earnings.updateBmvStatus` | dashboard priority, `/vehicles` filters, workspace views, title ops bundle, reports, batches, searches |
| Legacy title status | `title_records.title_status` | written with `processing_status` on most paths through `PROCESSING_STAGE_LEGACY_STATUS` (title panel, stage actions, title transaction, title record edit, earnings BMV status). **Insurance create/update writes only `processing_status`; transfer completion writes only `title_status`.** | `/title-records` list, vehicle filters, dashboard counts |
| BMV outcome | `title_bmv_submissions.bmv_status` | `earnings.updateBmvStatus` (also rewrites `processing_status`) | dashboard "rejected" checks, filters, earnings |
| BMV workflow status | `bmv_workflows.status` | `bmv-documents.ts` (template workflow) | BMV Document Center only (plus checklist name list) |
| Customer transfer status | `customer_transfers.status` | `transfers.ts`, `completeTitleTransfer` | `/transfers`, `/title-deadlines`, dashboard deadlines, customer profile |
| Insurance stage | `insurance_total_loss_details.stage` and the same string in `title_records.processing_status` | `insurance.ts` | Insurance workspace + shared history |
| Current title location (A) | `title_records.title_location` + `title_location_id` → `locations` | `createTitleTransaction`, `updateVehicle` (only when still at the original dealership), `updateTitleRecord`, `applyCustomerTransferCompletion`, location rename in `lib/locations.ts` | vehicle filters, title lists, bundle |
| Current title location (B) | `title_records.physical_location` + `physical_custodian` | `updateTitleRecord` (only fills when blank), `createTitleTransaction` (derived), `recordTitleMovement`, `completeTitleStageAction`, `acknowledgeTitleMovement`, insurance create/update (`physical_title_location` → `physical_location`) | title ops Overview/Activity, `/vehicles` physical-location filter, dashboard |
| Custody events | `title_movements` | `recordTitleMovement`, `completeTitleStageAction`, `createTitleTransaction` | Activity tab, timeline |
| Deal number | `deals.deal_number`, `vehicles.deal_number`, `title_records.deal_number`, `customer_transfers.deal_number`, `bmv_workflows.deal_number`, `title_bmv_submissions.deal_number` (snapshot) | `vehicles.create/update` → `syncDealForVehicle`; transfer copies from vehicle; title record copies from vehicle; submission snapshots | list pages, customer profile, transfer, earnings |
| Required documents | `title_document_requirements` (no seed rows), `bmv_template_requirements` → `bmv_workflow_requirements` (snapshot), `title_state_brand_rules.document_checklist` (insurance only) | admin APIs (title requirements API is list/create only; no UI page calls it; insurance console; BMV templates pages) | title ops checklist, BMV workflow detail, insurance workspace |
| Physical documents | `attachments` (11 entity types) | AttachmentManager, BMV requirement upload, insurance docs, receipts, payment proofs | per-owner lists only; merged on customer profile and vehicle title panel for vehicle/title_record/title_transaction only |
| Deadlines | `customer_transfers` tag fields + `title_deadline_calculations`; `title_records.action_due_date`; `title_records.follow_up_date`; `title_aging_settings` | transfers/deadline APIs; title ops panel | dashboard priority, `/title-deadlines`, `/vehicles` filters |
| Completion | `title_records.processing_status` (`completed`/`filed_stored`); `title_records.title_status='completed'`; `customer_transfers.status='completed'`; `title_completion_records`; legacy `title_completions` (trigger) | different writers | different lists (see TS-10) |

## B3. Surfaces (pages + APIs)

| Surface | Page | Main APIs | What it claims to own |
| --- | --- | --- | --- |
| Vehicles & Titles | `/vehicles` (12 workspace views, 16 filters), `/vehicles/[id]`, `/vehicles/new`, `/vehicles/import` | `/api/vehicles*`, `/api/vin/decode` | Vehicle master, title transaction panel, history, documents upload, expenses, transfers, BMV workflows, deadlines (all on one page) |
| Title Records (legacy) | `/title-records` | — (server page) | One row per vehicle title record with legacy `title_status` |
| Title Transactions workspace | `/vehicles?view=all_title_transactions` | `/api/title-operations/search` (used by ops search) | "Each title transaction with its own identifier" — but status shown is vehicle-level |
| Title Operations | panel on `/vehicles/[id]` `#title-operations`; dashboard; `/api/title-operations/*` | title-operations, batches, bulk, export, reports, settings, locations, document-requirements | Lifecycle, custody, exceptions, checklist, proof, batches |
| BMV Document Center | `/bmv-documents` + workflows, templates, states, library | `/api/bmv/*` | Templates, workflow instances, requirement documents, library |
| Customer Title Transfers | `/transfers`, `/transfers/new`, `/transfers/[id]` | `/api/transfers*`, `/api/transfers/[id]/complete`, payments, overrides, tag-photo | Customer sale transfer, tag/deadline, payment tracking, completion |
| Customer Title Deadlines | `/title-deadlines` | `/api/title-deadlines*`, `/api/title-deadline-settings`, `/api/tag-rules` | Deadline priority list |
| Insurance Total Loss | `/insurance` | `/api/insurance*` | Total-loss claim title transaction |
| Earnings | `/earnings/*` | `/api/earnings*`, `/api/vehicles/[id]/bmv-submission` | BMV submission credit, BMV status, payroll |
| Dashboard | `/dashboard` | server + `/api/title-operations/dashboard` | Merged work list ("My work today") |
| BMV Locations / Dealership Locations | `/settings/bmv-locations`, `/settings/locations` | `/api/bmv-locations*`, `/api/locations*` | Directories |

---

# C. Current end-to-end workflow (actual, from code)

No behaviour is invented here. Arrows show real writes.

```
[1] VEHICLE CREATED
    /vehicles/new, /vehicles/import, or bulk VIN import
    -> vehicles row
    -> title_records row created automatically:
         title_status='waiting_to_receive'
         processing_status='awaiting_original_title' (default, M043)
         physical_location = dealership name
         title_transaction_type = NULL, assigned = NULL
    -> deals row created/updated if deal_number present (syncDealForVehicle)
    -> customer_vehicles history link (if customer)
    -> optional: title document upload (entity vehicle)
    ---- staff now see: dashboard "Awaiting original title"; no next action unless set

[2] TITLE RECORD DETAILS (vehicle page, inner panel)
    Edit Title Details -> title_status, state, number, holder, title_location, dates, tracking
    -> UPDATE title_records; changing title_status rewrites processing_status (mapping)
    Record Title Activity -> title_transactions (+ updates title record)
    -> if state-changing event: title_status, title_location, processing_status (mapped),
       physical_location, and a title_movements row are ALL updated in one transaction
    -> if bmv_submission (dedicated route only): creates title_bmv_submissions,
       creates employee_title_earnings (if a rate applies), sets processing_status='submitted_to_bmv',
       inserts a title_movements row to "Indiana BMV"/"Ohio BMV"/"Kentucky County Clerk"
    -> title_bmv_submissions.bmv_status starts 'submitted'

[3] TITLE TRANSACTION PANEL (outer panel, 4 tabs)
    Overview form (PATCH): processing_status, title_transaction_type, assignee,
       next_required_action, action_due_date, waiting_on, waiting_reason,
       follow_up_date, follow_up_notes, log_follow_up
    -> UPDATE title_records only. Does NOT create a title_transactions row.
       (trigger writes title_processing_history; assignee change sends email)
    Composite buttons: Receive title / Record title return / File title
    -> completeTitleStageAction: stage + title_status + physical location/custodian
       + date_received/date_returned/filed_at + title_movements + history (one tx)
    Record movement -> title_movements + physical_location/custodian (does NOT change stage)
    Documents tab -> checklist (requirements + workflow requirement names matched
       against attachment FILE NAMES) + upload onto title_transaction/title_record/vehicle
    Activity tab -> timeline merged from transactions, movements, exceptions, stage history,
       insurance activity and bmv submissions; proof form edits confirmation/receipt/fees/notes
    Earnings tab -> earnings for this vehicle
    Exceptions -> title_exceptions (open/resolved) with own event log

[4] BMV DOCUMENT CENTER (separate module, separate lifecycle)
    Admin creates template per state + transaction type
    Workflow started from /bmv-documents/workflows/new (vehicle, customer, or standalone)
    -> bmv_workflows (status 'in_progress') + requirement snapshot rows
    -> requirement documents uploaded to attachments entity_type='bmv_requirement'
    -> requirement can be marked N/A with reason
    -> workflow status: in_progress / missing_documents / ready_for_submission /
       submitted / completed / on_hold / not_started
    -> submission date, receipt, tracking, return date stored on bmv_workflows
    *** Nothing here writes title_records, title_transactions, title_bmv_submissions
        or earnings. Nothing in the title panel knows about it except listing
        its requirement NAMES in the checklist.

[5] CUSTOMER TITLE TRANSFER / DEADLINE (separate module)
    /transfers/new -> customer_transfers row with its own status
       (needs_transfer, ready_to_process, submitted, waiting_on_bmv, issue, completed)
    -> tag rule selected by purchase state; tag snapshot, calculated expiration,
       target completion date, payment window saved on the transfer
    -> title_deadline_calculations, temporary_tag_records, payment history row
    Payment updates -> customer_transfers.payment_status/amounts + payment records
    Completion (/api/transfers/[id]/complete or status='completed' on save)
    -> title_completion_records (upsert), customer_transfers.status='completed'
    -> applyCustomerTransferCompletion: inserts title_transactions(customer_title_transfer),
       sets title_records title_status='with_customer', holder/location='Customer',
       date_returned. *** It does NOT set processing_status, physical_location,
       a title_movement, or assigned employee. ***
    *** Transfer status, title_status, processing_status and bmv_workflows stay independent. ***

[6] INSURANCE TOTAL LOSS (separate module)
    /insurance -> insurance_total_loss_details (own stage, settlement, disposition,
       physical_title_location, next action, follow-up)
    -> inserts title_transactions (title_transaction_type='insurance_total_loss',
       transaction_type='other')
    -> sets title_records.title_transaction_type='insurance_total_loss' and
       title_records.processing_status = the insurance stage
    (insurance stages are a SUBSET of the 23 processing stages; stage 'completed'
     is shared with normal titles)

[7] EARNINGS / BMV OUTCOME
    Earnings -> Title Earnings -> update BMV status
    -> title_bmv_submissions.bmv_status (submitted/pending/approved/rejected)
    -> rewrites title_records.processing_status to bmv_pending / bmv_approved /
       bmv_rejected and title_status to at_bmv / issue

[8] VIEWING WORK
    Dashboard "My work today" = buildDashboardPriority(title_records + exceptions +
       document check + title_bmv_submissions rejection + customer_transfers deadlines)
    /vehicles filters: workspace view OR legacy status OR processing status OR
       physical location OR transaction type OR aging ...
    /title-records: legacy title_status list
    /title-deadlines: customer transfer deadlines
    /bmv-documents/workflows: separate BMV workload
```

## C1. Findings from the workflow trace

| ID | Severity | Finding |
| --- | --- | --- |
| TS-01 | CRITICAL | **Independent per-transaction lifecycle is not implemented.** `title_records.vehicle_id` is UNIQUE (M016). `processing_status`, `title_transaction_type`, assignee, next action, waiting-on, follow-ups, custody fields, checklist state, `filed_at` and `final_disposition` exist only on that one row. Two title transactions on one VIN share one status. `listTitleTransactionsWorkspace` selects `tr.processing_status` next to each transaction, so every row for the vehicle shows the same status. `createTitleTransaction` overwrites `title_transaction_type` with the latest transaction's category. |
| TS-02 | CRITICAL | **Status divergence is real, not theoretical.** (a) `applyCustomerTransferCompletion` sets `title_status='with_customer'` but never updates `processing_status` or custody, so a completed customer transfer can still show "Awaiting Original Title"/"Ready for BMV" in the title panel, dashboard and workspace views. (b) `earnings.updateBmvStatus` rewrites `processing_status`/`title_status` from the submission while `bmv_workflows.status` and `customer_transfers.status` stay unchanged. (c) The panel form updates `processing_status` without creating a `title_transactions` row (the trigger still logs the stage change), while `createTitleTransaction` changes `processing_status` from a hard-coded map. |
| TS-03 | HIGH | **Three separate BMV submission models.** (1) `title_transactions` (`bmv_submission`) + `title_bmv_submissions` (submission date, BMV office, submitting employee, earnings, BMV status, proof: confirmation, receipt, fees, notes). (2) `bmv_workflows` (templates, requirement docs, status, BMV office snapshot, submission date, receipt, tracking, return date, completed timestamp). (3) `customer_transfers` (status submitted/waiting_on_bmv, date_submitted, bmv_receipt). Code search shows **zero cross-references** between `bmv_workflows` and `title_bmv_submissions`/`title_transactions`. The same office, date and receipt may be entered two or three times. |
| TS-04 | HIGH | **Two "current title location" fields drift apart.** `title_location`/`title_location_id` (directory `locations`) and `physical_location` (custody list) are written by different actions: Record movement changes only `physical_location`; Edit Title Details changes `title_location` and fills `physical_location` only when it is blank; a `customer_title_transfer` transaction writes `physical_location` but the transfer completion path writes only `title_location`; `updateVehicle` shifts `title_location` when it still equals the old dealership without touching `physical_location`; insurance update writes `physical_location` from the claim form without touching `title_location`; a location rename in `lib/locations.ts` updates `title_location` only. `/vehicles` exposes both as separate filters. |
| TS-05 | HIGH | **Documents are not shared.** A file belongs to exactly one `(entity_type, entity_id)` (11 entity types). No link table. The vehicle checklist (`getTitleOperationsBundle`) matches requirement names against `original_filename` + `category` of attachments on the vehicle, its `title_record` and its `title_transactions` only. Documents uploaded on a BMV workflow requirement, customer, transfer, batch or expense are invisible to that checklist. Workflow requirement names are also fed into the same filename matcher, so a title checklist can show a workflow requirement "satisfied" by an unrelated vehicle file, and a real requirement document uploaded in the BMV center does not count. |
| TS-06 | HIGH | **Deal number is copied into six places with no deal foreign key outside `vehicles.deal_id`.** `deals.deal_number`, `vehicles.deal_number`, `title_records.deal_number`, `customer_transfers.deal_number`, `bmv_workflows.deal_number`, `title_bmv_submissions.deal_number`. The only deal writer is `syncDealForVehicle`, called when a vehicle is created or saved. A deal cannot be created or edited from another screen: `/api/deals` is GET only (search), and the customer profile "Associated Deal Numbers" section lists deals with no add, edit or remove action. Transfers, workflows and submissions keep the value saved at their creation (snapshot). `title_transactions`, `title_records` and `customer_transfers` have no `deal_id`. `syncDealForVehicle` always inserts a new deal row when the vehicle has no deal row, even if the same number already exists; `deals.deal_number` has no uniqueness rule (duplicates at the same location are only flagged during the M009 backfill). |
| TS-07 | HIGH | **Customer transfer completion and title lifecycle are not connected.** A customer transfer that reaches "completed" does not set the processing stage, does not create a custody movement, does not satisfy the title panel's "Complete" state, and does not require or create a BMV submission. A worker can legitimately close the transfer and the title still appears in "Awaiting Original Title" on the dashboard. Moving a completed transfer back to another status clears `date_completed` but keeps the generated title transaction, `title_status='with_customer'` and the `title_completion_records` row; no reversal path exists. |
| TS-08 | MEDIUM | **Manual "next action" competes with derived next actions.** `title_records.next_required_action` is free text set by staff. The bundle also builds a `next_actions` list from status, checklist and exceptions. Dashboard uses the manual text when present. `waiting_on` suppresses several dashboard prompts but is not consulted by `next_actions`. Nothing clears or refreshes `next_required_action` when the stage changes. |
| TS-09 | MEDIUM | **Stage history evidence is uneven.** The panel form (`updateTitleOperations`) and `earnings.updateBmvStatus` update `processing_status` directly: the trigger logs the stage row, and the service then adds actor/note with a follow-up UPDATE on the newest unowned row. `applyCustomerTransferCompletion` changes no stage at all. Only `createTitleTransaction` and the movement/stage actions write a `title_transactions` or `title_movements` row as supporting evidence. |
| TS-10 | MEDIUM | **Completion has four definitions.** (1) `processing_status IN ('completed','filed_stored')` for the dashboard; (2) workspace "Completed" view filters only `processing_status='completed'` so `filed_stored` drops out; (3) `title_status='completed'`; (4) `customer_transfers.status='completed'` + `title_completion_records`; plus legacy `title_completions` (M018 trigger on `title_status → completed`, still live) and `title_records.filed_at`. No rule says which one means "the job is finished". |
| TS-11 | MEDIUM | **Two near-identical transaction type vocabularies.** `transaction_type` (13 event types) and `title_transaction_type` (6 categories) sit side by side and are both shown in the UI. Requested types map unevenly (section 5). Repossession has no category and no category-level workflow; wholesale has no category; title correction is only an event type and never qualifies for pay; insurance total loss borrows the generic `other` event type. |
| TS-12 | MEDIUM | **The vehicle page carries six stacked cards and a nested structure.** Vehicle Information → Title Transaction (4 tabs + nested "Title record details" + "Document uploads" + "Title History") → Customer Title Deadline → BMV Documents → Expenses → Customer Title Transfers. The title panel alone has 22 button elements (including the 4 tabs and 7 submit forms). Title facts appear four times: overview fields, title record details, timeline, and Activity tab. |
| TS-13 | MEDIUM | **Five overlapping work lists.** `/vehicles` (12 views, 11 visible filter controls plus view-driven hidden filters), `/title-records`, `/transfers`, `/title-deadlines`, `/bmv-documents/workflows`. The sidebar links only `/vehicles` and the other pages are reached from inside pages. No single queue answers "what do I work on next" beyond the dashboard's top items. |
| TS-14 | MEDIUM | **Three location tables plus free-text location fields with overlapping meanings.** `locations` (dealerships plus "BMV", "Customer", "Another Dealer", "Other" rows, `is_dealership` flag); `bmv_locations`; `title_custody_locations` (12 fixed names, e.g. "Dealership Office", "Indiana BMV", "Filing Cabinet / Storage"); free-text `title_location`, `physical_location`, `title_transactions.previous/new_location`, `title_movements.previous/new_location`, insurance `physical_title_location`. The custody picker is a name list: it cannot point at a specific dealership location or BMV office, and "Person" is only an optional employee id with free-text custodian. |
| TS-15 | MEDIUM | **Deadlines and completion dates live in two systems.** Customer-transfer deadlines (tag rules, `customer_transfers` tag/target fields, calculations, overrides, payment records) and title-operations dates (`action_due_date`, `follow_up_date`, stage aging). They are correctly labelled internal vs customer on the dashboard, but there is no shared "target date" and no link between a transfer and the title record's due dates. `tag_expiration_date` on the transfer duplicates `temporary_tag_records.effective_expiration_date` and the current row is kept in sync only by transfer code. |
| TS-16 | MEDIUM | **State requirements are not centralised.** Requirement sources: `title_document_requirements` (per state + transaction type; **no seed rows**; the API supports list and create only (GET/POST); no edit/deactivate endpoint and no page calls it); `bmv_template_requirements` per state + template (created by admins; **no seed templates**); `title_state_brand_rules.document_checklist` for insurance (seeded with the same eight document types for IN, OH and KY, marked "verify"). Temp-tag validity is state-specific and versioned (good). Title application forms (ST-108, ST-921) are not modelled as rules — those values exist only in retired document category lists from early migrations (001/007/008) and in no current code or requirement table. |
| TS-17 | MEDIUM | **Schema gaps and dead weight.** See section E: unused `title_submissions` (legacy schema, no app references); legacy `title_completions` still written by a trigger (it excludes the row when `title_status` leaves `completed`); `attachments.dealership_location_id` has no app readers or writers; `expenses.title_transaction_id` is read by `bulk-actions` as a dependency but never written; `deal_vehicles` moved to `legacy` by M016 and never recreated in `public`; `title_exceptions.status` and `exception_type` have no CHECK constraint; `title_workflow_stages` only drives insurance stage pickers; `locations` mixes pseudo-locations with dealerships; VIN uniqueness was dropped in M007 and re-created globally in M016 (`vehicles_vin_unique` on `upper(vin)`), so a second vehicle row for the same VIN cannot be inserted. |
| TS-18 | MEDIUM | **Search and status labels can mislead.** `title_records` has both `title_transaction_type` (single, latest) and each transaction has its own; workspace list returns the vehicle status for historical rows; the legacy `/title-records` page shows `title_status` while the vehicle page shows `processing_status`; both can differ after insurance, BMV status or transfer completion. |
| TS-19 | LOW | **Legacy double system still visible.** `/title-records` (legacy `TITLE_STATUSES`), `title_status` columns, `title_completions` and the `legacy` schema are still present. `Record Title Activity` and the newer panel both edit the same rows in different ways (one writes a transaction + movement, the other only fields). |
| TS-20 | LOW | **No reminders for title action dates or follow-ups.** Email notifications exist for title assignment/reassignment, BMV submission, BMV rejection, title returned, missing documents, exceptions, payment recorded and customer-transfer deadline reminders (`lib/email-notifications.ts`). No reminder job was found for `title_records.action_due_date` or `follow_up_date`; those dates appear only on the dashboard until someone opens the record. |

---

# D. Redundancy report (duplicate and overlapping functionality)

Classification key: **NECESSARY** (separate fact), **REDUNDANT** (same fact, more than one home), **DERIVED** (can be computed, should not be maintained by hand), **HISTORY** (must be preserved, append-only).

## D-A. Processing status

| Field | Table | Values | Classification |
| --- | --- | --- | --- |
| `processing_status` | `title_records` | 23 (includes 6 insurance-only stages) | Should be the one authoritative stage — but **per transaction**, not per vehicle (TS-01) |
| `title_status` | `title_records` | 8 legacy | **DERIVED / REDUNDANT.** Kept in parallel by a mapping on most writes (see B2); insurance writes only `processing_status` and transfer completion writes only `title_status`. Both `/vehicles` and `/title-records` expose it. |
| `title_bmv_submissions.bmv_status` | submission | submitted / pending / approved / rejected | **NECESSARY** (BMV's answer), but copying it into `processing_status`/`title_status` (earnings.ts) makes the stage a shadow of it. |
| `bmv_workflows.status` | workflow | 7 | **REDUNDANT** while it is a second lifecycle for the same BMV submission. Keep only if workflows become "document packs" attached to a transaction. |
| `customer_transfers.status` | transfer | 6 | **NECESSARY** as sale-side state (tag/deadline), **REDUNDANT** as a title-progress status. |
| `insurance_total_loss_details.stage` | insurance | same keys as processing_status | **REDUNDANT**: it duplicates the stage already written to `title_records.processing_status`. The two are set together only by the insurance service and can diverge if the panel stage is changed while a claim is open. |
| `title_transactions.transaction_type` and `title_transaction_type` | transaction | 13 + 6 | **NECESSARY** as event type + category, but the names and the UI labels collide (TS-11). `title_records.title_transaction_type` is a **DERIVED** "latest" copy. |
| Exception `status` (open/resolved) | exception | 2 | **NECESSARY** (blocker). |
| Document readiness | computed from checklist | boolean + missing count | **DERIVED** (good), but computed from the wrong document set (TS-05). |
| Completion | 6 flags (TS-10) | — | One **authoritative** completion per transaction; the rest **DERIVED** or **HISTORY**. |

Proposed authority: **`title_transactions.processing_status`** is the single stage. `title_status` becomes a read-only compatibility mapping until removed. `bmv_status`, workflow outcome, transfer state and insurance settlement become typed child records that *feed* the stage through rules, not copies of it.

## D-B. Physical location

| Field | Table | Meaning today | Classification |
| --- | --- | --- | --- |
| `dealership_location_id` | vehicles, customers, title_transactions, customer_transfers, expenses | Owning dealership (scope) | **NECESSARY** (ownership, not physical) |
| `vehicle_location_id` / `vehicle_location` | vehicles | Where the car is parked | **NECESSARY** and must stay separate from title location |
| `title_location_id` / `title_location` | title_records | Legacy "title location" (directory incl. BMV/Customer rows) | **REDUNDANT** with physical location (TS-04) |
| `physical_location` + `physical_location_verified` | title_records | Current custody location, a name from `title_custody_locations` | Should become **the** physical title location, upgraded to typed references (TS-14) |
| `title_movements.previous/new_location`, `previous/new_custodian` | movements | History of moves | **HISTORY** (good) |
| `title_transactions.previous/new_location(+ids)`, BMV office snapshots | transactions | History per activity | **HISTORY** (good) |
| `bmv_workflows.bmv_location_id` + snapshot | workflow | BMV office for the workflow | **REDUNDANT** office entry for the same submission |
| `title_bmv_submissions.bmv_location_id/name` | submission | BMV office for the submission | **NECESSARY** snapshot on the submission |
| `customer_transfers.bmv_receipt` (free text), destination state | transfer | Transfer BMV info | **REDUNDANT** with submission receipt |
| `title_custody_locations` | list | 12 names, several duplicate directory entries | Mixed: keep as storage spots or replace with typed location references |
| `insurance_total_loss_details.physical_title_location` | insurance | Text copy of title location | **REDUNDANT** with title transaction custody |

Terminology collision to fix: "title location", "physical location", "custody location", "title holder", "custodian", "current holder". Today "title location" and "physical location" can hold different values on the same row.

## D-C. Title custody

| Where custody appears | Classification |
| --- | --- |
| `title_records.physical_custodian`, `physical_custodian_user_id`, `previous_physical_custodian` | Authoritative current custodian (should be) |
| `title_movements.new_custodian`, `received_by_user_id`, `released_by_*`, acknowledgement | **HISTORY** — correct place for handoffs, acknowledgements and notes |
| `title_transactions.given_by`, `received_by`, `previous_holder`, `new_holder` | **HISTORY** — overlaps with movements; both are written for the same event by `createTitleTransaction` (a movement is inserted with given_by/received_by and the transaction stores the same names). Keep the movement as the custody source and let the transaction link to it. |
| `title_records.title_holder` | Legacy holder label, updated by transactions and transfers; could be **DERIVED** from the latest transaction or replaced by custodian |
| `attachments` on a movement | **NECESSARY** (handoff proof) |

Correct source of truth: **current custody on the transaction** (typed location + custodian), and **every change appended to a custody movement table**. Current code has the movement table; it is the right base. Missing: picking a saved contact or adding a new person as custodian; linking a dealership-specific office/storage spot; linking a BMV office row.

## D-D. Next actions, follow-ups, reminders

| Field | Classification |
| --- | --- |
| `title_records.next_required_action` | **REDUNDANT / DERIVED** for most stages: the stage plus blockers already implies it. Keep as an optional human note, not the main instruction. |
| `bundle.next_actions` (computed) | Should be the primary next-action source. |
| `title_records.waiting_on`, `waiting_reason` | **NECESSARY** (blocker). Feeds "who/what are we waiting on". Should suppress "do this now" prompts consistently and be cleared when the blocker is solved. |
| `title_records.action_due_date` | **NECESSARY** internal target date. |
| `title_records.follow_up_date`, `last_follow_up_at`, `follow_up_notes` | **NECESSARY** internal follow-up. Slight overlap with `action_due_date`; define one as "when the task must be done" and the other as "when we chase". |
| Customer transfer `target_completion_date` / `latest_safe_completion_date` / `tag_expiration_date` | **NECESSARY** (customer-facing/legal deadlines, computed) |
| `title_exceptions` | **NECESSARY** blocker; no due date or follow-up on exceptions (gap). |
| `title_aging_settings` thresholds | **NECESSARY** internal config |

Conflicts found: `next_required_action` is never cleared when the stage changes; dashboard suppresses items while `waiting_on` is set, but the bundle's `next_actions` still lists them; `action_due_date` on a completed job is ignored by the dashboard but still shown in the panel; insurance update overwrites `assigned_employee_id`, `physical_location`, `next_required_action` and `follow_up_date` on the shared title record from the claim form (a blank claim field clears the title record value where the SQL assigns it directly).

## D-E. Documents

| Issue | Classification |
| --- | --- |
| Same original title / POA / odometer / VIN inspection may be needed by title checklist, BMV workflow, customer profile, transfer and insurance | **One document, many links** needed. Today each must be uploaded again under another entity. **REDUNDANT duplication.** |
| `attachments.category` (fixed 12-value list: `title`, `bmv_receipt`, `bill_of_sale`, `id`, `insurance`, `receipt`, `bmv_document`, `bmv_form`, `payment_proof`, `temp_tag`, `title_completion`, `other`), `attachments.document_type` (M047, insurance-only list), requirement `name` strings | **REDUNDANT** typing: three vocabularies that do not map to each other. Checklist satisfaction is a filename text match. |
| `title_document_requirements` (per state + type) vs `bmv_template_requirements` vs `title_state_brand_rules.document_checklist` | Three requirement sources for the same question. Should be **one configuration** keyed by state + transaction category (+ optional vehicle type), with BMV templates optional for document packs. |
| Attachment rows as history | **HISTORY** must be kept; files are never overwritten (replace creates new version rows). Good. |
| `bmv_workflow_activities`, `bmv_requirement_notes` | **HISTORY**, independent from title history. Acceptable once workflows attach to a transaction. |

## D-F. Deal numbers

| Store | Classification |
| --- | --- |
| `deals` row (`deals.deal_number`, customer_id, vehicle_id, location_id) | **AUTHORITATIVE** deal record (one customer can have many deals) |
| `vehicles.deal_number` | **DERIVED** copy kept for lists/import; should follow the linked deal |
| `vehicles.deal_id` | **NECESSARY** link |
| `title_records.deal_number` | **REDUNDANT** with vehicle/deal; remove from display logic |
| `customer_transfers.deal_number` | **REDUNDANT** input: copied from vehicle on create; not linked to deal_id |
| `bmv_workflows.deal_number` | **REDUNDANT** snapshot (acceptable as displayed copy, not as source) |
| `title_bmv_submissions.deal_number` | **HISTORY snapshot** for payroll reports — keep |
| `title_transactions` (no deal field) | **GAP**: a title transaction cannot name its deal |

No unique constraint on `deals.deal_number` (intended: repeats at different locations are flagged `needs_review`). Existing deal numbers must not be duplicated: the current model allows the same number twice at the same location with only a review flag (M009). That is a data-quality risk, not a DB-enforced rule.

## D-G. Title history

| History source | Content | Classification |
| --- | --- | --- |
| `title_transactions` | Events: received, sent, handoff, BMV submit/return, transfer, correction, etc. | **HISTORY**, primary event log |
| `title_movements` | Custody handoffs with acknowledgement; also auto-created for state-changing transactions | **HISTORY**, primary custody log; overlaps events (same event in both). Keep both but make transactions point to their movement. |
| `title_processing_history` | Stage changes (trigger + manual rows) | **HISTORY**, derived from stage updates; good for aging |
| `title_exception_events` | Exceptions | **HISTORY** |
| `insurance_activity` | Claim events; also mirrored into `title_processing_history` and merged into the timeline | **HISTORY** |
| `bmv_workflow_activities` | BMV workflow events, separate timeline | **HISTORY**, separate today; should merge once linked |
| `title_deadline_activity_history` | Transfer/deadline events, separate timeline | **HISTORY**, separate today |
| `customer_activities` | Customer-facing summary entries (title activity, transfer created/completed) | **HISTORY**, customer view; duplicates title events intentionally for the customer timeline — acceptable |
| `title_earnings_audits`, `title_processing_history` follow-up rows | Payroll audit / follow-up logs | **HISTORY** |
| `audit_log` | Admin/security events | **HISTORY** |

The merged timeline in `getTitleOperationsBundle` already combines transactions, movements, exceptions, stage history, insurance activity and submissions into one sorted array. It does **not** include BMV workflow activities, deadline activity or customer transfer events unless a transaction/movement was written. Adding those two sources would give one complete timeline without new tables.

---

# E. Database review

## E1. Core title tables (current)

| Table | Key / relation | Notes |
| --- | --- | --- |
| `vehicles` | PK id; `customer_id`→customers, `deal_id`→deals, location ids→locations; partial VIN duplicate check in app; soft delete | `deal_number` copy; no unique VIN (M007 removed it on purpose) |
| `title_records` | PK id; `vehicle_id` **UNIQUE**→vehicles ON DELETE CASCADE; soft delete | 30+ columns; four different location/status concepts; single-row lifecycle (TS-01) |
| `title_transactions` | PK id; `vehicle_id`→vehicles ON DELETE CASCADE; dealer, customer, transfer, bmv_location, user FKs; `dealership_location_id` snapshot; soft delete + `excluded_at` | Append-only by convention (no trigger prevents UPDATE/DELETE, only soft-delete flag); no `deal_id`; no per-transaction stage/assignee/custody |
| `title_movements` | PK id; vehicle, title_record, title_transaction, attachment, users FKs | Append-only by convention; `acknowledged_*` mutable on the row (fine), location/custodian free text |
| `title_processing_history` | PK id; vehicle, title_record, user FKs; trigger `log_title_processing_status_change` | Trigger fires **before** update and inserts row; `changed_by` backfilled by a second UPDATE on the newest matching row (race-prone if two changes in the same second) |
| `title_exceptions`, `title_exception_events` | vehicle, title_record, users FKs | `status`, `exception_type`, `priority` have **no CHECK constraints** |
| `title_bmv_submissions` | PK id; `title_transaction_id` UNIQUE→transactions ON DELETE RESTRICT; vehicle ON DELETE RESTRICT; delete blocked | One qualifying submission per transaction; `bmv_status` 4 values; `submission_key`/`idempotency_key` unique; proof fields; earnings link |
| `title_submission_batches`, `..._items` | batch → items (vehicle, title_record, transaction, submission) | Batch status 4 values; no direct tie to a workflow row |
| `title_document_requirements`, `title_document_overrides` | requirement by state/type/name; override unique (vehicle, requirement) | **No seed rows**; no UI page found; only API `title-operations/document-requirements` |
| `title_custody_locations` | PK id; name unique (lower) | 12 seeded names; not linked to `locations`, `bmv_locations` or `users` |
| `title_aging_settings` | singleton id=1 | 3/7/14 days |
| `title_state_brand_rules` | PK state_code IN/OH/KY | Insurance checklist JSON; identical defaults, marked verify; read by insurance only |
| `title_workflow_stages` | PK key | Insurance stage picker labels; overlaps `TITLE_PROCESSING_STATUSES` constant |
| `insurance_total_loss_details` | PK id; vehicle; `title_transaction_id` UNIQUE; title_record | Own stage, location text, next action, follow-up |

## E2. Related tables

`customer_transfers` (status 6, bmv_receipt text, deadline/tag/payment columns, dealership snapshot, soft delete), `temporary_tag_records`, `title_deadline_calculations`, `title_deadline_overrides`, `title_deadline_payment_records`, `title_completion_records` (unique transfer_id), `title_deadline_activity_history`, `title_deadline_settings`, `temp_tag_rules` + versions. `bmv_states`, `bmv_workflow_templates`, `bmv_template_requirements`, `bmv_workflows`, `bmv_workflow_requirements`, notes, activities, `bmv_library_forms` + templates links, `bmv_locations`. `attachments`, `deals`, `customer_vehicles`, `contacts`, `contact_roles`, `customer_activities`, `locations`. Payroll: `employee_title_earnings`, `title_bmv_submissions`, `employee_title_earning_adjustments`, `earning_generation_events`, `title_earnings_audits`, `employee_payments`, `payment_allocations`. `title_completions` (legacy) still written by trigger. `title_submissions` exists in `legacy` schema (moved by M016) and is unused in app code.

## E3. Architectural issues

1. **No per-transaction lifecycle** (TS-01). The schema needs `processing_status`, assigned employee, next action, waiting-on, due/follow-up dates, completed/filed dates and physical custody either on `title_transactions` or on a new `title_transaction_work` row keyed by transaction. `title_records` should shrink to stable title identity (state, title number, legacy holder) plus a convenience "current transaction" pointer.
2. **No foreign key from business records to `deals`** except `vehicles.deal_id`. `title_transactions.deal_id`, `title_records.deal_id` and `customer_transfers.deal_id` are missing (TS-06).
3. **No unique/invariant enforcement for status pairing.** Nothing prevents `title_status='with_customer'` with `processing_status='awaiting_original_title'`. Both columns have different value checks. A generated compatibility mapping or a CHECK would be needed during transition.
4. **History mutability.** `title_transactions` and `title_movements` are append-only only by convention. No trigger blocks UPDATE/DELETE (soft delete is used). `title_processing_history` trigger inserts rows, then the service UPDATEs the newest unowned row to add actor and note — audit actors can be attached to the wrong row if two changes coincide. Prefer explicit inserts inside the service transaction.
5. **Type naming collision** (`transaction_type` vs `title_transaction_type`) and a 6-value category list that cannot express repossession, repossession resale, wholesale or title correction (TS-11).
6. **Polymorphic attachments** (`entity_type`, `entity_id`) have no FK and no index by `entity_id` alone; the database cannot prevent orphan rows if an owner row is removed. No dedupe and no linking table (TS-05).
7. **Duplicate completion tables**: `title_completions` (M018; the M026 function inserts a row on `title_status → completed` and sets `excluded_at` when the status leaves `completed`) and `title_completion_records` (M029, one per completed customer transfer). `title_records.filed_at` is a third. `bulk-actions` treats `title_completions` as a delete dependency and does not know about `title_completion_records`; permanent delete of a vehicle behind a completed transfer is blocked by the vehicle link, so practical risk is low, but the models are split.
8. **Denormalised mutable copies**: `title_records.title_location`/`title_holder`/`title_transaction_type`; `insurance_total_loss_details.stage`; `bmv_workflows.deal_number`/`customer_name`/`vin`. Snapshots are appropriate for history; current-state copies are not.
9. **Unused or dead fields/tables**: `title_submissions` (legacy schema; no app references), `attachments.dealership_location_id` (no app readers or writers), `expenses.title_transaction_id` (read by `bulk-actions` as a dependency count, never written in `lib/expenses.ts`), `title_workflow_stages` (used only by insurance configuration and stage pickers), `customer_transfers.bmv_receipt` (free text, never validated against a submission). `title_records.title_location_id` largely overlaps `physical_location` but is still written by legacy paths.
10. **`deal_vehicles`** was moved to `legacy` by M016 and never recreated; `deals` has a single `vehicle_id`. A deal with trade-in vehicles or multiple vehicles cannot be represented. `deals` row is one vehicle by design today.
11. **Soft delete and dependent rows**: `title_records` cascade delete would remove title rows if a vehicle were hard-deleted; permanent delete is gated by `bulk-actions` dependency checks; title transactions, movements, exceptions, submissions use ON DELETE CASCADE or RESTRICT inconsistently (`title_bmv_submissions` RESTRICT is protective; `title_exceptions` CASCADE).
12. **State/location scope**: vehicle-based lists and the workspace use the vehicle's current `dealership_location_id`; title transaction lists prefer the transaction snapshot (`COALESCE(t.dealership_location_id, v.dealership_location_id)`). Records with NULL location are invisible to restricted users (VM-002/VM-003 from the earlier QA audit). Movements and transactions snapshot `dealership_location_id` at creation.
13. **Concurrency**: stage actions lock the title record (`FOR UPDATE`); `updateTitleOperations` does not lock before read-modify-write of fields (last write wins for nearly all fields, which is acceptable for form saves but loses a concurrent follow-up update).
14. **No explicit transaction-level completion or earnings link for non-BMV-completed types.** Earnings exist only for `bmv_submission` events; a customer transfer completion or insurance completion with no BMV submission earns nothing and has no completion record on the title side.

---

# F. Status and workflow review

## F1. Current status model (what is stored today)

| Concept | Field(s) | Values |
| --- | --- | --- |
| Processing stage | `title_records.processing_status` | 23: 6 insurance (`total_loss_reported`, `insurance_claim_opened`, `settlement_pending`, `settlement_approved`, `disposition_confirmed`, `title_documents_requested`), `final_disposition_recorded`, `awaiting_original_title`, `title_received`, `awaiting_documents`, `ready_for_processing`, `in_progress`, `ready_for_bmv`, `submitted_to_bmv`, `bmv_pending`, `bmv_approved`, `bmv_rejected`, `awaiting_return`, `returned_to_dealership`, `ready_for_filing`, `filed_stored`, `completed`, `exception_needs_attention` |
| Legacy stage | `title_records.title_status` | 8: `waiting_to_receive`, `in_house`, `sent_out`, `at_bmv`, `with_dealer`, `with_customer`, `issue`, `completed` |
| Next action | `next_required_action` + computed `next_actions` | free text + 6 derived hints |
| Waiting / blocker | `waiting_on` (9 values) + `waiting_reason`, `title_exceptions` (open/resolved) | |
| Follow-up | `follow_up_date`, `last_follow_up_at`, `follow_up_notes`, `action_due_date` | manual |
| Document status | checklist computed from requirements + filename match; `title_document_overrides` | derived |
| Submission (BMV) | `title_bmv_submissions.bmv_status` (submitted/pending/approved/rejected); `title_bmv_submissions.status` (qualifying/reversed) | |
| BMV workflow | `bmv_workflows.status` | not_started, in_progress, missing_documents, ready_for_submission, submitted, completed, on_hold |
| Transfer | `customer_transfers.status`; `payment_status` | needs_transfer, ready_to_process, submitted, waiting_on_bmv, issue, completed; not_due, payment_due, partially_paid, paid, payment_arrangement, waived_other |
| Insurance | `insurance_total_loss_details.stage`; `settlement_status`; `verification_status` on brand | |
| Payment | BMV fees: `title_bmv_submissions.fees_amount` + `expenses` category `bmv_fees`. Payroll payments: `employee_payments`/`payment_allocations` (not title payment). Transfer payment status is about customer money/deadlines. **No title-fee paid flag or paid date exists on a submission.** | |
| Title disposition | `title_records.filed_at`, `final_disposition`; `title_bmv_submissions.bmv_status='approved'`; `bmv_workflows.return_date`; `title_transactions(bmv_return)` | |

## F2. Smallest practical independent-field set (recommendation)

Nine independent facts, each with one home. Everything else is derived.

| # | Field | Home | Values (small) |
| --- | --- | --- | --- |
| 1 | **Stage** | `title_transactions.processing_status` (new column or work row) | 11: `new`, `awaiting_title`, `awaiting_documents`, `ready`, `at_bmv`, `bmv_exception`, `awaiting_return`, `received_back`, `filed`, `completed`, `exception` |
| 2 | **BMV outcome** | `title_bmv_submissions.bmv_status` | `submitted`, `pending`, `approved`, `rejected` (approval/rejection updates stage by rule, not by copy) |
| 3 | **Blocked / waiting on** | transaction work row: `waiting_on` + `waiting_reason` | same 9 values; cleared when unblocked |
| 4 | **Internal target** | `action_due_date` (internal) | date |
| 5 | **Follow-up** | `follow_up_date` + last follow-up logs in history | date |
| 6 | **Required documents** | derived from one rule set per (state, category) against linked documents; overrides stored | complete / missing N (derived) |
| 7 | **Physical title location** | typed reference on transaction work row (dealership | BMV | person | storage | unknown) | see section G |
| 8 | **Current custodian** | typed reference on the same row | person / office / none |
| 9 | **Payment (title fees)** | one field set on the submission: `fee_amount`, `paid` (bool), `paid_date`, `paid_by`, `receipt_ref` | payment does not change stage |

Derived / NOT stored separately:
- `title_status` (compatibility mapping only during migration).
- `title_transaction_type` on `title_records` (show latest transaction's category).
- `next_required_action` (compute; keep one optional note field for humans).
- completion boolean (derive from stage `completed` or `filed` + no open blockers).
- insurance `stage` copy (insurance events add info; the shared stage stays on the transaction).
- workflow status when workflows become document packs (pack readiness = required docs complete).
- document readiness, aging level, dashboard priority (all computed).

## F3. Proposed simplified stage model and allowed transitions

```
                  +----------------------------- exception <--------------------+
                  |                                   ^                        |
                  v                                   | (BMV rejected,        |
   new --> awaiting_title --> awaiting_documents --> ready --> at_bmv ---------+
             |   (title not      (docs missing;        |         |
             |    received yet)   optional)             |         | approved
             |                                          |         v
             |                                          |   awaiting_return
             |                                          |         |
             |                                          |         v
             |                                          |   received_back --> filed --> completed
             |                                          |                         (or completed directly
             |                                          +--> exception             if no filing needed)
             +--> exception (lost / missing title, wrong VIN, etc.)

Rules:
- Every arrow is a recorded action; no free dropdown jump except to 'exception'.
- 'at_bmv' requires: all required documents present, title fee paid,
  BMV office chosen, at least one required BMV document.
- 'bmv rejected' sets stage 'exception' (subtype BMV rejection) and keeps the
  submission's rejected status for history; resubmission is a new submission
  under the same transaction (new_transaction flag today).
- 'payment made' is a separate flag and never moves the stage by itself.
- 'title received back' is recorded independently (date, received by, location).
- 'completed' = stage completed. Filing is part of 'completed' when the title
  goes to a filing location; no separate 'filed_stored' status is needed
  (keep 'filed' only if owners want a distinct finished-stored state).
```

Compared with today: 23 vehicle stages + 6 insurance-only + 7 workflow + 6 transfer + 8 legacy collapse to **one 11-value stage per transaction**, plus typed child facts.

## F4. Transaction types and lifecycle (section 5)

Current categories (`TITLE_TRANSACTION_CATEGORIES`, 6): `customer_title_transaction`, `auction_dealer_acquisition`, `dealer_to_dealer_transfer`, `insurance_total_loss`, `duplicate_title_application`, `other_title_transaction`. Current event types (`transaction_type`, 13): `title_received`, `title_sent`, `dealer_handoff`, `bmv_submission`, `bmv_return`, `customer_title_transfer`, `title_registration`, `duplicate_title_application`, `repossession_title_processing`, `title_correction`, `title_reassignment`, `other_bmv`, `other`.

| Requested type | Category exists? | Event type exists? | Own workflow? | Own documents? | Notes |
| --- | --- | --- | --- | --- | --- |
| Dealer acquisition | Yes (`auction_dealer_acquisition`) | partly (`title_received`, `dealer_handoff`) | No | Only via configured requirements | Earning qualifies |
| Dealer-to-dealer transfer | Yes (`dealer_to_dealer_transfer`) | `dealer_handoff`, `title_reassignment` | No | Only via configured requirements | Earning qualifies |
| Wholesale | **No** | **No** | No | No | Representable only as `other_title_transaction` + note |
| Retail customer title transfer | Yes (`customer_title_transaction`) | `customer_title_transfer` | Separate transfer module | Transfer docs on transfer entity only | Two flows write this event (transaction form vs. completing a customer transfer) |
| Repossession | **No** | `repossession_title_processing` (BMV event) | No | No | Repossession fields (M013) were added to the legacy `title_submissions` table and are **unused** in current code |
| Repossession resale | **No** | **No** | No | No | Not modelled |
| Duplicate title | Yes (`duplicate_title_application`) | `duplicate_title_application` | No | Only via requirements | Earning qualifies |
| Title correction | **No** as category | `title_correction` (event) | No | No | Does not qualify for per-title pay (earnings category list excludes it) |
| Other | Yes (`other_title_transaction`; description required) | `other`, `other_bmv` | No | Requirements | Earning qualifies |
| Total loss | Yes (`insurance_total_loss`) | `other` + category | **Yes, separate insurance module** with its own stage, settlement and disposition | `title_state_brand_rules` checklist + insurance doc types | Sets vehicle stage to insurance stage even after claim is done |

**Do different types need different workflows?** From the code: the *processing steps* are the same for every type (receive title, gather documents, submit to BMV, pay, receive back, file/deliver, complete). Differences are (a) which documents are required (state + type), (b) which extra facts are captured (dealer info, lienholder, repossession affidavit, duplicate-title statement, insurance claim and settlement), and (c) who is paid. The only type with a genuinely different lifecycle today is **insurance total loss** (claim and settlement before title can move), and **customer transfer** has a parallel *deadline* lifecycle (tag expiration, customer payment window) that is about the sale, not the title.

**Recommendation:** one common processing framework (section K) with categories expanded to include `wholesale`, `repossession`, `repossession_resale`, `title_correction`, and typed optional detail blocks per category. Do not give each type its own stages.

---

# G. Physical title location and custody review

## G1. What exists and what is wrong

- The usability rule requested — **physical location** (where the paper is: a dealership, a BMV office, or a person) and **custodian** (who holds it: employee, dealer contact, saved contact, BMV office) as two separate values — is **not met**.
- Today there are two current-location fields (TS-04) and the picker is a flat list of 12 names (`title_custody_locations`). It cannot say *which* dealership ("VIP Motors OHIO" vs "VIP Cincy"), cannot link to a BMV office row, cannot pick a dealer contact or saved contact as custodian, and has no "add person" action.
- Custodian is free text plus an optional internal user id. Dealer and BMV custodians are typed by hand.
- "Person" as a location is not supported as a category; only by picking a person's name into free text.
- Saving a state-changing title activity also inserts a custody movement; a manual movement does **not** create a title transaction. The two logs overlap and do not mirror each other.
- "Title not received yet / unknown / lost / awaiting return" is partly covered by stage names (`awaiting_original_title`, `awaiting_return`, `bmv_rejected`) and by the seeded "Unknown / Needs Verification" location and "In Transit"; a **lost** title is an exception type (`lost_title`) plus free text, not a custody state. There is no dedicated "title not yet received" custody value. At vehicle creation `title_records.title_location` is set to the dealership name while `physical_location` stays empty (the title panel shows "Unknown / Needs Verification"). The first save of Edit Title Details copies the title location (the dealership name) into `physical_location` when it is blank (`updateTitleRecord`). A title that has not arrived can then be recorded as being at the dealership. This is a real risk of staff believing the paper title is in hand.

## G2. Recommended simple model

One current custody row per title transaction, plus the append-only movement log.

```
TITLE CUSTODY (current, on title transaction work row)
  location_type   : 'dealership' | 'bmv' | 'person' | 'storage' | 'in_transit' | 'not_received' | 'unknown' | 'lost'
  location_ref    : uuid nullable  -> locations(id) when dealership/storage;
                                     bmv_locations(id) when bmv;
                                     contacts(id) when person;
                                     NULL for the abstract states
  location_detail : text nullable  -> optional specific office / desk / cabinet label
  custodian_type  : 'employee' | 'contact' | 'bmv_office' | 'dealer' | 'none'
  custodian_ref   : uuid nullable  -> users(id) | contacts(id) | bmv_locations(id) | dealers(id)
  custodian_name  : text snapshot (for display/history)
  verified        : boolean (acknowledged by receiver)
  updated_at / updated_by

TITLE MOVEMENT (append-only, per change)
  previous/new location_type + ref + detail, previous/new custodian type + ref + name,
  moved_at, recorded_by (user), received_by (user/contact snapshot), reason, notes,
  attachment_id (proof), handoff_required, acknowledged_at/by/note
```

- **Dealership**: choose an existing dealership location (from `locations` where `is_dealership`), optional office/storage detail. Custodian = an employee or "dealership office" (none specific).
- **BMV**: choose from `bmv_locations` (state shown) or enter a manual office (saved as a directory row or snapshot); custodian = that BMV office.
- **Person**: choose an employee, dealer contact, or saved contact; authorized users can add a person (create contact/dealer contact) inline. Custodian = that person.
- **Transfer custody** is one action: pick new location + new custodian + date + note + optional proof. It appends a movement row and updates the current row in the same transaction. No overwriting of history.
- **Special states**: `not_received` (default at creation — no location yet), `in_transit` (sent, not yet acknowledged), `unknown` (needs verification), `lost` (also opens an exception type `lost_title`). `awaiting_return` is a *stage*, not a location: while at BMV the location is BMV, custodian = BMV office; when the BMV mails it back, record a movement to `in_transit`.
- **Vehicle location stays separate** and is never inferred from title location or vice versa.
- Retire `title_records.title_location`/`title_location_id` as a *current* field (keep for legacy display only) and keep `title_custody_locations` only as optional storage-spot labels under a dealership if wanted.

This matches the requested three location types and two separate concepts, and it removes the current two-field drift.

---

# H. Document and BMV review

## H1. Where documents are uploaded today

| Owner | Entity type | UI | Included in vehicle title checklist? |
| --- | --- | --- | --- |
| Vehicle | `vehicle` | Vehicle page "Document uploads" | Yes |
| Title record | `title_record` | Title record details attachments | Yes |
| Title transaction | `title_transaction` | Documents tab (transaction upload) | Yes |
| Customer | `customer` | Customer profile documents | No |
| Customer transfer | `customer_transfer` | Transfer page | No |
| Expense | `expense` | Expense receipt manager | No |
| BMV requirement | `bmv_requirement` | BMV workflow detail | **No** (separate) |
| BMV library form | `bmv_library_form` | Library page | No |
| Payment proof | `payment` | Earnings payments | No |
| Dealer | `dealer` | Dealer page | No |
| Submission batch | `title_submission_batch` | Batch page | No |
| Insurance docs | usually `title_transaction`/`vehicle` + `document_type` | Insurance workspace | Yes, but by filename only |

## H2. Problems

1. No document can be linked to more than one owner. A POA needed for the title transaction, the customer and the BMV workflow must be uploaded three times (TS-05).
2. The title checklist ignores documents uploaded in the BMV Document Center, on the customer, and on the transfer — exactly where staff are told to upload them.
3. The checklist uses a text heuristic: it lowercases the requirement name, drops short stop-words, and checks whether each remaining token appears in `original_filename + category`. It can mark a requirement satisfied by an unrelated file, and it can miss a properly named one ("ST-108" vs "st108 application").
4. Three requirement configurations exist (TS-16). On a fresh database, title requirements and BMV templates are empty, so the checklist is empty and no BMV workflow can be started until an admin builds templates. The insurance checklist is the only seeded one, and it is identical for IN/OH/KY with a "verify" note.
5. Document categories use three unrelated vocabularies: `attachments.category` is limited by the server to a fixed 12-value list (`title`, `bmv_receipt`, `bill_of_sale`, `id`, `insurance`, `receipt`, `bmv_document`, `bmv_form`, `payment_proof`, `temp_tag`, `title_completion`, `other`); the old detailed category list (`original_title`, `st_108`, `st_921`, `power_of_attorney`, ...) lives only on the retired `documents` table in the legacy schema; `attachments.document_type` (M047) is a separate insurance-only list. Requirement names are a third vocabulary.
6. Receipts/payment proofs on `payment` are payroll payment proofs, not BMV payment receipts. BMV payment is only `fees_amount` text on the submission proof and a separate `bmv_fees` expense with no link to the submission.
7. 25 MB limit, MIME allow-list and private storage are working as verified in QA; the issue is organisation, not security.

## H3. Recommended document architecture

**One file, one upload, many links.** Keep `attachments` as the stored file record (bytes private, never overwritten; replacements add a new row). Add a link table `attachment_links(attachment_id, entity_type, entity_id, document_role)` so a single upload can satisfy the vehicle, the title transaction, the customer and a BMV requirement. Move access checks to "can the user see at least one linked owner".

**One requirement source.** `title_document_requirements(state_code, transaction_category, vehicle_type NULL, code, name, required, active)` with stable codes (for example `original_title`, `poa`, `odometer`, `vin_inspection`, `title_application`, `reassignment`, `tax_form`, `bmv_receipt`, `st_108`, `st_921`, ...). BMV workflow templates become optional "document packs" that reference the same codes rather than their own free-text requirements. Insurance uses the same table with category `insurance_total_loss`. Seed rows must be reviewed by the owners against current state rules before they are trusted (legal/tax verification flag).

**Match by code, not file name.** A link row can carry `document_role = requirement code`; checklist completion = a linked non-deleted attachment with that role, or an override with a reason. A file with an unknown role can still be attached, and the UI lets the user pick which requirement it satisfies.

**Dynamic generation.** Requirements for a transaction are the active rows matching its state and category (plus any that arrive through an attached BMV pack). A transaction's checklist snapshots the requirement `code`/`name` used at submission time so later rule edits do not rewrite history.

## H4. BMV submission and title return

Current recording, in three places:

| Fact | title_bmv_submissions | bmv_workflows | customer_transfers |
| --- | --- | --- | --- |
| BMV office | `bmv_location_id`, name | `bmv_location_id` + snapshot | free text `bmv_receipt` only |
| Submission date | `submission_date` | `submission_date` | `date_submitted` |
| Method / employee | `submitted_by`, name | No submitter column on the workflow row; the actor is kept in `bmv_workflow_activities` (batches have `submitted_by`) | — |
| Payment | `fees_amount` (proof), no paid flag | — | payment fields are customer money, not BMV fees |
| Receipt | `receipt_number`, `confirmation_number` | `receipt_number` | `bmv_receipt` |
| Reference / tracking | `submission_reference` on the transaction | `tracking_number` | — |
| Return date | `title_transactions.return_date` / `bmv_return` transaction | `return_date` | `date_completed` |
| Status | `bmv_status` (4) | workflow `status` (7) | transfer `status` (6) |

Problems:
- **Payment does not equal completion, and submission does not equal payment — today this is only loosely true.** There is no paid flag, so "submitted, fee not paid" cannot be expressed; fees are a number that may be entered later. Conversely `bmv_status='approved'` does move the title stage to `bmv_approved` even if no return was recorded, and `bmv_workflows.status='completed'` can be set while the title panel is at another stage.
- **Title return is recorded separately in at least three places** (`title_transactions` return event/`title_bmv_submissions` proof, `bmv_workflows.return_date`, transfer `date_completed`). None is required by the others.
- **Submission proof is not a receipt**: `confirmation_number`, `receipt_number`, `fees_amount`, `proof_notes` have no paid date, payer or method, and no document link.

Recommended simple submission record (per BMV submission on the transaction):

```
BMV SUBMISSION (child of title transaction; one or more allowed over time)
  bmv_office_ref (bmv_locations) + office snapshot name/state/address
  submitted_on (date), submitted_by (employee), method (in_person | mail | online | courier)
  reference_number, tracking_number, receipt_number, confirmation_number
  fee_amount, fee_paid (bool), fee_paid_on (date), fee_paid_by, fee_method, fee_receipt attachment
  bmv_status: submitted | pending | approved | rejected
  rejected_reason
  return_expected_on, return_received_on (date), return_received_by, return_tracking
```

Rules: submission sets stage `at_bmv` only when documents are complete; `fee_paid` is its own fact; `bmv_status=approved` sets stage `awaiting_return` (not completed); `return_received_on` sets stage `received_back`; completion is a later explicit step (file/deliver or complete). One record, one place, BMV Document Center becomes the place to see and prepare document packs and to view the timeline, not a second submission ledger.

---

# Relationship audit — customer, dealer, deal, vehicle, title transaction (section 4)

Target model:

```
CONTACT (person/business; roles: customer, dealer)
  |-- CUSTOMER / DEALER record
  |-- DEAL(S)  (one customer: many deals; a deal names customer + vehicle + dealership location)
  |-- VEHICLE (master record for a VIN; customer/deal links are "current" conveniences)
        |-- TITLE TRANSACTION 1  (own lifecycle, own custody, own documents)
        |-- TITLE TRANSACTION 2  (own lifecycle, ...)
        |-- TITLE TRANSACTION n
```

| Requirement | Current support | Verdict |
| --- | --- | --- |
| One contact can have multiple roles | `contacts` + `contact_roles` (M030); customers/dealers link `contact_id` | **Supported** |
| One customer can have multiple deal numbers | `deals` table, `deals.customer_id`; multiple rows allowed | **Supported in schema**, weak in practice: copy fields drift (TS-06) and there is no customer-profile add/edit/remove deal UI (VM-008); `/api/deals` is GET only |
| One customer can have multiple vehicles | `customer_vehicles` history (current/previous/co-owner) + `vehicles.customer_id` (single current) | **Supported** |
| One deal references the right vehicle and customer | `deals.customer_id`, `deals.vehicle_id`, `deals.location_id`; `vehicles.deal_id` | **Partly**: one deal holds one vehicle; `deal_vehicles` was retired to `legacy`, so a multi-vehicle deal or trade-in is not linkable; title transactions, transfers and title records have no `deal_id` |
| One vehicle can have multiple independent title transactions | `title_transactions` has many rows per vehicle. VIN is globally unique (M016 re-created `vehicles_vin_unique`), so all transactions for that VIN share one vehicle row. | **Data rows supported, lifecycle NOT supported** (TS-01) |
| Each title transaction keeps its own processing lifecycle | Lifecycle fields live on `title_records` (vehicle) | **Not supported** — the main architectural gap |
| Historical relationships preserved | Snapshots on transactions, submissions, reports; append-only audit; soft delete | **Mostly supported**; some history is mutable by convention only; customer transfer completion not reversible |
| Existing deal numbers are not duplicated | No unique index on `deals.deal_number`; duplicates at the same location are only flagged during the M009 backfill. `syncDealForVehicle` matches a deal by the selected `dealId` or by `vehicle_id` only; otherwise it inserts a new deal row even when the number already exists elsewhere. | **Gap**: duplicates can be created and are not prevented; cleanup needs a read-only report before any rule is added |

**Simplest reliable model:** keep the current `customers` / `dealers` / `deals` / `vehicles` / `customer_vehicles` structure (it already matches the target) and make these targeted changes:
1. Add `deal_id` FK to `title_transactions`, `title_records` (nullable) and `customer_transfers`; treat `deal_number` copies as display snapshots.
2. Recreate `deal_vehicles` (or allow trade-in rows) only if owners confirm a deal can include more than one vehicle.
3. Add `/api/deals` create/update/delete (or equivalent actions on the customer profile) that keep `vehicles.deal_number`/`deal_id` in sync, with a duplicate-number check per location.
4. Add `title_transactions.processing_status` (or a `title_transaction_work` child table) and move the lifecycle columns there (section E3).
5. Keep `vehicles.customer_id` / `deals.customer_id` as "current link" conveniences; `customer_vehicles` remains the ownership history.

---

# I. Employee experience review

## I1. What an employee must do today for one common retail title (happy path)

| Step | Screen(s) | Actions | Re-entry |
| --- | --- | --- | --- |
| 1. Find or add the vehicle | `/vehicles` → `/vehicles/new` or import | 1 form (VIN decode, customer, deal number, dealership) | Customer created separately or picked |
| 2. Set up the title job | Vehicle page → Title Transaction → Overview | Set transaction type, assignee, next action, target date, follow-up | Type and stage are not derived from the vehicle/customer |
| 3. Record that the title arrived | Either "Record Title Activity" (inner panel) or "Receive title" (composite button) | Choose location, date, receiver, notes | Two different forms do the same thing; one writes a transaction, one does not |
| 4. Collect documents | Vehicle page → Documents tab or BMV Documents → start workflow and upload requirements | Upload files, set overrides/not applicable | Same file often uploaded twice; checklist ignores workflow uploads |
| 5. Start a customer transfer and deadline | `/transfers/new` (or from customer/vehicle) | Vehicle, customer, deal number, purchase state, purchase date, tag, payment window, fee amounts | Vehicle/customer/deal re-entered; deal number copied; tag fields computed |
| 6. Submit to BMV | Vehicle page → Record BMV Submission (or submission batch) **and** BMV workflow → change status/submission fields **and** transfer → status "submitted" + date + receipt | 3 status changes, 3 date entries, BMV office up to 3 times, receipt up to 3 times | Same facts in up to three places |
| 7. Mark fee paid | Title Transaction → Activity tab → proof form (`fees_amount`, receipts) and/or record an expense (`bmv_fees`) | Two separate records; not linked | No paid flag exists |
| 8. Track BMV answer | Earnings → Title Earnings → BMV status, or Activity proof | Setting `bmv_status` rewrites the vehicle stage | Workflow status must be updated separately |
| 9. Record return | Receive back via "Record title return" (composite) or title activity `bmv_return`; workflow → return date; transfer → completed | 2–3 entries of the same date | Custody location only updated by one path |
| 10. Complete the customer transfer | `/transfers/[id]` → complete (date, employee, notes) | Completion writes a title transaction and "with customer" but no processing stage or movement | Customer transfer shows Completed; title panel may not |
| 11. File / deliver | "File title" button (sets filed_stored + filing location) | Optional | `filed_stored` drops out of the "Completed" workspace view |

A retail job that uses all systems touches **up to seven screens** (`/vehicles`, vehicle page, `/transfers/new`, transfer detail, `/bmv-documents/workflows/[id]`, `/earnings/submissions` or the title Earnings tab, `/title-deadlines` to check priority), with **3 independent status updates**, **2–3 duplicate date/office/receipt entries** and **1–2 duplicate uploads**. The task says a worker should be able to find the vehicle, open its transaction, see status, do the work (documents, custody, submission) and finish without visiting other modules; that is not possible today because the transfer, BMV workflow and BMV submission/earning each need another module.

## I2. Where employees get lost or blocked

- **What is the status?** Three answers in three modules (TS-02).
- **Where is the title?** Title location vs physical location vs the free-text location on transaction/transfer (TS-04). At creation the record says the dealership name, which can be read as "in hand" before receipt.
- **What do I do next?** Manual `next_required_action` goes stale; computed `next_actions` ignores `waiting_on`; dashboard hides items while waiting; some prompts (checklist) are wrong because of the document mismatch.
- **Which list is my queue?** Five overlapping lists (TS-13). `/title-records` shows legacy statuses; `/vehicles` has 16 filters; the "All Title Transactions" view shows the vehicle status on every transaction row.
- **Which screen do I edit?** The vehicle page has an inner "Title record details" panel and an outer "Title Transaction" panel that both change the same status. "Record Title Activity" and the composite stage buttons overlap.
- **Duplicate checks / page errors**: the earlier baseline (VM-002) showed a transfer auto-created customer with no location giving staff a 404 and invisible search result. That is a data-scope bug, but it amplifies the process confusion.
- **Mobile**: cards are usable at 390 px, but the vehicle page is very long and the same title facts repeat, which makes phone use slow.

## I3. Opportunities to consolidate (no new features)

1. One primary action area per transaction, driven by the stage ("Receive title", "Gather documents", "Submit to BMV", "Record return", "Complete").
2. One status chip per transaction everywhere (lists, dashboard, customer profile, vehicle header), taken from one field.
3. One location + custodian strip with a "Transfer custody" action.
4. One documents list per transaction, matched by role code, upload once.
5. One BMV record per transaction, with a "Submit" action that captures office, date, submitters, fee and proof.
6. Keep the dashboard layout unchanged (owner rule); change what it reads from.

---

# J. Proposed future architecture

## J1. Shape

```
CONTACT <-> CUSTOMER / DEALER
   |            |
   |            +--> DEALS (deal record; customer_id, location_id, deal_date...)
   |                    ^  deal_id (new FK)
   v                    |
VEHICLE (VIN master) ---+---- deal_id
   |
   +--> TITLE TRANSACTION  (the spine; many per vehicle; one per processing job)
          id, vehicle_id, deal_id (new), customer_id, category, event_type,
          transaction_date, title_state, source/dealer, notes, created_by
          -- work/lifecycle columns moved here (or 1:1 work row):
             processing_status (11 values)
             assigned_employee_id
             waiting_on, waiting_reason
             action_due_date, follow_up_date, last_follow_up_at
             completed_at, completed_by
             origin (manual | customer_transfer | insurance | import)
          -- current custody (typed refs; section G)
          -- checklist snapshot (codes required at creation)
          |
          +--> TITLE DOCUMENTS  (attachment_links: file + role code)
          +--> TITLE CUSTODY MOVEMENTS (append-only; previous/new typed refs)
          +--> BMV SUBMISSIONS (one or more; office, dates, fee/paid, proof,
          |        bmv_status, return dates)
          +--> TITLE EXCEPTIONS (blockers, typed, resolved)
          +--> TITLE EVENTS / HISTORY (stage changes, follow-ups, notes)
          +--> EMPLOYEE EARNINGS (generated on qualifying BMV submission;
                   unique submission_id; unchanged payroll rules)

CHILD "SALE/CLAIM" PROCESSES (optional, linked to a transaction)
   CUSTOMER TRANSFER / DEADLINE  (tag, target dates, customer payment status)
        -> link: transaction_id (new). Completion emits one workflow event
           on the transaction, it does not write a second status.
   INSURANCE TOTAL LOSS  (claim, settlement, disposition, brand)
        -> link: transaction_id (already exists). Claim facts do not own the
           title stage; they set blockers/conditions the stage rules read.
   BMV WORKFLOW / DOCUMENT PACK  (templates + requirements)
        -> link: transaction_id + optional bmv_submission_id (new). Optional
           helper; its "status" is computed from its requirements + the
           submission record.

CONFIG
   TITLE REQUIREMENTS: one table by (state, category ± vehicle_type) -> codes
   BMV LOCATIONS directory, DEALERSHIP LOCATIONS directory, contacts/users
   STATE RULES: temp tag rules (existing, good) + document requirement rows
   TITLE AGING SETTINGS (internal targets)

DERIVED VIEWS (no storage)
   current status chip, next required action, missing documents, aging,
   dashboard priority, "completed" flag, BMV pack readiness
```

## J2. Sources of truth (one per fact)

| Fact | Single home |
| --- | --- |
| Is the job open / where is it | `title_transactions.processing_status` |
| Who is doing it | `title_transactions.assigned_employee_id` |
| What it needs next | derived from stage + blockers + checklist + waiting_on |
| What state/type it is | transaction's `title_state` and `title_transaction_type` (category) |
| Where the paper title is / who holds it | transaction's typed custody fields; history in custody movements |
| Required documents | requirement rules by state + category; snapshot of codes on the transaction |
| Are they present | derived from linked documents with roles + overrides |
| BMV submission facts | the BMV submission row (one place; workflow shows it, does not copy it) |
| BMV payment | same submission row (`fee_amount` + paid flag/date/method/proof) |
| Title returned | submission `return_received_on` + custody movement to the received location |
| Is it complete | stage = completed (derived check: no open blockers, return received, final custody set) |
| Deal number | `deals` row; copies are display snapshots only |
| Customer transfer lifecycle | `customer_transfers` (sale side), linked to transaction; completion is an event that advances the transaction stage |
| Insurance claim facts | `insurance_total_loss_details`; stage is on the transaction, with claim facts as blockers |
| Earnings | `employee_title_earnings` (unchanged rules: one per qualifying BMV submission) |

## J3. What is deliberately NOT proposed

- No new workflow per transaction type (one framework, typed detail blocks).
- No removal of working features: insurance workspace, customer deadlines/tags, BMV documents/templates/library, customer transfer, batch submission and earnings all stay. They connect to the transaction spine instead of running beside it.
- No rewrite of the dashboard layout (owner rule); the dashboard reads the transaction spine.
- No removal of history tables; `title_processing_history`, movements, exceptions, audits, submission records stay.

## J4. Retirement / merge list (after migration, owner-approved)

| Item | Action |
| --- | --- |
| `title_records.processing_status` / lifecycle fields | Move to per-transaction lifecycle; keep `title_records` as title identity (state, title number, legacy holder) plus a convenience latest-transaction pointer |
| `title_records.title_status` | Read-only compatibility column; remove after all views read the new stage |
| `title_records.title_location`/`title_location_id` | Retire as current location (legacy display only) |
| `title_records.title_transaction_type` | Derived display (latest transaction) |
| `title_status` values on lists, `/title-records` legacy page | Replace with transaction stage; decide whether `/title-records` is removed or becomes a title-identity list |
| `bmv_workflows.status` as submission state | Computed pack readiness; submission state comes from the BMV submission row |
| `insurance_total_loss_details.stage` | Remove copy; history stays in `insurance_activity` and shared stage history |
| `title_document_requirements` + `bmv_template_requirements` + `title_state_brand_rules.document_checklist` | One requirement table; BMV templates reference codes |
| `title_custody_locations` | Optional storage labels under dealerships; not a parallel location system |
| `title_submissions` (legacy schema), `title_completions` trigger, `expenses.title_transaction_id` (never written; read by bulk-actions) | Confirm unused for writes, then stop writing / leave in place for history |
| `PROCESSING_STAGE_LEGACY_STATUS` mapping | Needed only for the migration window |

---

# K. Proposed simplified future workflow

```
STEP 1  FIND OR ADD VEHICLE
        VIN decode + customer + deal + dealership (existing form)
        -> vehicle + deal + title transaction #1 auto-created
           stage = awaiting_title   custody = not_received (no location claim)

STEP 2  OPEN THE TRANSACTION (vehicle page, one workspace)
        Header shows: vehicle, deal, customer, category, STAGE, assignee,
        NEXT ACTION (computed), waiting-on, target date, follow-up,
        title location + custodian, missing documents count, BMV status, paid?

STEP 3  RECEIVE THE TITLE (stage action "Title received")
        location (dealership / person / storage), date, receiver, proof
        -> movement appended; stage -> awaiting_documents or ready

STEP 4  DOCUMENTS
        Checklist generated from state + category (+ pack), each item has a
        role code; upload once and assign the role (or override with reason)
        -> stage becomes ready automatically when required items are complete

STEP 5  SET CUSTODY
        Location type + ref + custodian (employee/contact/BMV office/dealer),
        optional note/proof -> movement appended
        "Send to BMV" moves custody to the selected BMV office

STEP 6  SUBMIT TO BMV (stage action "Submit to BMV")
        BMV office, date, submitting employee, method, reference,
        fee amount, paid now? (paid flag/date/method/receipt), documents
        -> BMV submission row created; stage -> at_bmv
        -> if employee pay rules apply, earning generated once (unchanged)

STEP 7  TRACK BMV
        bmv_status = submitted -> pending -> approved | rejected
        rejected: stage -> exception, reason recorded, resubmission creates a
        new submission under the same transaction
        approved: stage -> awaiting_return (payment status unchanged)

STEP 8  RECORD TITLE BACK
        return date, received by, location, tracking, proof
        -> submission return fields + custody movement; stage -> received_back
        -> if this is a customer sale, completing the linked customer transfer
           is the same action (advances the transfer and the transaction)

STEP 9  FINISH
        deliver/file: final location + custodian + date -> stage = completed
        completion = stage completed AND no open exceptions
```

## K1. Existing vs proposed (comparison)

| Question (section 15) | Today | Proposed |
| --- | --- | --- |
| 1. What does the employee do first? | Find/add vehicle, then guess between two date-entry paths, the transfer module and the BMV module | Find/add vehicle; the transaction is created with it; the single "Next action" button says what to do |
| 2. Auto-populated information | Vehicle/title record, deal row, dealership, BMV office default, stage map on some events, earning rate | Same plus title state, deal, customer, previous custody, category, requirement set, next action, target defaults |
| 3. Manual entry left | Location, custodian, dates, BMV office, receipt, fees, next action, follow-up, assignment, waiting-on, documents, transfer/tag data, claim data | Only facts only a human knows: dates, received-by, office, references, fee paid, proof, notes, blockers, target/follow-up |
| 4. What determines the state? | `title_records.title_state` (defaults from vehicle BMV state), transfer `destination_title_state`, insurance fields | Transaction `title_state`, pre-filled from vehicle/transfer; editable; drives requirement rules |
| 5. Required documents | Three configs; checklist by filename; empty on fresh DB | One rules table by state + category; checklist by role code; seeded and owner-verified |
| 6. Physical title tracking | Two current fields (title location, physical location), 12-name picker | One typed location field (dealership/BMV/person/storage/in-transit/not-received/unknown/lost) |
| 7. Custody transfer | Movement form (or transaction form auto-movement); custodian free text + optional employee | "Transfer custody" action: new location + new custodian (employee/contact/BMV office/dealer) + date + note + proof; append-only |
| 8. Next action | Manual text + partial derived hints | Derived from stage + blockers + missing docs + waiting-on; manual note optional |
| 9. Submission recording | Three places (transaction+submission, workflow, transfer) | One BMV submission row per transaction; workflow shows pack prep only |
| 10. Payment recording | `fees_amount` number and/or expense | Paid flag + amount + date + method + receipt on the submission; expense link optional |
| 11. Title return | Composite button or return activity; workflow return date; transfer completion date | Return fields on the submission + custody movement in the same action |
| 12. Completion | Four definitions (TS-10) | Stage = completed with no open blockers; one rule for every list and the dashboard |

**What the employee sees**: one status chip, one next-action button, one checklist, one custody strip, one BMV card. Transfers, insurance and BMV packs appear as linked side panels on the same transaction page instead of separate queues with their own statuses.

---

# L. Prioritized improvement plan

## Critical architectural corrections (must come first)

| ID | Item | Why first | Size | Source finding |
| --- | --- | --- | --- | --- |
| C1 | Make the **title transaction** the lifecycle owner: add per-transaction stage/assignee/blocker/dates/completion (new table `title_transaction_work` or columns on `title_transactions`), backfill from `title_records`, switch readers | Everything else (status, custody, checklist, next action) hangs on it. Without it, a VIN with two jobs can never be right. | L | TS-01 |
| C2 | Stop double-writing `title_status` and stop copying insurance/submission states into the vehicle stage; derive compatibility `title_status` during transition; make transfer completion advance the transaction stage; make BMV status update the transaction stage by rule | Removes the proven divergence (completed transfer showing "Awaiting original title") | M | TS-02, TS-07, TS-09 |
| C3 | Define **one completion rule** and one "completed" filter for dashboard, workspace, lists and reports | Without it, \"done\" means four things | S–M | TS-10 |
| C4 | Link customer-transfer, insurance and BMV-workflow rows to a transaction (`transaction_id`), and replace `title_records.deal_number`/`customer_transfers.deal_number`/workflow deal copies with `deal_id` + snapshot display | Stops the same job existing twice | M | TS-03, TS-06 |

## High-priority workflow improvements

| ID | Item | Size | Source |
| --- | --- | --- | --- |
| H1 | **Location & custody**: two typed fields (location: dealership/BMV/person/storage/in-transit/not-received/unknown/lost; custodian: employee/contact/BMV office/dealer), linked to real directories; "not received" default at creation (never imply the title is at the dealership); single "Transfer custody" action | M | TS-04, TS-14, G |
| H2 | **Documents**: one file + role links (`attachment_links`), one requirement table by state + category with stable codes, replace filename matching with role links; include workflow/customer/transfer docs; seed rules after owner verification | M–L | TS-05, TS-16, H |
| H3 | **BMV submission**: one record per submission with office, date, submitter, method, references, fee + paid flag/date/method/proof, BMV status, return date; workflow becomes an optional document pack with computed readiness; bank the rule that submission ≠ payment ≠ completion | M | TS-03, H4 |
| H4 | **One next action**: compute from stage + blockers + missing docs + waiting-on; keep manual note optional; add due dates to exceptions; clear waiting-on on unblock | S–M | TS-08 |
| H5 | **Transaction categories**: add wholesale, repossession, repossession resale, title correction as categories with optional typed detail blocks and rule-based documents; keep one stage framework | M | TS-11, F4 |
| H6 | **Deal records**: add `deal_id` links, implement deal add/edit/remove on customer profile with vehicle sync and duplicate-number check per location | S–M | TS-06, section 4 |

## User experience improvements (reorganise, do not add)

| ID | Item | Size |
| --- | --- | --- |
| U1 | Vehicle transaction workspace: one header strip (vehicle/deal/customer/status/next action/assignee/custody/missing docs/BMV/paid), one primary stage button, tabs Overview | Documents | Custody & BMV | History. Merge the outer Title Transaction panel and inner Title record details; remove duplicate status/action entry points | M |
| U2 | One queue: `/vehicles` views read the transaction stage; retire or relabel the legacy `title_status` filter and `/title-records`, or make `/title-records` a title-identity list; keep `/transfers`, `/title-deadlines`, `/bmv-documents` reachable from the same header | S–M |
| U3 | Consistent labels: title location vs vehicle location vs dealership; one chip colour per stage; one date language (target vs legal deadline) | S |
| U4 | Vehicle page length: move Expenses / Transfers / Deadlines into compact summary rows that link to their detail, keep data on the same page | S–M |
| U5 | Dashboard (layout frozen): read the transaction spine; do not show two chips for the same job | S |

## Optional future enhancements

- Per-type automatic requirement packs (BMV document packs linked to transactions with one upload set).
- Exception due dates and escalation reminders.
- Batch-level completion status computed from item submissions.
- Notification on stage change, BMV rejection and exception open for the assignee.
- Saved views / personal queue beyond the existing dashboard buckets.
- Separate "filing" state only if owners require it (otherwise completion covers it).

---

# M. Data migration and risk assessment

**Principle:** additive migration first, read from new, switch views, then retire old writes in a later step. Nothing is deleted; all history tables remain. Production is never touched during the audit and any migration is rehearsed on an isolated copy first.

| Step | Change | Risk | Mitigation |
| --- | --- | --- | --- |
| M1 | Create `title_transaction_work` (or add columns to `title_transactions`): stage, assignee, waiting_on/reason, target date, follow-up, completion fields, origin | Low (additive) | Nullable/defaulted; no reads yet |
| M2 | Backfill: for each vehicle, put the current `title_records` lifecycle on the **latest relevant transaction**; if a vehicle has no transaction yet, create nothing and keep the vehicle-level fields as the starting point (or create one synthetic "opening" transaction only on owner approval) | Medium | Idempotent SQL; counts logged; ambiguous multi-transaction vehicles listed for manual review |
| M3 | Map old 23 stages to the 11 proposed stages with a lookup table; keep old value in `legacy_status` during transition | Low | Mapping reviewed by owners; reversible |
| M4 | Backfill `deal_id` on title transactions/transfers from `vehicles.deal_id` where unambiguous; leave NULL where the vehicle has no deal | Low | Report NULLs |
| M5 | Typed custody backfill: map `physical_location` names to locations/bmv_locations/custody locations where exact; map custodian user ids/names to users/contacts where exact; everything else becomes `unknown` with a review flag | Medium | Read-only report of unmatched values before running; never guess; keep original text in `location_detail` |
| M6 | Default `not_received` for titles whose stage is `awaiting_original_title`/`waiting_to_receive` and whose only location is the dealership default from creation (TS/G1) — **requires owner-confirmed rule** | Medium | Only with approval; report count first |
| M7 | Requirement seeds by state/category | Medium (legal) | Owner/legal sign-off against current IN/OH/KY procedures; rules are versioned/effective-dated like temp tag rules |
| M8 | Attachment role links: new table; existing attachments remain linked to their one owner (re-type as link rows with a default role derived from category) | Medium | Keep `attachments.entity_type/entity_id` readable during transition; no file moved |
| M9 | BMV workflow link to transaction/submission; workflow status reads become computed; submission facts remain on `title_bmv_submissions` | Medium | Backfill link by `vehicle_id` where exactly one workflow exists; manual link otherwise |
| M10 | Insurance stage copy removed; claim facts become conditions on the transaction stage | Medium | Backfill transaction stage from the claim stage; keep `insurance_activity` history |
| M11 | Customer transfer completion updates the transaction stage (same event, same transaction); reversal path designed | Medium | Existing completed transfers listed; owner decides whether to advance their linked transaction stage in backfill |
| M12 | Retire legacy writes (`title_status`, old status forms, `title_records.title_transaction_type`) only after all readers switch; drop nothing until a later approved cleanup | Low | Remove in a separate migration after a full release cycle |

**Risks to watch**

- **Data loss:** none intended; all changes additive; no deletes; existing IDs preserved; `title_transactions`, `title_movements`, audited payroll tables stay.
- **Wrong backfill of history:** a vehicle with several old transactions has one shared stage today; assigning it to the latest transaction is a judgement. List those vehicles first and let owners confirm.
- **Scope visibility:** moving the stage to transactions must keep `dealership_location_id` scope on the vehicle and transaction; revisit `NULL` location records (VM-002/VM-003).
- **Payroll:** earnings generation stays keyed to `title_bmv_submissions` (one per qualifying submission, idempotent). Do not change payroll tables or generation rules in these phases.
- **Dashboard constraint:** the dashboard layout is frozen. Only its data source changes; verify counts against old numbers during transition.
- **Legal/tax content:** any state requirement list (IN ST-108/ST-921/reassignment/POA/odometer/VIN/repossession/duplicate; OH applications/reassignment/out-of-state/tax/repossession/duplicate; KY applications/transfers/out-of-state/inspection/tax) must be verified by the business against current procedures. This audit does not assert legal or tax requirements.
- **Deal number cleanup:** existing duplicates must be reported, not merged automatically.
- **Bulk actions / permanent delete:** dependency checks must learn the new link tables before they are added.

---

# N. Testing plan (before any change is approved)

Every phase follows the earlier baseline QA approach: isolated database migrated from empty, production build, synthetic records, no production access. Tests run after each phase and a full pass before release.

| Area | Required tests |
| --- | --- |
| Migration | Migrate 001–053 then the new migration(s) on empty DB; migrate a copy of a snapshot-like dataset; idempotent rerun; row counts before/after for every title table; no orphaned rows; constraint checks |
| Per-transaction lifecycle | Same VIN with two transactions: independent stage, assignee, custody, checklist, completion; stage transition rules accept/reject correctly; history recorded with actor and note; concurrency (two updates) |
| Status consistency | Customer transfer completion advances the linked transaction; BMV approved → awaiting return; rejected → exception; insurance claim facts update conditions without overwriting an active unrelated stage; no writes to legacy `title_status` after switch; dashboard counts match old definitions during transition (or intentional diffs are signed off) |
| Custody | Every location type and custodian type; add-person flow; movement append-only; acknowledgement; special states (not received, in transit, unknown, lost); vehicle location never changes when title custody changes; historical movements unchanged after directory edits |
| Documents | Upload once, link to several owners; checklist satisfied by role not name; overrides; BMV pack and workflow docs included; removal rules; permission checks on the shared file route; version history |
| BMV submission | Submit → pay (separately) → BMV status → return → complete in every order that rules allow; payment without completion; completion without payment blocked or flagged; rejected then resubmit as a new submission; proof numbers and fees saved; earnings generated once per qualifying submission, no duplicate on retry/edit |
| Deal / customer / vehicle | One customer with several deals and vehicles; deal linked to transaction and transfer; duplicate deal number per location blocked or flagged; customer transfer creates the transaction link; historical deals unchanged |
| Deadline and next action | Legal deadline vs internal target labels; tag rule version changes do not rewrite saved dates; follow-up overdue/upcoming; waiting-on suppresses "do now" prompts and clears correctly; exceptions with due dates |
| Permissions and scope | Restricted staff see only their locations and assigned records; all new tables/APIs inherit the same scope; Master Admin/manager/admin/employee matrix; compensation masking unchanged |
| UI regression | Vehicle workspace loads, tabs, buttons by stage; one primary action; dashboard unchanged layout; mobile 320–430 overflow scan; keyboard/focus on new controls |
| Payroll regression | Existing `qa-earnings`, `qa-unified-title-compensation`, `qa-employee-payment-allocations`, `qa-rbac-earnings` all pass unchanged |
| Reports / exports | Title operations export, reports, weekly summary snapshots still match; no column loss |
| Bulk actions | Archive/restore/permanent delete on vehicles, title records, transactions with new link tables; dependency blocks work |

Regression commands and clean-database steps are in `VIP_MOTORS_REGRESSION_REPORT.md`; add new checks for each TS finding, and keep every existing check passing or explicitly renegotiated with the owner.

---

# 17. Implementation phases, order and dependencies

Do not run phases in parallel where a later phase reads what an earlier one changes.

| Phase | Content | Depends on | Exit condition |
| --- | --- | --- | --- |
| **1 — Sources of truth** | C1 per-transaction lifecycle; C2 stop duplicate status writes; C3 one completion rule; C4 transaction links; migrate readers (dashboard, lists, workspace, searches, reports) | Owner decisions D1–D3 (section 18) | One stage, one completion, one history; transfer completion advances the transaction in tests |
| **2 — Transaction creation and processing** | One creation path (vehicle + transaction), categories expanded (H5), rule-driven stage actions for receive/docs/ready/submit/return/complete (H4 next action), retire the second status form | Phase 1 | New transaction on same VIN works independently; old records still readable |
| **3 — Location and custody** | H1 typed location/custodian, directory links, add-person, transfer-custody action, not-received default, retire `title_location` current use | Phase 1 (work row exists) | Every title has a truthful location/custodian or an explicit special state; movement history intact |
| **4 — Documents and BMV** | H2 one document + role links + one requirement table; H3 one BMV submission record with paid flag and return; workflow becomes document pack with computed readiness; seed rules after legal review | Phases 1 and 3 (custody/office refs) | One upload satisfies checklist + workflow; BMV facts entered once; submission/payment/return/complete are independent and tested |
| **5 — Vehicle, customer, deal integration** | H6 `deal_id` links and deal management; link transfers/insurance cleanly; deal duplicate check; customer profile deals actions | Phase 1 | Customer has many deals/vehicles; each transaction/transfer names its deal; no copy drift |
| **6 — Navigation and UX** | U1 consolidated transaction workspace, U2 one queue, U3 labels, U4 compact summary rows, U5 dashboard reads new spine without layout change | Phases 1–5 | An employee can complete a retail title without leaving the transaction workspace except for linked side panels; no duplicate entry points |
| **7 — Regression and data integrity** | Full test plan (N), migration rehearsal on a realistic copy, row-count and history checks, permissions/mobile checks, owner sign-off | Phases 1–6 | All suites pass; no unexplained count differences; audit re-run |

**Safest order:** 1 → 2 → 3 → 4 → 5 → 6 → 7. Phase 3 and Phase 5 can overlap with 2 only if they touch disjoint files; Phase 4 needs the transaction work row and the typed BMV office reference. Nothing in phases 1–5 removes an existing feature; UI consolidation (6) is last so staff keep working screens until the data behind them is clean.

---

# 18. Decisions needed from the owner before Phase 1

1. **D1 — Backfill rule for existing vehicles with several transactions.** Assign the current vehicle-level stage to the latest transaction, or list ambiguous records for manual review? (Recommended: latest transaction where unambiguous; review list otherwise.)
2. **D2 — Completion definition.** Keep "filed/stored" as a separate stage or treat completion as "title delivered or filed"? (Recommended: one `completed` stage; filing location recorded on completion.)
3. **D3 — Transaction categories.** Confirm additions for wholesale, repossession, repossession resale and title correction, and whether title correction earns per-title pay (today it does not qualify).
4. **D4 — State requirement rules (legal/tax).** Who verifies IN (ST-108, ST-921, reassignment, POA, odometer, VIN inspection, repossession, duplicate), OH and KY document sets against current procedures before seeds are enabled?
5. **D5 — "Not received" correction.** Approve changing the creation default so a new title record never shows the dealership as title location before receipt.
6. **D6 — Customer transfer and title.** Confirm that completing a customer transfer should advance the linked title transaction (to received_back/completed per state), and define reversal behaviour.
7. **D7 — BMV payment.** Confirm whether fee/tax payments made at the BMV should be a flag on the submission, an expense, or both linked.
8. **D8 — Existing deal-number duplicates.** Approve a read-only duplicate report before adding a per-location uniqueness rule.
9. **D9 — Legacy surfaces.** Keep `/title-records` (as title-identity list) or retire it after the switch?

**No architectural change has been made.** This report is the audit deliverable; implementation starts only after approval of the plan and the decisions above.





