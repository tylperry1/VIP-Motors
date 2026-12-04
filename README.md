# VIP Motors Title Tracker

Private internal application for tracking vehicle title records, total-loss claims and securely managing associated documents.

- **Framework:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS
- **Database:** PostgreSQL (Neon, provisioned through the Vercel Marketplace)
- **Documents:** Vercel Blob **private** storage, streamed only through authenticated server routes
- **Auth:** email + password with bcrypt hashing and signed, HTTP-only session cookies
- **VIN decoding:** NHTSA vPIC API, called server-side only (free, no API key)
- **Hosting:** Vercel, deployed from `main`
- **Installable:** PWA manifest + service worker, installable from any modern browser

## Screens

1. **Sign in** (`/login`) with password reset support.
2. **Dashboard** (`/dashboard`) — active title counts, work needing attention, recent expenses and outstanding reimbursements.
3. **Customers** (`/customers`, `/customers/new`, `/customers/:id`, `/customers/:id/edit`) — the central customer record, with unique `CUS-######` IDs, duplicate warnings, contact details, notes and nine profile tabs: Overview, Vehicles, Deals, Titles, Total Loss, Documents, Expenses, Notes & Communication and Activity History.
4. **Vehicles / Title Tracker** (`/vehicles`, `/vehicles?view=title`) — one searchable table with every title field, sorting, status/location/state/BMV/purchase-date filters and Excel export. The Title Tracker view limits the same table to open title work so it is a filter, not a duplicate page.
5. **Title Work** — Title Tracker, Titles Out and Total Loss Tracker are three views over the same title records; there are no separate queue pages.
6. **New / edit title** (`/vehicles/new`, `/vehicles/:id/edit`) — searchable customer selection (or create a customer without leaving the form), deal, vehicle, BMV state, payment and deadline fields, with a manager-approved duplicate VIN override.
7. **Title record** (`/vehicles/:id`) — customer, vehicle, deal, related deal/total-loss records, deadlines, notes, status history, documents and the Titles Out submission.
8. **Titles Out** (`/titles-out`) — every submission with BMV date, receipt date, tracking, check and status.
9. **Documents & Receipts** (`/documents`) — the central library for every file, showing category, upload date, uploader and all linked records.
10. **Expenses & Reimbursements** (`/expenses`, `/expenses/new`, `/expenses/:id`) — title and general dealership expenses with optional customer, deal, total-loss, VIN, receipt and reimbursement links and Excel export. General expenses do not need a customer. The expense form can create a new vehicle inline without leaving the page or losing entered expense data; the dealership-location selector is searchable.
11. **Total Loss Tracker** (`/total-loss`, `/total-loss/new`, `/total-loss/:id`) — insurance claims, settlement and lienholder payoff tracking, customer follow-ups, total-loss paperwork and title handoff.
12. **Reports & Exports** (`/reports`) — title and expense Excel exports.
13. **BMV Forms** (`/resources`) and **BMV Locations** (`/bmv-locations`) — the dealership resource library and a location overview with vehicle/open-title counts.
14. **Settings** (`/settings`) — account, dealer-tool and role-gated administrative links; **System Health** (`/system-health`, Master Admin) — database, storage, migration and relationship checks.
15. **Excel Import** (`/import`, managers and administrators) — workbook upload, import history, per-sheet results, skipped/review rows and preserved reference sheets.
16. **Users** (`/users`, administrators only) — account creation and password reset links.
17. **First-run setup** (`/setup`) — creates the initial administrator; only available while no users exist, and only for the address in `INITIAL_ADMIN_EMAIL`.

## Title statuses

`Ready To Process` (yellow) · `Waiting on BMV`, `Title Out` (blue) · `Waiting on Documents` (yellow) · `Issue`, `NOT COMPLETED` (red) · `Completed` (green).

The earlier statuses (`Awaiting Title`, `Title Received`, `Needs Processing`, `Submitted to BMV`, `Issue / Rejection`, `Title Issued`) remain selectable under **Legacy statuses** so historical records keep their value. Every status change writes a `status_history` row with the responsible user and timestamp.

## Total-loss statuses

`Newly Reported` · `Waiting on Insurance` · `Insurance Approved` · `Awaiting Settlement Check` · `Awaiting Lienholder Payoff` · `Awaiting Title` · `Title Received` · `Completed`.

Total-loss cases link to an existing title record, so the customer and vehicle are stored once on `vehicles`. If no title record exists, the tracker creates one using the supplied VIN and customer details; a duplicate VIN is linked instead of duplicated, and a second active total-loss case for the same vehicle is rejected. Settlement check, lienholder payoff, title receipt, transfer, BMV submission and title-requirement flags are tracked on the case. Any balance shown is a reference only and is never treated as payable to the customer until all balances and requirements are confirmed.

## Data model

| Table | Purpose |
| --- | --- |
| `users` | id, name, email (unique, case-insensitive), password_hash, role (`admin`/`user`), is_active |
| `customers` | unique `CUS-######` number, name, phone, email, address, city/state/ZIP, notes, review flag and timestamps |
| `record_notes` | one notes table for every record (vehicle, deal, total-loss case, expense, customer): note type (note, phone, email, text, meeting, other), subject, body, contact date, author |
| `customer_vehicles` | ownership history: customer, vehicle, relationship (current/previous/co-owner), current flag and dates |
| `deals` | deal number, customer, vehicle, dealership location, purchase/sale dates and review flag |
| `deal_vehicles` | join table for the vehicles on a deal |
| `vehicles` | full title record; VIN unique (case-insensitive), optional `customer_id`/`deal_id`, indexes for status, state, date added and trigram search |
| `documents` | metadata for each stored file: optional customer, vehicle, deal, expense, title-submission and total-loss links, original filename, storage path, category, MIME type, size, uploader |
| `status_history` | previous/new status, changed_by, changed_at |
| `title_submissions` | Titles Out: one row per title record with BMV state/date, receipt date, party, tracking number, check, notes and status |
| `expenses` | expense date, description, category, amount, payment method, customer, VIN text, location, reimbursement status/date and source sheet |
| `expense_vehicles` | links an expense to one or more title records (VINs) |
| `total_loss_cases` | one case per linked vehicle: insurance/claim/adjuster, accident and total-loss dates, settlement/payoff amounts, payment flags, title/BMV handoff, status and notes |
| `total_loss_followups` | customer contact date, method, person, discussion, next follow-up date and outstanding requirements |
| `import_batches` | each uploaded workbook, its filename, uploader and import summary |
| `import_reference_rows` | Sheet24, zzzz, CVR and skipped/review rows preserved verbatim for later review |
| `locations` | dealership locations: location_name (unique, case-insensitive), active |
| `password_reset_tokens` | single-use, SHA-256 hashed tokens with expiry |
| `schema_migrations` | applied migration names |

Every vehicle belongs to a dealership location (`location_id`) and carries a `sale_status` of `in_inventory` or `sold`, independent of its title status. A new sold title requires a customer name, phone, deal number, BMV state and purchase date. When an older sold record is edited, the deal number, BMV state, purchase date and phone may stay blank; the customer name is still required.

Three locations are seeded by migration 002 (`VIP Motors IN`, `VIP Motors OH`, `VIP Motors Cincy`); administrators can rename them on the Users screen. The unique index on `lower(location_name)` makes reseeding idempotent.

Foreign keys cascade from `vehicles` to `documents`, `status_history`, `title_submissions` and `total_loss_cases`; from `expenses` to its documents and VIN links; from `total_loss_cases` to its follow-ups and documents. Deleting a vehicle or expense removes its stored blobs first, then the database rows.

Documents use a central library but may link to any combination of customer, vehicle, deal, title submission, expense and total-loss case, so the same file appears on every linked record without being duplicated. A document can also be customer-only, deal-only or a general dealership file. Total-loss documents use the case-scoped `vip-motors/total-loss/<caseId>/` private storage prefix and include insurance paperwork, settlement letters, valuation reports, payoff statements, insurance payment records, title documents, BMV receipts and customer correspondence. Document uploads accept PDF, JPG, PNG, HEIC, XLSX, XLS and CSV up to 25 MB.

Title records also carry the workbook fields `deal_number`, `bmv_state`, `paid_via`, `contact_date` and `complete_by`. Imported rows keep `source_sheet`, `source_row`, `import_batch_id`, `needs_review` and `review_note`.

## Customers, deals and relationship migration

Migration 009 adds customer, deal, ownership-history and document/expense relationship tables without deleting or rewriting existing records:

- Customers are backfilled by email first, then phone, then normalized name + state. Name-only matches are flagged `needs_review`; same-name records are never merged automatically. Different names that share an email or phone are merged under one customer and flagged for identity review.
- Deals are backfilled from `deal_number + location + customer`; existing duplicate VINs and deal numbers are preserved and flagged.
- `vehicles.customer_id`/`deal_id`, `total_loss_cases.deal_id` and `expenses.customer_id`/`deal_id`/`total_loss_case_id` are additive nullable links. Existing vehicle, title, total-loss, expense and document rows stay intact.
- Existing documents inherit customer/deal links from their vehicle, expense, title submission or total-loss case.
- New vehicle and total-loss records automatically find or create the matching customer and sync the deal record. New expenses can link to a customer, deal, total-loss case and one or more vehicles; all links remain optional.
- Migration 015 merges `customer_notes` into `record_notes` (adding note type, subject and contact date) and drops the single `notes` column on vehicles and expenses, so notes live in one place. Migration 010 flags sold vehicles with no customer and deal numbers without a deal record. Migration 011 clears expense customer/deal links that came from vehicles pointing at more than one customer or deal, flags expenses whose linked vehicles have incomplete customer/deal links, and leaves those expenses for review. Flags are review notes only; no record is merged or deleted.
- The global header search finds customers by name/phone/email, vehicles by VIN/vehicle/customer/deal, deals by number/VIN/customer and total-loss cases by claim/insurer/customer/VIN.

## Environment variables

See `.env.example`. Values are provisioned automatically for the Vercel project:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled Neon PostgreSQL connection string (runtime) |
| `DATABASE_URL_UNPOOLED` | Direct connection string used by migrations |
| `AUTH_SECRET` | 32+ byte secret signing session cookies and reset tokens |
| `BLOB_READ_WRITE_TOKEN` | Token for the private document store |
| `INITIAL_ADMIN_EMAIL` | The only email address permitted to create the first administrator |

`AUTH_SECRET` must be at least 32 characters. Generate one with `openssl rand -hex 32`.

## Local development

```bash
npm install
cp .env.example .env.local     # fill in DATABASE_URL, AUTH_SECRET, BLOB_READ_WRITE_TOKEN
npm run db:migrate
npm run dev
```

Without a Blob token the rest of the app works, but document upload/download is unavailable. Use the deployed environment for document testing.

## Migrations

SQL lives in `db/migrations` and runs in filename order inside a transaction, recorded in `schema_migrations`.

```bash
npm run db:migrate            # local or against DATABASE_URL
```

The `vercel-build` script runs `db:migrate` before `next build`, so every deployment applies pending migrations once. Migrations are additive and idempotent; they never drop or overwrite records.

## VIN decoder

When a complete 17-character VIN is entered, the form calls `POST /api/vin/decode`. That route requires a session, asks NHTSA (`vpic.nhtsa.dot.gov`) for the model year, make and model, and caches the answer per server instance. The client debounces typing and never requests the same VIN twice.

Decoded values only fill fields that are empty or still hold the previous decoded value, so manual corrections are never overwritten. If NHTSA is unavailable or does not recognise the VIN, the form shows a notice and every field stays editable.

## Installable app (PWA)

`/manifest.webmanifest` declares the app name, short name, icons, standalone display, black theme (`#0a0a0a`) and the `/` start URL. `public/sw.js` caches only the offline fallback, the manifest and the app icons; navigations fall back to `/offline.html` when the network is unavailable. API responses, authenticated pages, session cookies and title documents are never cached.

Users install it from the browser: Android/Windows/macOS use the browser install prompt (the **Install app** item in the account menu), and iPhone/iPad use Share → Add to Home Screen. The installed app opens to `/`, which redirects to the sign-in screen or the vehicle database.

## Resource Center

The Resource Center holds the dealership's own BMV forms, out-of-state paperwork and CVR procedures. The source archive is `BMV Forms.zip` in this repository; `scripts/import-resources.mjs` reads it at build time, uploads every file to the private Blob store and records its metadata. The zip is never modified or deleted, and the import is idempotent, keyed on the archive path.

Twenty-two files are imported across five sections (Indiana BMV, Ohio BMV, Kentucky Title Forms, CVR Procedures, and a review section for the one form whose state is unverified). Alternate versions — the two TC 96-182 files and the two convenience-fee disclosures — are stored separately rather than collapsed. Each resource records its original filename, fillable status (detected from the PDF's AcroForm), review status, provenance note and last-reviewed date.

Files are streamed through an authenticated route; the private store has no public URL. Administrators can add, edit, replace (which creates a `resource_versions` row), archive and delete resources from `/resources/manage`.

## Title processing checklists

Six templates live under `/checklists`: Indiana Title Submission and CVR PSB Submission are built from the BMV Ready Document Order, the Indiana PSB presentation and the CVR UPS instructions, with each item citing the slide or document it came from. Out-of-state, repossession, Kentucky and Ohio are editable working templates marked **Needs Review** because the archive supplies forms but no written procedure for them. Completion state, per-item notes and template notes are shared across staff and stored in Postgres.

## Workbook import and export

Managers and administrators import `VIP MOTORS TITLE .xlsx` from **Excel Import**. The upload is parsed in memory; the original workbook is never modified or saved to the repository.

| Sheet | Destination |
| --- | --- |
| `VIP IN`, `VIP OH`, `VIP Cincy` | Title records at the matching dealership location |
| `Titles Out` | `title_submissions`, linked to the title record by VIN |
| `Wholesale`, `MISC.`, `Charge Offs`, `Charge Off - Repos`, `Missing` | Title records flagged for review (source sheet preserved) |
| `REIMBURSTMENTS 2026` | Expenses with VIN links and reimbursement status |
| `CVR`, `Sheet24`, `zzzz` | Preserved verbatim in `import_reference_rows` |

Header rows are detected per sheet, blank rows are ignored, and cached formula results are read instead of formula text. A VIN already on file, an already-imported expense, or a repeated VIN in Titles Out is skipped and reported. Rows without a VIN, year/make/model or a usable amount are reported as invalid and preserved as reference rows rather than imported. Each import records counts for imported, skipped, duplicates, missing VINs, invalid records and records needing review.

The Title Tracker and Expenses screens export the current filtered list to `.xlsx`; exports are generated server-side and never include documents.

## Registration history

Each vehicle has a Registration History tab backed by a provider registry. Adapters for the Indiana dealer service, Ohio BMV, Kentucky Transportation Cabinet, an NMVTIS provider and a licensed commercial history provider each read their endpoint and credentials from environment variables; until the dealership supplies access, a lookup reports that provider as not configured and writes one `registration_lookups` audit row per attempt. Manual records can be added, edited and deleted, and are always labelled unverified. Retrieved history is deduplicated, never overwritten, and disagreements between sources are flagged. No registration data is fabricated, and neither title history nor a provider's silence is presented as registration history.

Provider environment variables: `IN_BMV_API_URL`, `IN_BMV_DEALER_ID`, `IN_BMV_API_KEY`, `OH_BMV_API_URL`, `OH_BMV_API_KEY`, `KY_TC_API_URL`, `KY_TC_API_KEY`, `NMVTIS_API_URL`, `NMVTIS_API_KEY`, `NMVTIS_PROVIDER_NAME`, `VEHICLE_HISTORY_API_URL`, `VEHICLE_HISTORY_API_KEY`, `VEHICLE_HISTORY_PROVIDER_NAME`. Set them in Vercel project settings; they are never exposed to the browser.

## Roles and the Master Admin dashboard

There are four roles: Master Admin, Administrator, Dealership Manager and Staff. Only a Master Admin can change security policy, view the audit trail or reset another user's two-factor enrolment. Existing administrators were promoted to Master Admin by migration 005.

`/admin` is the operational dashboard: a **Refresh Platform** menu (dashboard data, application cache, connected services, system status, or a confirmed full refresh), live health probes for the database, document storage, NHTSA, the registration providers, cache generation and background jobs, plus KPI tiles and refresh history. A full refresh revalidates pages, bumps the cache generation, re-probes every service and records the run — it never touches customer, vehicle, user, resource or audit rows. Concurrent refreshes are refused through a Postgres advisory lock, and background jobs are reported as not configured because this deployment has no queue.

## Two-factor authentication

`/account/security` lets any user enrol a TOTP authenticator (Google/Microsoft/Authy-compatible) using a server-rendered QR code or a manual setup key, and issues ten single-use recovery codes. `lib/two-factor.ts` implements RFC 6238 with a 30-second step and one step of drift, stores secrets AES-256-GCM encrypted under an HKDF key derived from `AUTH_SECRET`, and refuses a TOTP step that has already been used so codes cannot be replayed. Recovery codes are stored as keyed hashes and marked used on first success.

Sign-in becomes two-step: a correct password returns a single-use, ten-minute challenge instead of a session, and the second factor (code or recovery code) completes it. Challenges are marked used on success, and eight failed second-factor attempts in fifteen minutes lock the account for fifteen minutes.

`/admin/security` holds the policy: platform-wide enforcement, per-role requirements, and a grace period (default 14 days) before enrolment is required. While an account owes enrolment, a middleware flag redirects application pages to Account Security. A role that is required to use 2FA cannot disable its own factor, and `require_master_admin` cannot be switched off until the acting Master Admin has enrolled.

## Audit trail

`audit_log` records sign-ins, failed sign-ins, recovery-code use, enrolment changes, policy changes, administrative resets, user creation and every platform refresh. The table is append-only at the database level: a trigger rejects direct updates and deletes, while still allowing foreign keys to null out a deleted user's references.

## Security model

- Passwords hashed with bcrypt (cost 12); minimum 10 characters with a letter and a number.
- Sessions are HS256 JWTs in `HttpOnly`, `SameSite=Lax`, `Secure` (production) cookies; the user is re-read from the database on every request so role and active-state changes apply immediately.
- Every page under `/vehicles` and `/users` requires a session; every API route re-checks authentication, and administrator routes check the role server-side.
- Login and setup attempts are rate-limited in memory per IP/email. Setup additionally refuses every address except `INITIAL_ADMIN_EMAIL` and fails closed when that variable is unset, so a public deployment URL cannot be claimed by an unknown visitor.
- All SQL uses parameterised queries.
- Documents are stored in a **private** Blob store. The browser never receives a storage URL: uploads use short-lived client tokens scoped to one record folder (customer, vehicle, deal, expense, title submission or total-loss case), and previews/downloads stream through `/api/documents/:id/file` after an authorization check.
- File type and size are re-validated server-side against the stored blob (PDF, JPG, PNG, HEIC, XLSX, XLS, CSV; 25 MB max).
- Security headers (CSP, HSTS, `X-Frame-Options: SAMEORIGIN`, `nosniff`, referrer and permissions policies) are set in `next.config.ts`. Same-origin framing is allowed so the app can show its own PDF previews; external framing remains blocked by `frame-ancestors 'self'`.
- No secrets are committed; `.env*` files are git-ignored.

## Testing

`scripts/e2e-local.mjs` exercises the real HTTP surface against a running server: first-run setup, login/logout, invalid credentials, vehicle create/edit/search/filter/pagination/delete, VIN rules, status history, user creation, password resets, role restrictions and document authorization. Total-loss cases share those vehicle and document routes, and have their own create/link, status, follow-up and filter routes under `/api/total-loss`.

The customer/deal relationship surface was also smoke-tested directly against a local PostgreSQL database: customer create/edit, duplicate detection, notes, customer-linked vehicle creation, automatic deal creation, total-loss linking, expense linking and global search by deal/claim. Document upload requires `BLOB_READ_WRITE_TOKEN`; without it the library and existing attachments render, but live upload cannot be exercised locally.

The primary-deal cleanup has a repeatable integration test. It runs the real `syncDealForVehicle` inside a transaction, checks changing and clearing a vehicle's deal number, preserves an unrelated `deal_vehicles` membership, and rolls all test rows back. It refuses to run against a non-local database.

```bash
DATABASE_URL="postgres://postgres@127.0.0.1:55432/vipmotors" npm run test:deal-cleanup
```

Deal creation and editing have a repeatable integration test. It creates and edits a deal's number, location, dates and vehicles, saves the vehicle again to confirm the edited deal location is kept instead of split into another deal, rejects a duplicate deal number, and deletes a customer to confirm linked vehicle and expense name/phone/email copies are cleared and the customer is not recreated on the next vehicle save. It runs inside a transaction, rolls back every test row and refuses a non-local database.

```bash
DATABASE_URL="postgres://postgres@127.0.0.1:55432/vipmotors" npm run test:deal-admin
```

Repossession, resale and record notes have a repeatable integration test. It sells a vehicle to a first customer, repossesses it, resells it to a second customer with `recordVehicleSale`, and checks both owners stay on the record with the first owner's end date unchanged. It also adds, lists and deletes vehicle, deal and customer notes (checking a customer note keeps its type, subject and contact date), confirms deleting one note leaves the others, refuses a note on a missing record, and enters the first owner's old deal after the resale to confirm the buyer is not demoted. It runs inside a transaction, rolls back every test row and refuses a non-local database.

```bash
DATABASE_URL="postgres://postgres@127.0.0.1:55432/vipmotors" npm run test:repossession-resale
```

The document and resource file routes have a focused header regression test. It checks that PDF previews omit the route-level CSP `sandbox`, non-PDF inline files keep the restrictive CSP, downloads stay attachments, and the global security headers allow same-origin previews while keeping `frame-ancestors 'self'` and `object-src 'none'`. It needs no database or Blob token.

```bash
npm run test:file-headers
```

`npm run dev` starts the app; `node scripts/e2e-local.mjs` exercises the HTTP surface against a running server.

## Backup and recovery

**Database (Neon).** Neon keeps continuous WAL history and supports point-in-time restore from the Neon console (Storage → the `vip-motors-db` project → Restore). For an independent copy:

```bash
pg_dump "$DATABASE_URL_UNPOOLED" --format=custom --no-owner --file=vip-motors-$(date +%F).dump
# restore into an empty database
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL_UNPOOLED" vip-motors-YYYY-MM-DD.dump
```

Take a dump before any structural change and keep at least 30 daily copies off-Vercel.

**Documents (Vercel Blob).** The store is private; list and copy objects with the Vercel CLI (`vercel blob list`) or by streaming each `/api/documents/:id/file?download=1` through an authenticated script. Because `documents.storage_path` holds the authoritative list of paths, a database dump plus the blob objects fully reconstructs the application. Keep the blob backup in step with the database dump: restore the database first, then the objects.

**Recovery order:** restore PostgreSQL → restore blob objects → verify a document preview/download for a sample vehicle.

## Operations

- First deployment: set `INITIAL_ADMIN_EMAIL` to the owner's address, open the production URL (it redirects to `/setup`), and create the administrator with that exact email.
- Administrators add staff from **Users** and issue 60-minute, single-use password reset links.
- Deploys happen automatically from `main`; preview deployments use the same Neon database and Blob store, so treat preview data as real data.
