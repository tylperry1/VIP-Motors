# VIP Motors — Prioritized Completion Roadmap

**Created:** 2026-12-17
**Source:** `VIP_MOTORS_QA_SECURITY_AUDIT.md` (audit branch `audit/release-readiness`)
**Rule:** Add only work supported by verified findings; do not add speculative features.

Status values: **DONE**, **OPEN**, **BLOCKED / NEEDS DECISION**, **VERIFY**.

## P0 — Critical Security / Data Integrity (must resolve before normal production use)

| Task ID | Description | Priority | Affected module | Dependencies | Acceptance criteria | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P0-01 | Decide the per-user/location access model and implement server-side location authorization (`AUD-004`). Define which roles/users may see All Locations, individual locations, unassigned records, and cross-location attachments; add user↔location assignment schema/API/UI if required. | P0 | Locations, Authorization, all data APIs/pages, attachments | Owner business decision | Cross-location requests as an unassigned staff user return 403 or only permitted records (pages and APIs, including weekly/timesheets/earnings/bulk/attachments); admin/master retains intended scope; regression tests with two users/two locations pass. | BLOCKED / NEEDS DECISION |
| P0-02 | Implement user lifecycle management (`AUD-005`): edit name/email, role change, deactivate/reactivate; add audit events; bump `session_version` on deactivation/role change; protect the last active Master Admin and prevent unauthorized role escalation. Add UI controls in user administration. | P0 | Authentication / User management | P0-01 decision for location assignment if added | Admin can deactivate/reactivate and change roles only within `canManageRole`; deactivated user's existing cookies and new logins fail; Master Admin account cannot be locked out; all actions audited; UI hides forbidden actions; tests pass. | OPEN |
| P0-03 | Define and enforce attachment ownership/location/delete policy (`AUD-006`) for non-payment attachments after P0-01. Download should follow parent-record authorization; delete limited to permitted roles/uploader; keep payment proof and BMV protections. | P0 | File/document security | P0-01 business decision | Cross-location or non-owner staff download/delete returns 403; authorized owner/manager/admin paths still work; BMV and payment proof restrictions retained; regression tests pass. | BLOCKED / NEEDS DECISION |
| P0-04 | Production verification pass: apply migration `033` on a backed-up staging/production database, verify Vercel Blob upload/preview/download, verify session hardening and reset links in deployed env, and test backup/restore. | P0 | Deployment, Database, File storage, Auth | Explicit deployment authorization and secrets | Backup exists; migrations apply; real Blob upload/download works; login/reset/logout/MFA work; restore checklist is proven; no production data lost. | VERIFY |
| P0-05 | Keep completed security fixes closed with regression coverage (`AUD-001`–`AUD-003`). Run `qa-security-audit.mjs` on every auth/session/user-route change. | P0 | Security QA | — | 90/90 security checks pass on current build; any failure blocks release. | DONE |

## P1 — Core Functionality (broken or incomplete dealership workflows)

| Task ID | Description | Priority | Affected module | Dependencies | Acceptance criteria | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P1-01 | Execute and fix the full Expenses create/edit workflow with receipt upload, categories, transaction date, dealership location, totals/filtering and audit behavior in a browser and via API. Document gaps found. | P1 | Expenses | QA environment with fixtures | Create/edit/delete/receipt upload and report totals pass end-to-end checks with staff/manager roles; no orphaned receipts; tests recorded. | OPEN / VERIFY |
| P1-02 | Verify weekly Excel export (`.xlsx`) alongside PDF export, including filtered location scope and submitted snapshots; add automated checks. | P1 | Weekly Summary | — | Excel endpoint returns valid workbook with matching totals/scope; test added to QA suite. | OPEN / VERIFY |
| P1-03 | Verify break-tracking UI/API on clock-out and corrections, including totals and audit snapshots. | P1 | Time Clock / Timesheets | — | Break minutes entered/edited flow works, hours reflect breaks, corrections audited; automated test added. | OPEN / VERIFY |
| P1-04 | Replace in-memory login/reset/VIN rate limiting with a durable shared limiter (database or edge/WAF) keyed by IP/account while preserving MFA DB lockout (`AUD-007`). | P1 | API/Auth security | Infrastructure choice | Limits survive restart and apply across instances; tests simulate repeated failures; legitimate users are not locked out unexpectedly. | OPEN |
| P1-05 | Add canonical application origin (`APP_URL`) allowlist for generated reset links instead of trusting forwarded headers (`AUD-008`). | P1 | Auth / Config | Env documentation | Reset URLs use configured origin; forged forwarded headers cannot change origin; tests cover fallback behavior. | OPEN |
| P1-06 | Decide whether staff may continue editing shared BMV library forms or restrict to admin; document decision and adjust UI/API/tests accordingly. | P1 | BMV Document Center | Owner confirmation | Explicit policy documented; API/UI/tests enforce the chosen rule without breaking workflow uploads. | BLOCKED / NEEDS DECISION |

## P2 — Operational Improvements (usability, reporting, consistency, workflow)

| Task ID | Description | Priority | Affected module | Dependencies | Acceptance criteria | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P2-01 | Use timing-safe comparison for security re-auth recovery codes (`AUD-009`). | P2 | Master Admin security | — | Comparison uses `timingSafeEqual` on normalized buffers; security QA passes. | OPEN |
| P2-02 | Add CSRF origin/Referer validation or tokens for state-changing APIs (`AUD-010`), preserving current forms and tests. | P2 | API security | — | Cross-origin state-changing requests without valid origin/token are rejected; existing workflows pass unchanged. | OPEN |
| P2-03 | Browser/mobile/accessibility sweep: all pages at desktop/mobile widths, navigation, modals, dropdowns, loading/empty/error states, sorting/pagination, keyboard focus and screen-reader basics. Fix verified issues and add regression tests where possible. | P2 | General platform UI | Stable test environment | Documented pass results; no broken primary workflow on mobile/desktop; issues fixed or logged with evidence. | OPEN / VERIFY |
| P2-04 | Run dependency vulnerability scan (`npm audit`/SCA) and address actionable findings without upgrading unrelated packages. | P2 | Security / Dependencies | Network/registry access | Scan result reviewed; critical/high vulnerabilities resolved or documented with risk decision. | OPEN / VERIFY |
| P2-05 | Make QA suites self-seeding and document/prune fixture prerequisites (BMV offices, staff2 user, submitted weekly revisions) so tests pass on a clean QA database. | P2 | QA tooling | — | Running all `qa-*.mjs` on a clean migrated QA DB requires only base QA accounts and documented env; suite setup/cleanup is deterministic. | OPEN |

## P3 — Final Polish

| Task ID | Description | Priority | Affected module | Dependencies | Acceptance criteria | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P3-01 | Add self-service profile editing for permitted fields (name/contact details) if the owner wants it, coordinated with P0-02. | P3 | Account settings | P0-02 | Users can update allowed profile fields with validation and audit; restricted fields remain admin-managed. | BLOCKED / NEEDS DECISION |
| P3-02 | Visual cleanup and minor consistency refinements in labels, spacing, badges and empty states after browser sweep. | P3 | General UI | P2-03 | No functional regressions; UI change verified in browser; build/typecheck pass. | OPEN |
| P3-03 | Keep `PLATFORM.md`, audit report and README aligned after each completed task; update status labels and test evidence. | P3 | Documentation | Completed tasks | Docs match verified state; no planned feature is marked verified without executed tests. | OPEN |

---

## Platform Completion Status (updated 2026-12-17)

All P0–P2 implementation items in this roadmap are complete on branch `feature/platform-completion`, except external verification items:

- **DONE:** `AUD-004` location assignments/isolation; `AUD-005` user lifecycle; `AUD-006` attachment authorization; `AUD-007` durable rate limiting; `AUD-008` canonical reset-link origin; `AUD-009` timing-safe recovery-code compare; `AUD-010` CSRF/origin checks; BMV shared library admin-only editing; break tracking; expense/receipt workflow and exports; Excel + PDF reporting; global refresh; mobile navigation; earnings BMV trigger/duplicate prevention/rate history; role permission safeguards.
- **DONE (migrations):** `038` BMV restore audit action, `039` rate limit counters, `040` time entry breaks, `041` self-service permissions. See backup/rollback plan in `VIP_MOTORS_COMPLETION_REPORT.md`.
- **PARTIALLY COMPLETE:** interactive browser/device visual sweep (API/HTML checks pass; no browser runner executed).
- **BLOCKED / NEEDS CREDENTIALS OR APPROVAL:** production-like Neon migration + backup/restore drill; safe nonproduction Vercel Blob integration test (`BLOB_READ_WRITE_TOKEN`); deployment/merge to `main`.

**Final QA:** 966 checks passed, 0 failed (11 suites), `tsc --noEmit` passed, production build passed. **Production readiness: CONDITIONALLY READY.** Do not deploy or run production migrations without explicit authorization.
