# VIP Motors — Operational Workflow Integration

Isolated QA implementation. No production database changes, migrations, deployment, commit or push to `main` were made.

- QA run: December 30, 2026 — local QA database `vip_qa` on port `55432`; built app served on port `3001`.
- Automated QA: **84 / 84 passed** (`artifacts/operational-workflow-qa/results.json`).
- Migration `073_operational_workflow_integration.sql` was applied **only** to the local QA database. It is not applied to production.

---

## 1. Existing-feature audit

| Area | What already works | What partially works / gap | Connection problem found |
|---|---|---|---|
| Customers | Authoritative `customers` + `contacts`, customer profile, deal numbers, vehicles, transfers, notes, documents, expenses, customer activity | No single account view combining vehicles, deals, title-fee balances and charge-offs | Office staff had to jump between customer tabs, transfers and expenses to understand an account |
| Vehicles | Vehicle workspace, owner, deal number, dealership, documents, title operations, lifecycle events, repo endpoint | Charge-offs and repossession review were not connected to the vehicle/title environment | Repo task context had to be re-entered; vehicle page did not show charge-off documents except as shared files |
| Deals / dealerships | `deals`, `customer_deal_numbers`, `locations`, location scoping helpers | Expense did not link to the current `public.deals` table even though a legacy table had `deal_id` | Users re-entered deal/location context; expenses could not be related to a current deal |
| Expenses / receipts | Expense creation/update, employee submit + supervisor review workflow, categories, totals, reports, attachment receipts, expense audit | Receipt capture had no OCR/prefill step; expense form could not select a deal or title transaction; `public.expenses` lacked `deal_id` and `title_transaction_id` | Expenses were disconnected from vehicles, customers, deals and title transactions |
| Documents | Shared `attachments` table, private storage, categories, versions, download permission, vehicle document library, customer documents, expense receipts | `charge_off` was not an allowed attachment owner; attachment `dealership_location_id` and `vehicle_id` were not populated for expenses/charge-offs | Charge-off/receipt files could not reliably inherit the parent record's dealership/vehicle for scoped views |
| Title processing | Title records, title transactions, title operations bundle, exceptions (`title_exceptions`), event history, documents, BMV submission data, assignment and dashboards | No `repossession_review` exception type; no task creation from a financial charge-off | Repossession reviews were not routed to title staff |
| Repossessions | Existing `POST /api/vehicles/[id]/repossession` creates a title transaction and optionally updates vehicle status/location | Domain logic was embedded only in the vehicle route | Charge-off recovery would have had to duplicate repossession logic |
| Notifications | `email_deliveries`, `queueNotification`, email templates, preferences, direct Brevo service for title operations | No templates/helpers for expense review, repossession review/approval, or charge-off status updates | Employees were not told when a receipt or repossession needed attention |
| Roles/permissions | Server-side RBAC via `role_permissions`, location scopes, `requireAccess`/`accessHas` | Dealership Administrator did not have `titles:approve` by default | Repossession approval permission needed an explicit grant |
| Audit/history | `audit_log`, `customer_activities`, `title_exception_events`, `vehicle_lifecycle_audit` | Charge-off events did not exist | No trace of financial charge-off through title completion |
| Dashboard/tasks | My Work, exceptions, title operations, assigned employees, dashboard priority | Charge-off follow-up was not visible as work | Work could be missed unless someone opened the customer record |

---

## 2. Operational workflow diagram

```text
RECEIPTS & EXPENSES
Upload receipt (PDF/JPG/PNG) ──► OCR/text scan ──► Review extracted fields
        │                                               │
        │                                               ▼
        └──────────► Apply/confirm values ──► Select dealership, vendor,
                                                 vehicle, customer, deal,
                                                 title transaction ──► Save expense
                                                                          │
                                               Receipt attached once to expense
                                                                          │
                          ┌───────────────────────────────────────────────┼──────────────────────────────┐
                          ▼                                               ▼                              ▼
                  Expense record / report                    Vehicle document library            Customer documents / expenses

CUSTOMER ACCOUNT → CHARGE-OFF → REPOSSESSION → TITLE
Office employee opens Customer → Account tab
        │
        ▼
Review vehicles, deal numbers, title fee balance/payment history, existing charge-offs, documents
        │
        ▼
Record Charge-off (financial record) ── optional: request repossession review
        │                                               │
        │                                               ▼
        │                          Existing title_exceptions task type = repossession_review
        │                          Assigned to title processor; notification + direct link
        │                                               │
        │                                               ▼
        │                          Title processor reviews account, vehicle, document; adds task note
        │                                               │
        │                                               ▼
        │                          Administrator approves repossession (titles:approve)
        │                                               │
        │                                               ▼
        │                          Title processor submits referral
        │                                               │
        │                                               ▼
        │                          Record recovery ──► shared repossession helper
        │                                               │
        │                                               ├──► one title_transaction (repossession_title_processing)
        │                                               └──► optional vehicle status/location (confirmed by user)
        │                                               │
        │                                               ▼
        │                          Complete title processing ──► resolve review task
        │
        └── Financial-only charge-off stays `recorded`; no recovery is allowed until review + approval

Every step writes customer activity, audit log and title exception event history; status notifications go to creator, assignee and approver without duplicates.
```

---

## 3. Integration map

| Record / action | Authoritative source | Connected to | Reused mechanism |
|---|---|---|---|
| Customer account | `customers`, `contacts`, `customer_vehicles`, `deals`, `customer_deal_numbers`, `customer_transfers` | Account tab, charge-offs, expenses, documents, notes, activity | Existing customer profile queries + `CustomerWorkspaceNav` |
| Receipt → expense | `expenses` + `attachments` (`entity_type = expense`) | Dealership, vendor, vehicle, customer, deal, title transaction | Existing expense form/API/attachments; new scan endpoint only returns suggestions |
| Expense ↔ deal/title transaction | `expenses.deal_id`, `expenses.title_transaction_id` | Vehicle, customer, title transaction, deal number | Existing expense validation, listing and links |
| Charge-off | `charge_offs` (one new table) | `customer_id`, `vehicle_id`, `deal_id`, `dealership_location_id`, `account_reference`, `title_exception_id`, `title_transaction_id` | Existing customers/vehicles/deals/locations/title records |
| Repossession review task | `title_exceptions` (`exception_type = repossession_review`) | Vehicle, title record, assigned title employee, dealership location | Existing `createTitleException` / `resolveTitleException`, task events, title operations bundle |
| Repossession approval | `titles:approve` permission | Dealership Administrator / Master Administrator | Existing role permission infrastructure |
| Recovery | Shared `recordVehicleRepossession` helper | Vehicle lifecycle, title transaction, audit log | Existing `createTitleTransaction` + vehicle update rules |
| Charge-off documents | `attachments` (`entity_type = charge_off`) | Charge-off, vehicle, customer, dealership | Existing `AttachmentManager`, private storage, history, permissions |
| Notifications | `email_deliveries` | Assigned employee, creator, approver, eligible administrators | Existing `queueNotification`, templates and preferences |
| History | `customer_activities`, `audit_log`, `title_exception_events` | Customer account timeline, vehicle/title history | Existing history infrastructure |

---

## 4. Existing components and infrastructure reused

- `customers`, `contacts`, `vehicles`, `deals`, `customer_deal_numbers`, `customer_transfers`, `locations`, `title_records`, `title_transactions`, `title_exceptions`, `title_exception_events`.
- `expenses` creation/update/list/totals/reports and employee expense-review workflow.
- `attachments` storage, metadata, categories, private file route, vehicle document library, customer documents, expense receipts.
- `email_deliveries` via `queueNotification`, existing email templates, notification preference support.
- RBAC: `roles`, `permissions`, `role_permissions`, `user_locations`, `requireAccess`, `accessHas`, location scoping.
- Shared UI: `ExpenseForm`, `AttachmentManager`, `CustomerWorkspaceNav`, `TitleOperationsPanel`, vehicle workspace tabs, existing navigation.
- Existing repossession transaction type `repossession_title_processing` and BMV location rule.
- Existing audit/history: `audit_log`, `customer_activities`, `title_exception_events`.

---

## 5. Actual gaps identified

1. No receipt scan/prefill path; receipts and expense records were not directly linked from vehicle/title context.
2. Current `public.expenses` lacked `deal_id` and `title_transaction_id`; the deal link existed only in the legacy schema.
3. No charge-off domain record or status lifecycle.
4. No repossession review task type in the existing title exception system.
5. No shared repossession helper for charge-off recovery and the existing vehicle repossession endpoint.
6. No notification templates for expense review, repossession review/approval, or charge-off status.
7. `attachments` did not allow `charge_off` as an entity type; expense/charge-off uploads did not populate vehicle/location scope columns.
8. Dealership Administrator lacked `titles:approve` by default for separation-of-duties approval.
9. Customer workspace had no account tab combining vehicles, deals, payment history and charge-offs.

---

## 6. Changes implemented

### Receipts and expenses
- `lib/receipt-scan.ts` + `app/api/expenses/receipt-scan/route.ts`: PDF/image receipt extraction with selectable PDF text or OCR (`@hyzyla/pdfium`, `sharp`, `tesseract.js`). Returns suggested vendor/date/amount/category/description, confidence, warnings and raw text. **Never saves an expense.** HEIC is rejected for scan with a clear message.
- `components/ExpenseForm.tsx`: receipt selection + "Scan receipt to prefill" + mandatory review card + explicit "Apply extracted values"; deal and title transaction selectors; association visibility for employees with vehicle/customer view permission.
- `lib/expenses.ts`: added `deal_id` and `title_transaction_id` validation/linking, automatic vehicle/customer fill from title transaction or deal, list joins, vehicle expense query expanded to expenses linked through title transactions/deals, and association option queries.
- Expense pages pass dealer/title/deal options and association permission.
- Existing employee submission/review workflow preserved; new expense-review notification sent when an employee submits an expense.

### Customer account
- New `Account` tab in `components/CustomerWorkspaceNav.tsx` and `components/CustomerAccountWorkspace.tsx`.
- `app/(app)/customers/[id]/page.tsx` loads existing vehicles, deals, transfers, charge-offs, charge-off attachments, employees, locations and BMV locations.
- Shows account status, title-fee balance and payment history from existing `customer_transfers`, vehicles, deal numbers, links to existing customer tabs, existing charge-offs with status, documents and actions.
- Financial amounts respect `expenses:view`; edit controls require `customers:edit`.

### Charge-offs and routing
- New `lib/charge-offs.ts`, `app/api/charge-offs/route.ts`, `app/api/charge-offs/[id]/route.ts`.
- Statuses: `recorded`, `repossession_review_required`, `repossession_approved`, `repossession_referral_submitted`, `vehicle_recovered`, `title_processing_completed`.
- Creation validates that the vehicle belongs to the customer, the deal matches the customer/vehicle, and the dealership is in the actor's scope. It never changes vehicle ownership, status, location or title status.
- Optional review request creates one existing `title_exceptions` task (`repossession_review`) assigned to an active employee with `titles:edit`, falling back to the vehicle's assigned employee / eligible employee list.
- Actions: assign/reassign task, request review, administrator approval, submit referral, record recovery, complete title processing, add task note. Server-side permission and status-order checks prevent skipping steps.
- `lib/repossessions.ts` is now the shared recovery helper used by both the existing vehicle repossession endpoint and charge-off recovery.
- New notification templates/helpers in `lib/email-templates.ts` and `lib/email-notifications.ts`: `expense_review_required`, `repossession_review_required`, `repossession_approval_required`, `charge_off_status_updated`. Review notifications are targeted and deduplicated; `createTitleException` now accepts `{ notify?: boolean }` so charge-off routing avoids duplicate task emails.

### Documents
- `lib/document-paths.ts`: added `charge_off` attachment entity type.
- `lib/attachments.ts`: allowed `charge_off_document`; added charge-off/expense associations to vehicle library and customer document queries; added charge-off parent location/entity resolution; attachment uploads now populate `vehicle_id` (including expenses and charge-offs) and `dealership_location_id` from the parent record.
- Supporting charge-off documents use existing `AttachmentManager`; documents appear on the customer Documents tab, vehicle Document Library and account charge-off card.

### Permissions
- Server-side checks added in charge-off library/routes, receipt scan route and attachment route behavior unchanged for existing types.
- Migration `073` grants the existing `titles:approve` permission to the `admin` system role so Dealership Administrators can approve repossessions. Master Administrator retains wildcard access. Other roles unchanged.

### Database changes (additive only)
`db/migrations/073_operational_workflow_integration.sql`:
- `public.expenses.deal_id uuid REFERENCES deals(id)` + partial index (the current table was missing it).
- `public.expenses.title_transaction_id uuid REFERENCES title_transactions(id)` + partial index.
- Extends `attachments_entity_type_check` with `charge_off`.
- Creates `charge_off_number_seq` and `charge_offs` table (references existing customer, vehicle, deal, location, title exception, title transaction, users; status check constraint; indexes; `updated_at` trigger).
- Inserts `titles:approve` for system role `admin` if missing.
- No existing table or column is dropped, renamed, or backfilled; no existing records are modified.

---

## 7. Permission and notification behavior

| Action | Required permission | Enforced server-side |
|---|---|---|
| Scan receipt | `expenses:create` (implicit self-expense permission for signed-in employees) | Yes |
| Create/update expense + associations | Existing `expenses:create` / supervisor edit rules | Yes |
| View customer account / charge-off | `customers:view` (or `titles:view` for charge-off detail/task context) and dealership scope | Yes |
| Record charge-off | `customers:edit` + assigned dealership scope | Yes |
| Assign / request review / add task note / referral / recovery / complete title work | `customers:edit` or `titles:edit` per action + record scope | Yes |
| Approve repossession | `titles:approve` (admin via migration grant; master wildcard; title processor and office denied) | Yes |
| View restricted financial amounts | `expenses:view`; otherwise amount fields are hidden/restricted | Yes |
| Upload/view charge-off or receipt documents | `documents:create` / `documents:view` (receipts may use `expenses:view` path), parent location access | Yes |
| View employee pay data | No new access added; existing compensation/pay permissions unchanged | Yes |

Notifications:
- Expense submitted by a non-supervisory employee → administrator review notification (`expense_review_required`) with a direct link to the expense.
- Charge-off review requested → assigned title processor gets `repossession_review_required`; eligible dealership administrators get `repossession_approval_required`; both include a direct link to `.../customers/{id}?tab=account#charge-off-{id}`.
- Approval, referral, recovery and completion → `charge_off_status_updated` to creator, assignee and approver where applicable.
- Duplicate review notifications are suppressed by idempotency keys and by skipping the generic title-exception email when the charge-off sends its targeted notifications.
- Task reassignment updates the existing title exception and notifies the new assignee.

---

## 8. End-to-end QA results

Command: `node scripts/qa-operational-workflow.mjs --keep` against isolated `vip_qa` local database and built QA server. All fixtures synthetic.

**Result: 84 / 84 passed, 0 failed.**

Coverage:
- Receipt scan authentication, permission, PDF extraction (vendor/date/amount/category), no auto-saved expense, HEIC rejection, review-before-save flow, expense creation with dealership/vehicle/customer/deal/title transaction associations, receipt attached to existing expense with no duplicate expense, receipt download, vehicle document library access, vehicle expense display, expense page associations, supervisor update keeping links, expense list API, expense review notification.
- Customer account lookup by office employee, account data visibility, title processor read-only account view, location scope denial for another dealership, unauthorized charge-off list denial.
- Charge-off validation (auth, wrong vehicle, missing details, dealership scope), correct references (customer, vehicle, deal, location, account), no automatic ownership/title/location/status change, review task in `title_exceptions` linked to vehicle/customer, correct assignee, targeted notifications with direct links and no duplicates, task visible in vehicle title operations API.
- Supporting charge-off document upload through shared attachments, location/vehicle inheritance, visibility on customer Documents and vehicle Document Library, authorized download, unauthorized download denial.
- Title processor task note and event history; office and title processor approval denial; no pre-approval recovery; administrator approval; South employee denial; referral; no pre-recovery completion; recovery with title work creates one linked `repossession_title_processing` transaction; vehicle ownership preserved; task remains open until completion; completion resolves task; customer activity, audit log and title exception event histories; status notifications; financial-only charge-off cannot jump to recovery; later review request works; repeated review request rejected; existing vehicle repossession endpoint still works through shared helper; existing dashboard, expenses page and customer list regressions; responsive mobile layout classes.

Bugs found by QA and fixed before final pass:
1. `public.expenses.deal_id` was missing because migration 009 only applied to the legacy table; added to migration 073 and linked queries.
2. Receipt scan suggested invalid category `general_dealership`; corrected to valid `supplies`/`other`.
3. Attachment upload did not populate dealership location or expense vehicle; now resolves from parent record.
4. Charge-off recovery title work failed without a BMV location; recovery form now requires/selects an active BMV location when title work is requested, preserving the existing BMV rule.
5. QA test expectations adjusted for existing business rules found during testing (employee submitted expenses are not editable by the owner; implicit self-expense scan is allowed for all employees).

### Screenshots (real QA browser, 1440px desktop and 390px mobile unless noted)

- [Customer Account — completed charge-off workflow (desktop)](artifacts/operational-workflow-qa/screenshots/01-customer-account-workflow-desktop.png)
- [Customer Account — mobile layout](artifacts/operational-workflow-qa/screenshots/02-customer-account-workflow-mobile.png)
- [Expense — receipt attached and linked dealership/vehicle/customer/deal/title transaction (desktop)](artifacts/operational-workflow-qa/screenshots/03-expense-receipt-associations-desktop.png)
- [Vehicle Document Library — receipt and charge-off notice accessible from vehicle (desktop)](artifacts/operational-workflow-qa/screenshots/04-vehicle-documents-desktop.png)
- [Submit Expense form — association fields and receipt picker before scan (desktop)](artifacts/operational-workflow-qa/screenshots/05-receipt-scan-expense-form-desktop.png)

![Customer account — completed charge-off workflow](artifacts/operational-workflow-qa/screenshots/01-customer-account-workflow-desktop.png)

![Expense with attached receipt and associations](artifacts/operational-workflow-qa/screenshots/03-expense-receipt-associations-desktop.png)

![Vehicle document library with receipt and charge-off document](artifacts/operational-workflow-qa/screenshots/04-vehicle-documents-desktop.png)

Screenshots were inspected for layout/content. The customer account page was checked at both desktop and mobile widths. The receipt scan result review card and title-processor UI were verified through automated API/HTML assertions, but no browser screenshot of the processor session was captured because the isolated preview session was reset during capture.

---

## 9. Remaining issues / notes

1. **Production migration not applied.** Migration `073` is tested only on isolated `vip_qa`. Before production use, it must be reviewed and applied through the normal deployment migration step; this task intentionally did not apply, deploy, commit or push.
2. **BMV location requirement.** Recording recovery with repossession title work uses the existing title transaction rule that requires an active BMV location. If a dealership has no active BMV location, the recovery form shows a clear message; an administrator must configure one in existing BMV locations.
3. **Routing configuration.** Routing uses existing assignment rules: explicit assignee selection, the vehicle/title record's assigned employee, then eligible active employees with `titles:edit`. Administrators can reassign a task from the customer account, but there is no new routing-rules settings screen. A dedicated routing preference page was not added to avoid creating a separate configuration module.
4. **No standalone charge-offs module.** Charge-offs live inside the existing customer/account workflow as requested. The review task also appears in the existing vehicle title operations environment; there is no separate charge-offs list page.
5. **Receipt image OCR.** PDF selectable-text extraction and HEIC rejection were QA-tested. The OCR image path is implemented but was not exercised with a real camera photograph in this QA pass; office staff should confirm extracted values on the review card before saving.
6. **Existing business rules preserved.** Employees cannot edit their own expense after submission (existing rule); supervisors can edit. Financial charge-offs never authorize repossession, and recovery remains blocked until administrator approval.
7. **Uncommitted work.** All changes for this task remain uncommitted in the workspace; nothing was pushed to `main` or deployed.
