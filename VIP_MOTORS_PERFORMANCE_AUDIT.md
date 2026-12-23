# VIP Motors — Performance and Reliability Audit (Baseline 2026-12-18)

Audit-only. No tuning applied. Measurements taken on the isolated QA stack: production build (`next start`) on `127.0.0.1:3001` and local PostgreSQL 19 (port 55432), warm requests via Keep-Alive from Node `fetch`, dataset small (tens of records). These numbers show relative application overhead only; they are **not** production capacity results.

---

## 1. Measured response times (warm, 3 consecutive requests each)

| Page (HTML) | Times (ms) |
| --- | --- |
| `/dashboard` | 53, 38, 32 |
| `/vehicles` | 30, 30, 25 |
| `/customers` | 26, 19, 18 |
| `/transfers` | 56, 15, 13 |
| `/timesheet` | 12, 11, 11 |
| `/expenses` | 19, 14, 15 |
| `/earnings` | 57, 58, 56 |
| `/weekly-summary` | 31, 28, 28 |
| `/settings/admin/users` | 16, 14, 16 |
| `/bmv-documents` | 17, 25, 30 |

| API endpoint | Times (ms) |
| --- | --- |
| `/api/vehicles?pageSize=25` | 9, 7, 7 |
| `/api/customers?limit=200` | 6, 6, 7 |
| `/api/dashboard` | 8, 3, 4 (route not present; fast 404/empty response) |
| `/api/earnings` | 46, 38, 38 |
| `/api/timesheet` | 10, 6, 6 |
| `/api/transfers` | 6, 9, 7 |
| `/api/bmv-locations` | 4, 5, 5 |
| `/api/title-operations/dashboard` | 5, 5, 5 |
| `POST /api/vin/decode` (live NHTSA) | 15 (200, cached-like response) |

Observations: all warm responses are well under 100 ms locally. `/earnings` and `/api/earnings` are the slowest (38–58 ms) — consistent with multiple aggregate queries and a heavier client bundle (~payment/earnings panels). Build output showed First Load JS around 103–154 kB depending on page (e.g. `/vehicles/[id]` 154 kB, `/earnings` heavier). No page exceeded 160 kB first-load in the build summary.

---

## 2. Database and query efficiency (inspection)

- Single `pg.Pool` (max 5, idle 30 s, connect timeout 10 s) shared per server process; global singleton avoids pool churn across hot reloads.
- Indexes exist for primary lookups and many filter columns added across migrations (dealership location ids on vehicles/customers/transfers/expenses/title transactions, title transaction vehicle ids, user_locations, rate-limit key, attachments entity/type, etc.). Unique constraints/indexes on VIN, contact email/phone-related duplicates, title submissions keys, payment allocations partial unique indexes.
- List queries use parameterised SQL; customers list uses correlated subqueries for vehicle/open-title counts; vehicles list uses a `LEFT JOIN LATERAL` for latest submission and `EXISTS` subqueries for search. These are acceptable at current scale but should be reviewed with `EXPLAIN` and realistic row counts before production growth; no query timing/plan capture was performed (no production-size data).
- Sorting uses allow-listed column expressions; pagination on vehicles and expenses; customers API caps at 500 rows (page UI uses limit 500, no visible pager) — at higher customer counts this is a scalability limitation, not a current failure.
- Migrations are additive and transactional (`scripts/migrate.mjs` wraps each file in BEGIN/COMMIT); startup does not run migrations (`vercel-build` runs `migrate && next build`).
- No N+1 loops found in the hot list paths inspected (list queries are single set-based queries; profile pages use `Promise.all` of a handful of queries). `getCustomerProfile` runs seven parallel queries plus attachments/activities — reasonable.

---

## 3. Caching and revalidation

- Pages are `force-dynamic` server components; data is read per request (no stale page cache). After mutations, client components call `router.refresh()` and `router.push`; a shared `RefreshButton` triggers router refresh without discarding page state/filters.
- VIN decode uses an in-memory per-instance cache (fine for single-instance; on serverless, each instance warms separately).
- No CDN cache for user data (correct for private data); static assets and PWA icons are served normally.
- `Cache-Control` on private file responses is `private, no-store` (verified in file-header checks and suite assertions).

---

## 4. Reliability and error handling

| Area | Result | Evidence / notes |
| --- | --- | --- |
| Failed operations creating partial records | PASS in suites | Transactions wrap multi-step writes; `qa-bulk-actions` confirms rollback on mixed-batch failure; duplicate VIN/customer checks reject before insert |
| Email notification failure not rolling back DB writes | PASS (code + local behavior) | No email send inside domain transactions; delivery failures logged/mirrored; provider `none` in QA still allowed user creation/invitations with links |
| Upload failures | PASS for validation (401/400/403 paths) and local write; Blob failure path **NOT TESTED** (BM-02) | `qa-platform-completion`, `qa-security-audit` (access-path failures only) |
| Large file handling | Code limit 25 MB (attachment), receipts subset; 25 MB boundary upload **NOT TESTED** live | Code inspection `lib/attachments.ts`, `lib/constants.ts` |
| Loading states | Present on forms/buttons (“Saving…”, “Clocking in…”, refresh) | UI inspection; not all buttons verified |
| Error states | API returns safe JSON + field errors; UI displays banners and field errors | Code inspection; browser saw no console errors |
| Double-click submission | Buttons disabled while `saving`/`busy` in inspected forms (`CustomerForm`, `QuickClock`, etc.); not systematically tested under latency | Code inspection only |
| Network interruption | **NOT TESTED** | No simulated offline/interrupted requests |
| Concurrent edits | Row locks on selected flows (`FOR UPDATE` in customers/deals/vehicles/earnings); not stress-tested across all modules | Code inspection only |
| Rate-limit store failure | Fails closed with 503 by design (`lib/api.ts`) | Code inspection; not fault-injected |
| VIN/NHTSA failure | Returns controlled notice; fields remain editable; live decode succeeded 200; malformed VIN rejected 400 in suite | `qa-security-audit`, live probe |
| Server errors visibility | 5xx recorded in system-health API errors; `/api/admin/system-health` 200 | Code inspection + probe |

---

## 5. Scalability risks / recommendations (not implemented)

1. **Customer list 500-row cap with no pagination** — add server pagination like vehicles/expenses before customer volume grows.
2. **Pool size 5** — fine for low concurrency but a bottleneck under concurrent serverless instances against a pooled Neon connection; confirm pooler limits.
3. **Search `ILIKE '%term%'` patterns across several columns/tables** — acceptable small scale; consider trigram/GIN indexes for vehicles/customers if search slows with data growth.
4. **Slowest interactive pages `/earnings`** — consider lighter initial query or delayed loading for reconciliation panels.
5. **No statement/lock timeouts** — set `statement_timeout`/`lock_timeout` at the pool or role level to avoid long-held locks.
6. **In-memory VIN cache** — per-instance only; optional persistent cache if decode volume grows.

---

## 6. Blockers and untested areas

- No load/concurrency/soak testing, no production-size query plans or EXPLAIN timings (no production data — BM-03).
- Vercel Blob upload/download performance and failure recovery (BM-02).
- Real email queue/cron performance and retry behaviour (BM-01).
- Network interruption, double-submit under latency, concurrent edit conflicts, 25 MB upload boundary.
