# VIP Motors — QA, Functionality, Security & Documentation Audit

**Audit date:** 2026-12-17
**Application:** VIP Motors Title Tracker
**Audit branch:** `audit/release-readiness`
**Audited starting point:** branch `freebuff/669dab805a795b428fc803f4`, commit `d33dc60`
**Audit fixes:** `9f16d84` (security fixes + security QA), `9390383` (2FA coverage); documentation in the final branch commit
**Environment exercised:** production build (`next start`), local QA PostgreSQL database with all 33 migrations applied, local private file storage fallback. No production data or production deployment was touched.

## 1. Executive summary

The platform is broad and, for most dealership workflows, works end to end. Executed QA covered contacts/dealers, title transfers and deadlines, BMV document workflows and directories, location filtering, time clock with locations, earnings and payments, weekly summary snapshots, bulk archive/recovery, date logic, and security controls. **762 QA checks passed, 0 failed**, across 9 API/DB/page suites, plus 4 file-header checks, a passing TypeScript check, and a passing production build. A live NHTSA VIN decode request also succeeded.

Three confirmed security defects were fixed and retested:

1. **CRITICAL (`AUD-001`)**: an Administrator could generate a password reset link for a Master Admin (account takeover path). Reset-link generation is now limited to roles the actor may manage, and the UI hides unavailable actions.
2. **HIGH (`AUD-002`)**: password reset did not invalidate existing sessions. Sessions now carry a `session_version` claim that is checked on every request and incremented on reset.
3. **HIGH (`AUD-003`)**: logout only cleared the browser cookie, leaving a copied JWT valid until expiry. Logout now revokes all older session cookies.

Important open items remain: location filtering is not per-user authorization (`AUD-004`, needs an owner decision), user deactivation/reactivation/role-change/profile management is missing from the API/UI (`AUD-005`), and non-payment attachments can be downloaded or deleted by any authenticated user (`AUD-006`). Production Vercel Blob storage, browser/mobile visuals, Expenses create/edit UI, weekly Excel export, break tracking UI and backup/restore were not exercised in this pass.

## 2. Overall release-readiness assessment

# Verdict: CONDITIONAL GO

**Evidence supporting the verdict:**
- No known **CRITICAL** defect remains after the verified fixes. The previously confirmed privilege escalation is closed and covered by regression tests.
- Core dealership workflows passed executed tests: transfer/deadline calculations and payments (80/80), earnings/payments (135/135), BMV workflows/documents (114/114), contacts/clock locations (50/50), location consistency (85/85), bulk archive/recovery/snapshot protection (114/114), date audit (20/20), security/RBAC/2FA/files (90/90).
- The build, typecheck and file-header checks pass.

**Why not GO:**
- **HIGH** open issues affect production confidentiality and account lifecycle: cross-location records are visible to every signed-in user because the location selector is only a view filter (`AUD-004`), and administrators cannot deactivate/reactivate users or change roles without direct database changes (`AUD-005`).
- **MEDIUM** open issues: attachment authorization is broader than needed (`AUD-006`) and login/reset/VIN rate limiting is per-instance in memory (`AUD-007`).
- Several deployment-critical areas are unverified in this environment: production Vercel Blob storage, production Neon migrations/backups, real browser/mobile layout review, full Expenses create/edit UI, weekly Excel export, and break tracking UI.

Production use should proceed only with the P0 decisions/implementations complete and a production-storage/browser verification pass. Development can continue from this branch using `PLATFORM.md` and `VIP_MOTORS_COMPLETION_ROADMAP.md`.

## 3. Audit scope

- **Repository/baseline:** complete route/page/lib/migration map; 33 migrations `001`–`033`; existing docs (`PLATFORM.md`, `README.md`); `legacy` schema identified as unused by app code.
- **Functional areas:** authentication/user management, dashboard, vehicles & titles, customers/dealers/contacts, title transfers, BMV Document Center, time clock/timesheets, earnings/compensation, expenses, weekly summary, global location management, date/timestamp logic, general UI and bulk actions.
- **Security areas:** authentication/session security, authorization and access control, database/query handling, API validation/IDOR/mass assignment/rate limiting, file/document security, XSS/CSRF/SSRF/redirects/CORS/headers/secrets/logging/audit trail.
- **Testing performed:** all existing runnable `scripts/qa-*.mjs`, `scripts/test-file-headers.mjs`, typecheck, production build, a live VIN decode request, and the new `scripts/qa-security-audit.mjs`. No production data, real customer records, or external systems were attacked or modified; all QA fixtures were temporary and removed.

## 4. Architecture reviewed

- **Frontend:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS. Signed-in pages under `app/(app)/`; public auth pages under `app/login`, `app/setup`, `app/forgot-password`, `app/reset-password`. Shared `AppShell`, `GlobalLocationSelector`, pickers, forms, managers, badges.
- **Backend:** Next.js route handlers under `app/api/`, domain logic in `lib/` with `apiHandler()`/`ApiError` error envelopes.
- **Database:** PostgreSQL via `pg`; 33 migrations; tables grouped into auth/security/audit, contacts/customers/dealers/deals, vehicles/titles/deadlines, transfers, BMV, locations, time clock, earnings/payments, expenses, weekly reports/snapshots, attachments.
- **Authentication:** bcrypt password hashes (cost 12), `jose` HS256 JWT cookie (`vip_session`, 8h, HttpOnly/Secure/SameSite=Lax), server-side session version check, TOTP 2FA with encrypted secrets and recovery codes, DB-backed MFA lockout and attempt log, Master Admin security console.
- **File storage:** private Vercel Blob in production through server routes; `LOCAL_FILE_STORAGE_DIR` fallback for local/QA; `attachments` metadata table; shared response header helper `lib/file-response.ts`; upload validation in `lib/attachments.ts`/`lib/bmv-upload.ts`.
- **Integrations:** NHTSA vPIC VIN decoder (no key, outbound HTTPS, server cache); PostgreSQL/Neon; Vercel deployment with `vercel-build` migrations; `exceljs` and in-app PDF generation.
- **Existing documentation:** `PLATFORM.md` was outdated (missing contacts, earnings, BMV, deadlines, locations, bulk actions, weekly reports and session version). It has been updated as the canonical source of truth. `README.md` remains user-facing feature notes.

## 5. Functional audit results by module

### A. Authentication and User Management
- **Verified working:** login/logout, password reset link creation and single-use reset, session persistence/expiry, cookie flags, tampered/expired/legacy/stale-version token rejection, session revocation on password reset/logout/admin 2FA reset, inactive-user sign-in and existing-session rejection, full TOTP enrolment → code login → recovery-code login → replay rejection, generic login error, SQL-injection-style login rejection, server-side role checks, user creation and password reset link restrictions. Evidence: `qa-security-audit.mjs` 90/90.
- **Partial / not implemented:** no API/UI for deactivation/reactivation, role change, editing name/email, or self-service profile editing (`AUD-005`). Account settings page is read-only for profile fields. `users.is_active` works at auth layer but only database access can change it today.
- **Master Admin:** security overview/audit/settings/2FA reset routes reject staff/manager; user creation blocked for admin targeting admins/Master Admins; reset-link escalation fixed and tested.

### B. Dashboard
- **Verified working:** dashboard renders with All Locations and dealership filters; totals match database for IN, OH and Unassigned; selector lists active dealerships, All Locations and Unassigned, excludes BMV/customer/dealer aliases; deadline summary cards/priority board render; completed BMV workflow activity shown on dashboard. Evidence: `qa-location-filter` 85/85, `qa-title-deadlines` 80/80, `qa-bmv-documents` 114/114.
- **Not fully verified:** visual layout, loading/error state UX in a real browser.

### C. Vehicles & Titles
- **Verified working:** vehicle records and title records appear/filter correctly by global and page locations; physical vehicle location and physical title location are separate from dealership location; legacy location query uses dealership location only; vehicle detail respects scope; title activity and transaction tests pass; title records/titles linked to vehicles; bulk archive/restore/purge handled with linked records; VIN decoder valid request returned 200 (decoded 2003 Honda Accord) and malformed VIN rejected 400. Evidence: `qa-location-filter`, `qa-title-deadlines`, `qa-bulk-actions`, `qa-date-audit`, security QA VIN check.
- **Implemented but not fully verified:** full Add/Edit Vehicle UI flow, VIN duplicate confirmation dialog, individual archive/recovery UI and vehicle create/edit form validation were not browser-executed this pass; code inspection confirmed unique VIN handling and VIN normalization.

### D. Customers and Dealers
- **Verified working:** customer creation, dealer creation, linked shared contacts with customer/dealer roles, promoting an existing customer contact to dealer (one contact with both roles, original customer preserved), duplicate search by name/phone/email, duplicate customer creation blocked with matches, use-existing-contact path, existing dealer gaining customer role, central Contacts search/profile, dealer selection linked to title handoffs, customer selection linked to transfers, non-admin merge rejected, admin merge preserving vehicles/transfers/notes/audit history, merged duplicate hidden from active search. Evidence: `qa-contacts-timeclock` 50/50.
- **Not fully verified:** historical relationship editing/end-dating UI beyond covered scenarios; dealer/customer profile visual review.

### E. Customer Title Transfers
- **Verified working:** create transfer, automatic requested date, automatic submitted/completed dates, backward status transition clears current milestones while preserving history, completion date correction requires reason and records original/new/actor/time/reason; BMV office required for transfer/BMV types and saved with snapshot; state temporary-tag rule calculations for IN/OH/KY including permits; verified expiration override; preferred/latest-safe target and conflict handling; priority colors (on-track/due-soon/urgent/overdue/waiting/completed); payment updates including partial/paid and history; staff override forbidden, manager/admin override requires explanation and records history; BMV receipt/office fields; dashboard deadline counts; location snapshots. Evidence: `qa-title-deadlines` 80/80, `qa-date-audit` 20/20, `qa-bmv-location-directory` 74/74, `qa-location-filter` 85/85.
- **Not fully verified:** every possible UI modal interaction for transfer editing.

### F. BMV Document Center
- **Verified working:** states list; admin-only template create/duplicate/deactivate; template requires at least one requirement; workflow starts with snapshot; existing workflows keep original snapshot after template edits/reorder; required-document gating for ready/submitted/completed; multiple files per requirement; replace keeps soft-deleted history; remove/re-upload; Not Applicable requires explanation and counts/reopens; HEIC allowed, unsupported type rejected; uploader names; submission/completion tracking; notes validation; library forms create/update/replace/archive with file version history, filters by state/document/workflow/search, archived hidden by default; BMV office directory create/search/filter/permissions and snapshots on title records/transfers; mobile HTML checks. Evidence: `qa-bmv-documents` 114/114 and `qa-bmv-location-directory` 74/74.
- **Policy note:** `qa-bmv-documents` uses the staff account to create, replace, edit and archive BMV library forms, so that is current tested behavior. Confirm whether library editing should remain staff-accessible.

### G. Time Clock and Timesheets
- **Verified working:** clock-in requires a dealership location; BMV/non-dealership entries rejected; location persisted with name snapshot; duplicate active shift blocked; clock-out preserves location and saves hours; separate shifts at different locations; manual entry requires location and notes; correction requires reason and records actor/time while keeping location; weekly location breakdown and hourly earnings by location; editing directory or employee default location does not rewrite history; dashboard/timesheet mobile clock widget present; open-shift archive allows next clock-in; bulk time-entry archive/restore/permanent delete and audit history. Evidence: `qa-contacts-timeclock` 50/50 and `qa-bulk-actions` 114/114.
- **Not fully verified:** break-tracking UI flow (fields exist in schema/API); real browser interaction.

### H. Earnings and Compensation
- **Verified working:** hourly and per-title compensation; effective-dated rate history; backdated rate inside submitted week flags report for review without silently changing the snapshot; historical week uses correct effective rate; completed-title qualification and corrections; partial payments and allocations/reconciliation; payment correction history/voids; unpaid balance; submitted-week snapshot preservation; audit protection. Evidence: `qa-earnings` 135/135.
- **Not fully verified:** visual layout; production payment data edge cases beyond QA scenarios.

### I. Expenses
- **Partially verified:** expense filtering by location/date/search, totals, historical location snapshots, bulk archive/restore/delete, report lock behavior, permissions and audit were verified through seeded records and bulk/location tests. The full expense creation/edit form and receipt attachment flow were not re-executed end to end in this audit; source code and attachment rules were inspected.
- **Implemented features (not fully verified):** categories, transaction dates, receipt uploads (PDF/JPG/PNG/HEIC), dealership location, reporting.

### J. Weekly Summary
- **Verified working:** Monday–Sunday weeks; live API/page filters; location status and hiding submit panel for filtered views; live vs stored snapshot behavior; filtered live PDF export returns 200; stored revisions; historical location snapshots; submitted snapshot immutability after rate changes/bulk actions; submit/correction reason; employee/location breakdown; review flags. Evidence: `qa-location-filter` 85/85, `qa-earnings` 135/135, `qa-bulk-actions` 114/114.
- **Not fully verified:** weekly Excel (`.xlsx`) export was not exercised; PDF export was.

### K. Global Location Management
- **Verified working:** All Locations/Unassigned/individual/multi-location filters; global selector API auth and validation; selector options exclude non-dealership entries; consistency across dashboard, vehicles, title records, transfers, customers, expenses, timesheets, weekly summary, detail pages, pickers and APIs; physical vehicle/title locations kept separate; historical records keep originating location; VIP Motors IN/OH/Cincy and non-dealership aliases exist in directory. Evidence: `qa-location-filter` 85/85 and `qa-contacts-timeclock` 50/50.
- **BLOCKED / NEEDS DECISION:** this is view filtering, not per-user authorization (`AUD-004`). Any signed-in user can switch to All Locations or another dealership.

### L. Platform-Wide Date and Timestamp Logic
- **Verified working:** automatic `created_at`/`updated_at`; `updated_at` triggers exist for updated tables; transfer requested/submitted/completed timestamps; no invented historical dates; backward status clears current milestones while preserving history; BMV workflow start/submission/completion/reopen timestamps; correction history; form inputs no longer ask for manual milestone dates; state temporary-tag date rules; timezone is `America/New_York` unless `NEXT_PUBLIC_BUSINESS_TIMEZONE` overrides it. Evidence: `qa-date-audit` 20/20 and `qa-title-deadlines` 80/80.

### M. General Platform Functionality
- **Verified working:** search and filtering (contacts, vehicles, customers, expenses, BMV library/locations, locations), multi-select bulk archive/restore/delete, recoverable archive, validation errors for tested APIs, empty-state/error HTTP behavior, mobile viewport/mobile controls in rendered HTML (`qa-bmv-documents` checks pages include responsive viewport/mobile-friendly controls; `qa-contacts-timeclock` checks mobile clock widgets).
- **Not fully verified:** real mobile/desktop visual responsiveness, every modal/dropdown/button/link, sorting/pagination, loading states across all screens, keyboard/accessibility, and full Create/Edit Expense UI. Treat these as **IMPLEMENTED BUT NOT FULLY VERIFIED**.

## 6. Security audit results

### Authentication and session security
- Password hashing uses bcrypt cost 12; password strength requires at least 10 characters with a letter and a number; no plaintext password storage found. Unknown and wrong credentials return the same generic 401 with a bcrypt placeholder comparison.
- Session cookie verified: `HttpOnly`, `SameSite=Lax`, `Secure` on the production server, `Max-Age=28800` (8 hours). JWT `HS256` uses `AUTH_SECRET`; tampered, expired, legacy (missing version), and stale-version tokens are rejected (tested).
- Password reset links: 32-byte random token, SHA-256 hash stored, 60-minute expiry, single use, inactive-user rejection; reset link escalation fixed (tested); reset now revokes sessions (tested); reset reuse rejected (tested). Reset link creation and completed reset are logged to `audit_log` (tested).
- Logout now revokes the signed cookie server-side via `session_version` (tested).
- 2FA: TOTP enrol/confirm, 10 recovery codes, single-use login challenge, TOTP code login, recovery-code login, wrong code, challenge replay and recovery-code replay tested; 8-failure/15-minute DB lockout code inspected.
- `/setup` gated by `INITIAL_ADMIN_EMAIL` and zero existing users (code inspected; not executed in this pass).
- No hardcoded API keys, dev bypasses, or debug endpoints were found in reviewed code; secrets are read from environment variables.

### Authorization and access control
- Verified server-side 403s for staff/manager on user creation, compensation rate read/write, payment history/corrections, other users' timesheets/earnings, time entries for others, deadline overrides, contact merges, bulk archive/delete/restore, dealership locations, tag rules, security overview/audit/2FA reset; admin cannot create admin/Master Admin or reset Master Admin links; staff/manager cannot access admin pages (redirects); six unauthenticated API checks returned 401.
- **Open:** location-filter is not an authorization boundary (`AUD-004`), and user lifecycle controls are missing (`AUD-005`).
- **Open:** non-payment attachment download/delete is allowed to any authenticated user; verified by test where a manager downloaded and soft-deleted a staff-uploaded vehicle attachment (`AUD-006`). Payment proof upload is blocked for staff (403 tested); payment proof read access is owner/supervisor restricted in code.

### Database and data protection
- SQL injection probes: injection-style login rejected; parameterized SQL used across reviewed routes; dynamic table/column fragments are whitelisted constants or UUID-validated identifiers; IDs validated with `isUuid()`.
- Database errors are returned through `apiHandler()` error envelopes without database internals; storage read errors log only path/error server-side and return a generic missing-file response.
- `audit_log` append-only trigger verified by attempting UPDATE and DELETE inside a rolled-back transaction (both blocked).
- Database server access permissions/role separation and production connection/secret configuration were not tested against production; code uses a single `DATABASE_URL` pool with env-managed secrets. Treat production DB role least-privilege as a deployment verification item.

### API security
- Unauthenticated protected APIs reject with 401 (tested); direct API requests as lower roles reject with 403 on tested privileged endpoints.
- Payload validation present on tested create/update routes; user creation whitelists fields and blocks role escalation/mass assignment of Master Admin (tested). IDs validated; unknown/invalid IDs return 404/400 in tested paths.
- Reset links cannot target admins/Master Admins by non-master actors (fixed/tested).
- **Open:** rate limiting for login/reset-password/VIN decode is in-memory (`checkRateLimit` in `lib/api.ts`), resets on restart and is per instance; MFA has DB-backed lockout (`AUD-007`). Generic error messages verified for login; tested upload/validation errors do not expose stack traces.

### File and document security
- Verified upload type validation: HTML upload rejected 400; allowed PDF upload 201; staff payment proof upload 403; private storage path protected by server-side routes.
- Verified file download: unauthenticated 401; authenticated PDF returns exact bytes with `application/pdf`, safe filename, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store, max-age=0`; deleted attachment returns 404.
- `test-file-headers.mjs` 4/4 verifies shared file headers, PDF preview CSP behavior, non-PDF CSP and global framing.
- Upload size limit 25 MB, MIME/extension allowlists, filename sanitization and private Blob path separation were confirmed by code inspection (size-limit rejection not exercised with a 25MB+ file in this pass). BMV files are uploaded through BMV routes and stored as `bmv_requirement`/`bmv_library_form` attachments.
- **Open:** any authenticated user can download/delete non-payment, non-BMV attachments for any record/location (`AUD-006`). Submitted-report expense receipts and payment proofs are protected from direct deletion.

### Application security
- **XSS:** React escaping used; only `dangerouslySetInnerHTML` use found is the server-generated QR SVG from the `qrcode` library during 2FA setup. CSP is present and restrictive for scripts/styles/frames/objects (CSP verified in headers). No user-supplied HTML rendering found in reviewed modules.
- **CSRF:** state-changing APIs rely on `SameSite=Lax` session cookies; no explicit CSRF token/origin validation. Residual risk is low for standard browser cross-site POSTs but documented (`AUD-010`); logout has no body and only clears/increments session version.
- **SSRF / open redirects / CORS:** VIN decode targets the fixed NHTSA endpoint; no user-supplied URL fetch was found; no open redirect pattern found in reviewed auth flows; no permissive custom CORS headers found (same-origin app).
- **Headers verified:** CSP (`default-src 'self'`, `frame-ancestors 'self'`, `object-src 'none'`), `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, HSTS, permissions policy, no `X-Powered-By`.
- **Dependency vulnerabilities:** `npm audit`/SCA was not run in this pass (external advisory access not needed for app QA); treat as an outstanding verification item.
- **Logging/storage:** session token is in an HttpOnly cookie, not browser storage; no sensitive values printed in QA/report; audit events store actor/target/details without password or file contents. Reset link origin helper trusts forwarded host headers (`AUD-008`); security re-auth recovery compare uses non-timing-safe equality (`AUD-009`).

### Data integrity and auditability
- Submitted weekly report snapshots remain unchanged after rate changes and bulk actions (tested); bulk archive/restore/purge writes audit events and protects referenced/linked records; submitted-report records block permanent deletion (tested); time entry and payment correction histories record reasons/actors; title/BMV history is preserved and template changes do not alter workflow snapshots; BMV requirement replace/remove keeps upload history; location snapshots preserve history (tested).
- Audit log rows cannot be updated/deleted due to DB trigger (tested). Compensation audit protection and ownership checks were verified in earnings QA; code enforces time correction/delete supervisor checks.

## 7. Findings

Severity scale: **CRITICAL**, **HIGH**, **MEDIUM**, **LOW**, **INFORMATIONAL**. Status is FIXED only when implemented and retested.

### AUD-001 — Administrator can generate a Master Admin password reset link (privilege escalation)
- **Module:** Authentication / User management
- **Severity / classification:** CRITICAL / Security — authorization
- **Status:** **FIXED & VERIFIED**
- **Description:** `POST /api/users/:id/reset-link` required only `requireAdmin()`. An Administrator could generate a single-use password reset link for a Master Admin or another Administrator, then set that account's password and sign in with elevated privileges.
- **Evidence / reproduction (pre-fix):** Authenticate as an admin, call `POST /api/users/<master_admin_id>/reset-link`; the route returned a reset URL because it never called `canManageRole`. UI showed "Reset password" for every user.
- **Expected:** an admin may reset their own link and accounts they are allowed to manage (manager/staff); targeting another admin or Master Admin must return 403.
- **Actual (after fix):** 403 for admin targeting Master Admin; admin can reset own link and staff; UI hides unmanageable actions and shows "Master Admin only"/"Managed by a Master Admin".
- **Recommended correction (implemented):** fetch target role/active state, reject inactive targets and enforce `user.id === admin.id || canManageRole(admin.role, user.role)`; log `user.password_reset_link_created`; update `UsersManager`.
- **Files:** `app/api/users/[id]/reset-link/route.ts`, `components/UsersManager.tsx`, `scripts/qa-security-audit.mjs`.

### AUD-002 — Password reset does not revoke active sessions
- **Module:** Authentication
- **Severity / classification:** HIGH / Security — session management
- **Status:** **FIXED & VERIFIED**
- **Description:** Sessions were stateless JWTs with an 8-hour TTL. Resetting a password updated only `password_hash`; a stolen/old session cookie stayed valid until natural expiry.
- **Evidence / reproduction (pre-fix):** Sign in, have an admin generate a reset link and reset the password; the old session cookie still authorized `/api/timesheet`. After fix, the same sequence returns 401 for the old cookie, old password fails 401, new password works, and the reset token cannot be reused.
- **Expected:** password reset invalidates all existing sessions immediately and records an audit event.
- **Actual:** implemented; retested in `qa-security-audit.mjs` (`Password reset revokes the existing session cookie immediately (401)` etc.).
- **Recommended correction (implemented):** add `users.session_version` (migration `033`), include `ver` in JWT, compare on every `getCurrentUser`, increment on reset, and write `auth.password_reset`.
- **Files:** `db/migrations/033_session_version.sql`, `lib/auth.ts`, `app/api/auth/reset-password/route.ts`, `scripts/qa-security-audit.mjs`.

### AUD-003 — Logout does not invalidate a copied JWT server-side
- **Module:** Authentication
- **Severity / classification:** HIGH / Security — session management
- **Status:** **FIXED & VERIFIED**
- **Description:** `POST /api/auth/logout` only cleared the cookie. A copied session token remained valid for up to 8 hours. The same gap applied to admin 2FA reset.
- **Evidence / reproduction:** After fix, `POST /api/auth/logout` with a valid session returns 200, then using that same cookie on `/api/timesheet` returns 401 (tested). Admin 2FA reset also increments `session_version` (code).
- **Expected:** signing out revokes the session token server-side.
- **Actual:** implemented and retested; old/legacy/stale-version tokens are rejected (tested).
- **Recommended correction (implemented):** increment `session_version` on logout and admin 2FA reset; session version check in `getCurrentUser`.
- **Files:** `app/api/auth/logout/route.ts`, `app/api/admin/security/users/[id]/reset/route.ts`, `lib/auth.ts`, `db/migrations/033_session_version.sql`.

### AUD-004 — Location filter is not per-user authorization
- **Module:** Location management / Authorization
- **Severity / classification:** HIGH / Security — access control, functional gap
- **Status:** **OPEN — BLOCKED / NEEDS DECISION**
- **Description:** `vip_location_filter` is a browser cookie and `locations` query parameters are user-controlled view filters. Every signed-in user can choose All Locations or any dealership and view vehicles, customers, transfers, expenses, timesheets, weekly summaries and attachments from other dealerships. There is no user-to-location permission schema or server-side restriction.
- **Evidence / reproduction:** `qa-location-filter.mjs` shows staff can set the global location cookie to another active location and All Locations; APIs/pages accept those scopes and return matching records. Code review of `lib/location-filter.ts` and pages/APIs shows no per-user permission check.
- **Expected:** the platform should prevent users from accessing another dealership location's restricted information unless permitted (requirement B/K and security authorization requirements).
- **Actual:** filtering works consistently, but it is not an authorization boundary. No business rule currently defines which users may see which locations.
- **Recommended correction:** owner decision on permission model (e.g., user↔location assignments and allowed roles), then schema + server-side scope enforcement on all queries and attachment access; keep "All Locations" limited to permitted roles. Add regression tests for cross-location API and page access.
- **Files:** `lib/location-filter.ts`, `app/api/location-filter/route.ts`, `lib/timesheet.ts`, `lib/earnings.ts`, `lib/weekly-summary.ts`, `lib/bulk-actions.ts`, related page/API handlers.

### AUD-005 — User lifecycle management is incomplete (no deactivate/reactivate, role change, user/profile edit)
- **Module:** Authentication / User management
- **Severity / classification:** HIGH / Functional — required workflow missing
- **Status:** **OPEN — PARTIALLY IMPLEMENTED**
- **Description:** Only user creation and password reset link generation exist. There is no API/UI to deactivate or reactivate a user, change a user's role, edit name/email, or let a user edit their own profile. `users.is_active` exists and is enforced by login/getCurrentUser (tested via direct DB update), but no management action exists.
- **Evidence / reproduction:** Route inventory shows only `POST /api/users` and `POST /api/users/[id]/reset-link`; `UsersManager` has create + reset only; account settings page displays name/email/role/rate read-only. In security QA, deactivation was simulated directly in SQL; inactive session and login were rejected (401), proving the auth layer honors `is_active`.
- **Expected:** administrators (within `canManageRole`) can deactivate/reactivate and change roles safely; users can manage permitted profile fields; offboarding does not require direct DB access.
- **Actual:** missing API/UI; direct DB changes are the only path.
- **Recommended correction:** add `PATCH /api/users/:id` (name, role, is_active) with `canManageRole`, self-demotion/deactivation protections, active Master Admin safeguard, audit events and session-version bump on deactivation/role change; add UI controls; optionally self-profile edit with validation. Tests for unauthorized role escalation, deactivation revocation and reactivation.
- **Files:** `app/api/users/route.ts`, `app/api/users/[id]/reset-link/route.ts`, `components/UsersManager.tsx`, `app/(app)/settings/account/page.tsx`, `lib/auth.ts`, `lib/users.ts`.

### AUD-006 — Authenticated users can download/delete non-payment attachments for any record
- **Module:** File and document security
- **Severity / classification:** MEDIUM / Security — authorization / IDOR
- **Status:** **OPEN**
- **Description:** `GET /api/attachments/:id/file` and `DELETE /api/attachments/:id` require only a session for non-payment attachments. Any signed-in user, including staff/manager from another location, can fetch any vehicle/customer/title/expense attachment by ID and soft-delete non-BMV/non-payment/non-report-locked attachments. Payment proofs are correctly owner/supervisor restricted.
- **Evidence / reproduction:** Security QA uploaded a vehicle attachment as staff, then as manager downloaded the file (200) and deleted it (200), after which download returned 404. Code review confirms no uploader/location/role check for non-payment files.
- **Expected:** attachment access should follow the parent record's permission/location scope and delete should be limited to authorized roles/uploaders.
- **Actual:** broad authenticated access; no location or ownership restriction. BMV requirement/library files are handled through BMV routes for upload/replace; their attachments are served through the same authenticated file route.
- **Recommended correction:** after `AUD-004` decision, enforce parent-record location/role/ownership checks in attachment list/download/delete routes; restrict delete to uploader/supervisor/admin appropriately; add regression tests with two locations/users.
- **Files:** `app/api/attachments/[id]/file/route.ts`, `app/api/attachments/[id]/route.ts`, `lib/attachments.ts` (`deleteAttachment`), `app/api/attachments/route.ts`.

### AUD-007 — Rate limiting is in-memory and per server instance
- **Module:** API/Authentication security
- **Severity / classification:** MEDIUM / Security — brute-force resistance
- **Status:** **OPEN**
- **Description:** `checkRateLimit()` in `lib/api.ts` stores counters in process memory. It resets on server restart and is not shared across serverless instances, so login, reset-password and VIN-decode throttles can be bypassed by parallel instances/restarts. MFA has a separate database-backed 8-failure/15-minute lockout.
- **Evidence / reproduction:** Code inspection of `lib/api.ts`, `app/api/auth/login/route.ts`, `app/api/auth/reset-password/route.ts`, `app/api/vin/decode/route.ts`; no destructive brute-force test was run. Login attempts are logged in `auth_attempts`/`audit_log`, but throttle counters are memory only.
- **Expected:** durable, shared limits for authentication endpoints in production.
- **Actual:** best-effort per-instance limits only.
- **Recommended correction:** move login/reset/MFA/VIN throttles to PostgreSQL or edge/WAF storage keyed by IP/account, keep existing audit/attempt logging; add tests with simulated instance reset if practical.
- **Files:** `lib/api.ts`, `app/api/auth/login/route.ts`, `app/api/auth/login/mfa/route.ts`, `app/api/auth/reset-password/route.ts`, `app/api/vin/decode/route.ts`.

### AUD-008 — Reset-link origin trusts forwarded host headers
- **Module:** Authentication / Password reset
- **Severity / classification:** LOW / Security — configuration hardening
- **Status:** **OPEN**
- **Description:** `originFor()` builds the reset URL from `x-forwarded-host` and `x-forwarded-proto`. If a proxy passes untrusted values, a generated link could point at the wrong host (the link is returned only to the authenticated admin, limiting direct impact).
- **Evidence / reproduction:** Code review of `app/api/users/[id]/reset-link/route.ts`.
- **Expected:** reset URLs use a configured canonical application origin.
- **Actual:** forwarded headers trusted without allowlist; environment lacks an explicit `APP_URL` variable.
- **Recommended correction:** add optional `APP_URL`/`NEXTAUTH_URL`-style allowlisted origin and use it when set; fall back carefully; validate forwarded host against an allowlist.
- **Files:** `app/api/users/[id]/reset-link/route.ts`, `.env.example`.

### AUD-009 — Security re-authentication recovery-code compare is not timing-safe
- **Module:** Master Admin security console
- **Severity / classification:** LOW / Security — cryptography/timing
- **Status:** **OPEN**
- **Description:** Recovery-code comparison in `lib/security-reauth.ts` uses plain equality, while login MFA uses `timingSafeEqual`. Hash lookups also rely on DB matching; remote timing exploitation is unlikely but consistency is preferred.
- **Evidence / reproduction:** Code review of `lib/security-reauth.ts` vs `app/api/auth/login/mfa/route.ts`.
- **Expected:** constant-time comparison for secret verification.
- **Actual:** non-constant-time string compare in re-auth path.
- **Recommended correction:** use `timingSafeEqual` on normalized/hashed buffers, matching the MFA route.
- **Files:** `lib/security-reauth.ts`.

### AUD-010 — CSRF protections rely on SameSite cookies
- **Module:** API security
- **Severity / classification:** LOW / Security — CSRF hardening
- **Status:** **OPEN**
- **Description:** State-changing JSON/multipart routes have no CSRF token or Origin/Referer validation. The session cookie is `SameSite=Lax`, which blocks cookies on most cross-site POSTs, and JSON content-type preflight adds defense, but same-site subdomain/legacy-browser or misconfigured proxy cases are not covered.
- **Evidence / reproduction:** Code review of API handlers and `lib/auth.ts` cookie configuration; no CSRF exploitation attempted.
- **Expected:** explicit origin validation or CSRF tokens for sensitive mutations.
- **Actual:** SameSite=Lax only; no explicit token.
- **Recommended correction:** add Origin/Referer checks or CSRF tokens for state-changing APIs (especially logout/users/security/admin settings), with tests for cross-origin rejection.
- **Files:** `lib/auth.ts`, `lib/api.ts`, state-changing route handlers under `app/api/`.

### AUD-011 — QA suites had stale expectations and undocumented fixtures; canonical docs outdated
- **Module:** QA / Documentation
- **Severity / classification:** INFORMATIONAL / Process
- **Status:** **FIXED / UPDATED**
- **Description:** `qa-location-filter.mjs` checked old page copy and a hardcoded revision ID; `qa-bulk-actions.mjs` clocked in without the now-required `location_id`. `qa-bmv-documents`, `qa-location-filter` and `qa-bulk-actions` require QA fixtures (BMV offices, `staff2` user, submitted report revisions) not documented in the repo. `PLATFORM.md` was outdated (pre-contacts/earnings/BMV/deadlines/locations/session version).
- **Evidence / reproduction:** First QA run failed `qa-bmv-documents` at setup (no active BMV locations), `qa-location-filter` 84/85 (stale copy/hardcoded revision ID), `qa-bulk-actions` at setup (no submitted revision) and at clock-in (missing `location_id`). After temporary QA fixtures and two test-expectation updates, all suites passed.
- **Expected:** QA suites self-document prerequisites and match current UI/API contract; canonical docs reflect verified state.
- **Actual:** updated `scripts/qa-bulk-actions.mjs` clock-in payload, `scripts/qa-location-filter.mjs` copy/assertion, added documented QA fixture requirements, updated `PLATFORM.md` and created audit/roadmap docs. QA suites remain partial-fixture dependent; consider self-seeding fixtures in a future test-hardening task.
- **Files:** `scripts/qa-bulk-actions.mjs`, `scripts/qa-location-filter.mjs`, `PLATFORM.md`, `VIP_MOTORS_QA_SECURITY_AUDIT.md`, `VIP_MOTORS_COMPLETION_ROADMAP.md`.

### Findings summary by severity

| Severity | Total | Fixed & verified | Open / blocked |
| --- | ---: | ---: | ---: |
| CRITICAL | 1 | 1 (`AUD-001`) | 0 |
| HIGH | 4 | 2 (`AUD-002`, `AUD-003`) | 2 (`AUD-004` blocked, `AUD-005`) |
| MEDIUM | 2 | 0 | 2 (`AUD-006`, `AUD-007`) |
| LOW | 3 | 0 | 3 (`AUD-008`, `AUD-009`, `AUD-010`) |
| INFORMATIONAL | 1 | 1 (`AUD-011` updated) | 0 |
| **Total** | **11** | **4** | **7** |

## 8. Test summary table

Counts below are **executed PASS assertions from the final QA runs**, grouped by the category each check covers. One assertion can cover more than one category, so columns do not sum to the 766 total checks. **Failed = 0** and **Partial = 0** at assertion level in the final runs; earlier setup/stale-test failures are described in Section 9 and were corrected before final runs. **Not Tested** is intentionally not assigned check counts here; unperformed scenarios are listed in Section 10 and are not counted as tests.

| Category | Passed | Failed | Partial | Not Tested |
| --- | ---: | ---: | ---: | --- |
| Authentication | 82 | 0 | 0 | See §10 |
| Authorization | 135 | 0 | 0 | See §10 |
| Vehicles & Titles | 147 | 0 | 0 | See §10 |
| Customers & Dealers | 131 | 0 | 0 | See §10 |
| Title Transfers | 78 | 0 | 0 | See §10 |
| BMV Document Center | 157 | 0 | 0 | See §10 |
| Time Clock | 57 | 0 | 0 | See §10 |
| Earnings | 122 | 0 | 0 | See §10 |
| Expenses | 16 | 0 | 0 | See §10 |
| Weekly Summary | 119 | 0 | 0 | See §10 |
| Location Management | 140 | 0 | 0 | See §10 |
| Date Logic | 99 | 0 | 0 | See §10 |
| Mobile Experience | 5 | 0 | 0 | See §10 |
| Database Integrity | 216 | 0 | 0 | See §10 |
| API Security | 155 | 0 | 0 | See §10 |
| File Security | 98 | 0 | 0 | See §10 |

## 9. Automated and manual test results

### Final executed suite results (2026-12-17)

| Check / suite | Result | Notes |
| --- | --- | --- |
| `npx tsc --noEmit` | PASS | No type errors after code changes |
| `npm run build` | PASS | Production build completed |
| `node scripts/test-file-headers.mjs` | 4/4 PASS | File header helper, PDF/non-PDF CSP, framing CSP |
| `node scripts/qa-date-audit.mjs` | 20/20 PASS | Timestamps, milestones, corrections, triggers |
| `node scripts/qa-title-deadlines.mjs` | 80/80 PASS | State rules, deadlines, priority, payments, overrides |
| `node scripts/qa-bmv-location-directory.mjs` | 74/74 PASS | BMV directory, permissions, snapshots |
| `node scripts/qa-contacts-timeclock.mjs` | 50/50 PASS | Contacts/dealers/roles/merge, located clock in/out |
| `node scripts/qa-earnings.mjs` | 135/135 PASS | Rates, earnings, completions, payments, snapshots |
| `node scripts/qa-bmv-documents.mjs` | 114/114 PASS | Templates, workflows, files, library, tracking |
| `node scripts/qa-location-filter.mjs` | 85/85 PASS | Global/page filters, dashboard/API/page/PDF consistency |
| `node scripts/qa-bulk-actions.mjs` | 114/114 PASS | Preview, archive/restore/purge, dependencies, audit |
| `node scripts/qa-security-audit.mjs` | 90/90 PASS | Auth, JWT/session, reset, 2FA, RBAC, files, headers, audit |
| Live VIN decode request (manual HTTP check) | 200 PASS | Valid VIN returned decoded 2003 Honda Accord; malformed VIN 400 in security QA |

**Total automated QA assertions passed: 762 QA + 4 file-header = 766; failures: 0.** Typecheck and build passed. Test environment: production build served on `127.0.0.1:3001`; QA PostgreSQL `vip_test_fresh` with all 33 migrations; QA users (Master Admin, manager, staff, temporary staff2/temp users removed after tests); local private storage at `/tmp/vip-local-blob-669dab`.

### Manual/security probe results
- Live VIN decode with NHTSA returned 200 and decoded data; invalid VIN returned 400; unauthenticated decode returned 401.
- File upload/download tested with local private storage: HTML rejected 400, PDF accepted 201, unauthenticated 401, authenticated bytes match, headers correct, deleted file 404.
- Headers on `/login` include CSP, SAMEORIGIN, nosniff, same-origin referrer, HSTS, no X-Powered-By.
- Audit append-only UPDATE/DELETE blocked inside a rolled-back transaction.
- Negative/setup runs and resolution:
  - `qa-bmv-documents` initially stopped at setup because QA DB had no active BMV offices for IN and OH; temporary QA BMV offices were seeded for the run, then passed 114/114 and were removed.
  - `qa-location-filter` initially failed 1/85 on stale expected page copy/hardcoded revision ID; assertion updated to current UI contract, passed 85/85. Its cleanup initially left QA date-audit customers; those QA records were removed. A QA `staff2` user was seeded for the suite and removed afterward.
  - `qa-bulk-actions` initially needed submitted weekly report revisions for the seeded dates and sent no `location_id` on clock-in; QA revisions were submitted via API for the test dates, the script was updated to pass a dealership `location_id`, passed 114/114, and temporary revisions were removed.
  - `qa-security-audit` initially had one incorrect expectation (staff bulk-archive on customer is allowed by policy; changed to title activity) and later added full 2FA coverage; final run 90/90. Temporary users/vehicles/attachments/reset tokens were cleaned up; append-only audit rows remain by design.

## 10. Unverified areas and limitations

- **Production Vercel Blob storage:** uploads/downloads were verified with local private storage fallback, not the Vercel Blob service/token. Test one real upload, preview and download after deploy.
- **Production database:** audit ran against local QA PostgreSQL; production Neon migrations, data volume, role permissions and connection pooling were not exercised. Back up before deploying migration `033`.
- **Browser/mobile visual QA:** no real browser screenshots, touch navigation, modal/dropdown interactions, keyboard/accessibility checks or responsive viewport sweep. HTML viewport/mobile-control checks only.
- **Expenses create/edit UI and receipt attachment flow:** not re-executed end to end in this pass; seeded-data filtering/bulk/audit behavior was verified.
- **Weekly Excel export:** PDF export verified; Excel (`.xlsx`) route/output not exercised.
- **Break tracking UI:** schema/API supports `break_minutes`; no dedicated UI break flow test in this pass.
- **Backup/restore:** `npm run db:backup` not executed; restore procedure not tested.
- **Dependency vulnerabilities:** no external SCA/`npm audit` run in this pass.
- **Load/concurrency/rate-limit behavior:** no load test; in-memory limiter limitation documented in `AUD-007`.
- **Production rate-limit/WAF/proxy configuration:** not inspected.
- **Email/SMS:** no such integration exists.
- **Delete flows for real production records:** not tested; all tests used isolated QA records and temporary fixtures.
- **Legacy schema:** identified as unused by app code; contents/backup needs were not audited.

## 11. Blocked items / business decisions required

1. **`AUD-004` — Location access model:** Confirm whether staff/managers may see all dealerships or must be assigned to one or more locations; define roles allowed "All Locations", behavior for unassigned records, and what happens to attachments linked to records in other locations. Until decided, do not treat location filters as access control.
2. **`AUD-006` — Attachment ownership/delete policy:** Define who may download/delete customer/vehicle/title/expense attachments across locations and roles; payment proofs already follow owner/supervisor rules.
3. **BMV library editing policy (confirmation):** Current QA expects staff to create/edit/replace/archive shared BMV library forms; confirm if that is intended or should be admin-only.

## 12. Recommended remediation priorities

Full task list with IDs, dependencies and acceptance criteria is in `VIP_MOTORS_COMPLETION_ROADMAP.md`.

- **P0 — before normal production use:** decide and implement per-user location permissions (`AUD-004`); implement user deactivate/reactivate/role-change/user-edit controls with audit (`AUD-005`); enforce attachment access restrictions after policy decision (`AUD-006`); verify production Blob, migration `033`, and backup/restore; verify session revocation in deployed environment.
- **P1 — core completeness:** full Expenses create/edit/receipt test (and fix any defects); Excel export verification; break-tracking UI verification; durable distributed rate limiting (`AUD-007`); canonical reset-link origin allowlist (`AUD-008`).
- **P2 — operational/hardening:** timing-safe reauth compare (`AUD-009`); CSRF/origin checks on state-changing APIs (`AUD-010`); browser/mobile/accessibility sweep; dependency vulnerability scan; QA suite self-seeding fixtures.
- **P3 — polish:** visual cleanup, minor UX consistency, self-service profile editing if desired, documentation upkeep.

## 13. Fix and retest record

| Fix | Files | Retest |
| --- | --- | --- |
| Reset-link authorization + active target + audit | `app/api/users/[id]/reset-link/route.ts`, `components/UsersManager.tsx` | Security QA: admin reset master 403, own link 200, staff reset 403, admin reset staff 200, UI "Master Admin only"; audit event exists |
| Session version migration/signing/check | `db/migrations/033_session_version.sql`, `lib/auth.ts` | Security QA: reset revokes old cookie 401, logout rejects old cookie 401, legacy/stale JWT 401; all other QA suites authenticated normally |
| Password reset, 2FA reset, logout revoke sessions + audit | `app/api/auth/reset-password/route.ts`, `app/api/auth/logout/route.ts`, `app/api/admin/security/users/[id]/reset/route.ts` | Security QA reset/login/logout/reset-reuse/2FA flows; 30/30+ security assertions passed within 90/90 suite |
| New security regression suite | `scripts/qa-security-audit.mjs` | 90/90 passed; temporary fixtures cleaned up |
| QA stale expectations updated | `scripts/qa-bulk-actions.mjs`, `scripts/qa-location-filter.mjs` | Bulk 114/114; location 85/85 |
| Documentation updated | `PLATFORM.md`, `VIP_MOTORS_QA_SECURITY_AUDIT.md`, `VIP_MOTORS_COMPLETION_ROADMAP.md` | Reviewed against executed tests and code paths |

Only `AUD-001`, `AUD-002`, `AUD-003` security fixes were implemented during this audit. No feature modules were redesigned, no business rules were invented, and no production data or deployment was touched.

---

## Platform Completion Addendum (2026-12-17)

All previously open findings were addressed on branch `feature/platform-completion` (baseline `b6484f9`):

| Finding | Resolution | Verification |
| --- | --- | --- |
| `AUD-004` Location authorization | Per-user `user_locations` + explicit `all_locations` permission; server-side scope on APIs, pages, exports, attachments, dashboard, reports and search; cookie filter is preference only and cannot grant access | location filter 85/85, BMV location/directory 75/75, platform completion, security suite |
| `AUD-005` User lifecycle | Admin user management APIs/UI support create/edit name/email, role change, dealership assignments, activate/deactivate/reactivate, reset links, MFA reset, activity review, session-version revocation; escalation/last-master protections and audit records | RBAC 136/136, security 94/94, platform completion |
| `AUD-006` Attachment authorization | Parent-record location check on upload/list/download; delete requires uploader or supervisor/admin + permission; payment proofs cannot be deleted directly; audited events | platform completion, security suite |
| `AUD-007` Durable rate limiting | PostgreSQL `rate_limit_counters` table (migration `039`); shared limiter for login/reset/VIN/sensitive endpoints; fails closed 503 on DB error; existing DB MFA lockout preserved | security 94/94, platform completion |
| `AUD-008` Reset link origin | Canonical origin helper prefers `APP_URL`, then Vercel deployment URL, then request origin; ignores untrusted forwarded host; reset/invite links use canonical origin | security 94/94, platform completion (spoofed `X-Forwarded-Host` ignored) |
| `AUD-009` Timing-safe recovery-code comparison | Recovery codes compared with `crypto.timingSafeEqual` and length-safe handling | security suite |
| `AUD-010` CSRF/origin validation | Middleware validates Origin and `Sec-Fetch-Site` for state-changing `/api/*` requests; foreign origins rejected; non-browser requests without headers remain compatible | security 94/94, platform completion |

Additional hardening verified: BMV shared library create/edit/archive restricted to `bmv:manage`; expense detail route enforces record location; weekly summary and transaction history honor location scope; role escalation returns 403; per-title earnings require a saved BMV submission and duplicate resubmission is rejected; rate corrections preserve historical per-title earnings and never rewrite submitted weekly snapshots.

**Final verification:** 966 QA checks passed, 0 failed across 11 suites (security 94, date-audit 20, contacts/timeclock 50, BMV documents 116, BMV location/directory 75, title deadlines 80, location filter 85, bulk actions 118, RBAC/earnings 136, platform completion 101, earnings 91); `tsc --noEmit` passed; production build passed. Full matrix and remaining external blockers are in `VIP_MOTORS_COMPLETION_REPORT.md`.

**Verdict: CONDITIONALLY READY** — local QA is green; production Neon migration/backup drill, safe nonproduction Vercel Blob verification, interactive browser/mobile visual review and deploy authorization remain outstanding. No production data or deployment was touched.
