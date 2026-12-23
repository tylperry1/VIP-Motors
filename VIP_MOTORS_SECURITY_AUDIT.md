# VIP Motors — Security Audit (Baseline 2026-12-18)

Audit-only. No authentication, permissions, credentials or code were changed. No real secrets are shown in this report. Tests ran in the isolated QA environment (`qa@vipmotors.test` Master Admin, `manager@vipmotors.test` Manager with all locations, `staff@vipmotors.test` title_processor restricted to the three dealerships) plus existing automated security/RBAC suites.

---

## 1. Authentication and session management

| Control | Result | Evidence |
| --- | --- | --- |
| Password login (bcrypt cost 12), generic unknown/wrong-password errors | PASS | `qa-security-audit` (generic 401, timing-safe bcrypt) |
| Session cookie `vip_session`: HttpOnly, SameSite=Lax, Secure in production, 8 h TTL | PASS | Code inspection `lib/auth.ts`; suite checks |
| Signed JWT (HS256 via `jose`), AUTH_SECRET ≥ 32 chars | PASS | Code inspection; QA secret generated locally |
| Tampered/expired/stale JWT rejected | PASS | `qa-security-audit` |
| Deactivated user and `session_version` mismatch rejected on every request | PASS | `qa-security-audit`, `qa-platform-completion` (role/status changes bump version) |
| Logout increments session version (copied JWT invalidated) | PASS | `qa-security-audit` (AUD-003 fixed) |
| Password reset: single-use hashed token, 60-min expiry, session revocation, role limits (`canManageRole`) | PASS | `qa-security-audit`; 5d/5b |
| Invitations: admin cannot set password; single-use 72 h token; acceptance increments session version | PASS | `qa-platform-completion` |
| First-run `/setup` gated by `INITIAL_ADMIN_EMAIL` and only when zero users | PASS | Code inspection; used for QA bootstrap (single-use) |
| 2FA (TOTP, encrypted secret, recovery codes, single-use challenges, replay rejection, lockout) | PASS | `qa-security-audit`: setup/confirm, challenge, wrong code 401, replay 400, recovery code single-use 401 |
| Recovery-code comparison timing-safe | PASS | Code inspection `lib/security-reauth.ts` (timingSafeEqual) |
| Password policy (≥10 chars, letter + number) | PASS | Code inspection; suite setup tests |

**Finding:** none in the session/auth mechanics tested, with one lifecycle issue: legacy staff accounts lose access after RBAC migrations — VM-001 (availability, not credential compromise).

---

## 2. Authorization and access control

| Control | Result | Evidence |
| --- | --- | --- |
| Server-side permission checks on API routes (`requireAccess`/`requireAccessAny`) and pages (`requirePagePermission`) | PASS broadly | `qa-rbac-earnings` 136/136; targeted probes below |
| Unauthenticated API access | PASS | `GET /api/customers` → 401; unauth file download rejected |
| Staff cannot access admin user management, roles, security console, system health, activity log | PASS | Probes: staff `/api/admin/users` 403, `/api/admin/system-health` 403, staff delete admin user 403; `qa-security-audit` |
| Compensation privacy | PASS | Staff `/api/earnings/rates?userId=<admin>` 403; staff `/api/earnings?userId=<admin>` 403; `qa-rbac-earnings` |
| Payment-proof privacy | PASS | owner / `payments:view_all` / `payments:manage`; staff payment-proof upload 403; suites |
| Role escalation, self-role change, Master Admin protection, last active Master Admin | PASS | `qa-platform-completion`, `qa-rbac-earnings`, `qa-security-audit` |
| Location scope for lists, detail reads/writes, exports, attachments | PASS in suites; gaps below | `qa-location-filter` 81/85 (4 failures are stale expectations for all-location admin), `qa-bmv-location-directory` 75/75, `qa-platform-completion` |
| Custom role/permission editing Master-only | PASS | `qa-rbac-earnings` |
| Legacy `role='user'` compatibility | **FAIL** | VM-001 — such accounts receive 403 on vehicles/customers while still being able to sign in |

**Known authorization gaps found/confirmed:**
- VM-002/VM-003: location scope hides unassigned records and auto-created transfer customers (data availability; duplicate checker bypasses visibility scope by design).
- VM-004: standalone BMV workflows are 404 to their restricted assignee (availability).
- `qa-location-filter` stale checks show global selector no longer gates detail pages for all-location users (intended per-user scope; tests need update).
- Bulk-action routes are not location-scoped by design note in PLATFORM.md; they require admin/supervisor roles. Not re-verified as a vulnerability in this pass. Recommend confirming role gates on each bulk route.

---

## 3. API security

| Control | Result | Evidence |
| --- | --- | --- |
| CSRF/origin checks for state-changing `/api/*` (Origin / Sec-Fetch-Site) | PASS | `middleware.ts`; `qa-security-audit`; also observed a cross-origin login blocked with 403 during QA set-up |
| Parameterized SQL (`pg` placeholders); no string-concatenated user input found in queries | PASS (inspection) | Dynamic fragments limited to allow-listed sort/columns and parameter indexes |
| Input validation and safe error JSON (`apiHandler`, `ApiError.fields`; 500s logged without stack to client) | PASS | Code inspection; suites |
| Rate limiting (durable PostgreSQL fixed window, fail-closed 503) | PASS where applied; partial coverage | Applied to 13 sensitive routes (login, MFA, forgot/reset, setup, user create/reset-link, bulk import preview/import, VIN decode, email test). Other write APIs have no limiter — VM-016 |
| XSS: React escaping; single `dangerouslySetInnerHTML` for generated QR SVG | PASS (inspection) | Server-generated SVG via `qrcode`; no user HTML rendered; HTML upload rejected 400 (when access checks passed) |
| File upload validation | PASS | MIME allow-list (PDF, JPEG, PNG, HEIC/HEIF, XLSX/XLS, CSV), receipt subset, 25 MB limit, extension/MIME consistency; `qa-security-audit`, `qa-platform-completion` |
| File download headers | PASS | private/no-store, `nosniff`, safe Content-Type, `Content-Disposition`, CSP; PDF preview CSP special-case checked by `test:file-headers` and `qa-security-audit` (in-suite check blocked only by VM-003 fixture) |
| Private storage | PASS for local storage path; BLOCKED for Vercel Blob | Files never served publicly; route streams after auth+parent checks |
| Cross-location/attachment delete rules | PASS | `qa-platform-completion`; delete requires `documents:delete` + parent access + uploader/supervisor/admin |
| Error message leakage | PASS | Generic 401/403/404; no record-existence leak on scoped details |

**Security-related dependency risk:** `npm audit --omit=dev` reports 15 vulnerabilities (7 high, 8 moderate): `@vercel/blob→@vercel/oidc`, `@vercel/cli-config→zod`, `exceljs→unzipper` (Zip Slip) / `archiver` / `uuid`, `postcss` via `next`, `fflate` (ZIP64 loop), `glob`, `rimraf`. See VM-010. App does not parse untrusted ZIPs server-side with `exceljs` (exports only), which reduces practical exposure; uploads of XLSX are stored as attachments and served with safe headers.

---

## 4. Sensitive data exposure

- No secrets, API keys, or credentials are stored in tracked files (`.env.local` is git-ignored and was generated only for QA; `.env.example` contains names/comments only).
- Brevo API key is stored encrypted in DB (per `.env.example` and code inspection) and never returned to the browser; provider `none` in fresh QA DB.
- Compensation, payment proofs, and employee detail fields are restricted as tested above.
- Logs: API errors are logged server-side; delivery errors sanitized (`sanitizeError` redacts Bearer tokens).
- No Stripe/customer payment data exists in the product.

---

## 5. Password reset, invitation, and audit logging

- Reset/invitation/recovery links built from `APP_URL`/`VERCEL_URL` (not forwarded host headers) — `lib/app-origin.ts`; verified by `qa-security-audit`.
- Tokens stored hashed, single-use, expiry enforced.
- `audit_log` append-only trigger; `user_activity_log` append-only; earnings/payment audit tables append-only with DB triggers; suites confirm update/delete rejected.
- 25 files call audit recording helpers. Not every CRUD endpoint writes `audit_log` (e.g. some simple edits rely on module-specific history such as customer activity/time audits); acceptable but worth a full coverage review in remediation.

---

## 6. Security blockers

| ID | Blocker |
| --- | --- |
| BM-01 | Real Brevo key / mock endpoint absent; email webhook signature verification and provider diagnostics not executed end-to-end |
| BM-02 | No `BLOB_READ_WRITE_TOKEN`; private Blob access controls and upload failure behavior unverified against real Vercel Blob |
| BM-03 | No production/staging DB; production security settings, real users/roles, and backup/restore not verifiable |

---

## 7. Verdict

No exploitable authentication bypass, authorization escalation, SQL injection, CSRF bypass, or private-file exposure was found in the tested code and suites. The security posture is good for the features tested. Open items are VM-010 (dependency advisories), VM-016 (rate-limit coverage), VM-001 (legacy role lockout, an availability defect), and VM-002/VM-003/VM-004 (visibility/authorization edge cases). Real Blob and email verification remain blocked.
