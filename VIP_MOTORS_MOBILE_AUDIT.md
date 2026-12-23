# VIP Motors — Responsive and Mobile Audit (Baseline 2026-12-18)

Audit-only. No responsive styles were changed. Measurements came from a real Chromium session using programmatic overflow checks (document and body `scrollWidth` vs `innerWidth`, plus detection of visible elements extending past the viewport outside legitimate horizontal-scroll containers). Viewports set individually per width.

---

## 1. Viewport matrix tested

Requested widths: 320, 360, 375, 390, 414, 430, 768, 1024, 1440, 1920 px.

| Viewport group | Pages scanned | Result |
| --- | --- | --- |
| 320, 360, 375, 390, 414, 430 | `/dashboard`, `/vehicles`, `/customers`, `/timesheet`, `/expenses`, `/weekly-summary` (6 pages × 6 widths = 36 loads) | **No horizontal overflow** |
| 320, 390 | 31 further pages: `/contacts`, `/dealers`, `/title-records`, `/transfers`, `/transfers/new`, `/title-deadlines`, `/bmv-documents`, `/bmv-documents/workflows`, `/bmv-documents/library`, `/bmv-documents/templates`, `/bmv-documents/states`, `/vehicles/new`, `/vehicles/import`, `/expenses/new`, `/earnings`, `/earnings/submissions`, `/earnings/settings`, `/earnings/history`, `/weekly-summary/reports`, `/insurance`, `/settings/admin/users`, `/settings/admin`, `/settings/locations`, `/settings/bmv-locations`, `/settings/tag-rules`, `/settings/recently-deleted`, `/account/security`, `/admin/security`, `/admin/email`, `/settings/admin/system-health`, `/settings/admin/insurance` (62 loads) | **No horizontal overflow** |
| 768, 1024, 1280, 1440, 1920 | `/dashboard`, `/vehicles`, `/customers`, `/settings/admin/users`, `/earnings/submissions`, `/weekly-summary`, `/timesheet`, `/insurance`, `/bmv-documents`, `/settings/locations` (50 loads) | **1 failure:** `/settings/admin/users` overflows at 768 (+369 px), 1024 (+369 px), 1280 (+113 px); clean at 1440/1920 |

Totals: **148 responsive loads**, 1 page/width-set defect (VM-007).

Screenshots: `artifacts/audit-evidence/mobile/login_390.png`, `dashboard_390.png`, `customer_modal_390.png`, `customer_detail_390.png`, `users_390.png`, `users_768.png`, `users_1024.png`.

---

## 2. Functional mobile checks (real browser, 390×844)

| Check | Result | Evidence |
| --- | --- | --- |
| Login page renders at 390 | PASS | logo/heading/form fit; screenshot `login_390.png` |
| Sign in as Master Admin | PASS | redirects to `/dashboard` |
| Bottom navigation | PASS | 5 fixed controls: Dashboard, Vehicles, Customers, Time Clock, More — each 75×60 px (touch-friendly) at the bottom edge; no overlap with content |
| Mobile header | PASS | logo/title, refresh button, avatar, dealership selector fit within 390 |
| Dashboard at 390 | PASS | stacks to single column; figures/cards readable; no horizontal scroll (scrollWidth 375 ≤ 390) |
| Customers page at 390 | PASS | filters reflow; customer rows become mobile cards (“Open customer”) |
| Add Customer modal at 390 | PASS | dialog fits width, scrolls internally, fields usable, location dropdown overlay readable; submitted successfully |
| Customer detail page at 390 | PASS | renders with edit/archive/action buttons; no 404 |
| Users & Permissions at 390 | PASS | switches to card list; search/status/add button fit; screenshot `users_390.png` |
| More menu open (sidebar drawer) | Not completed | Attempted during a timed browser call; drawer not captured. Structure exists in `AppShell` and is referenced by completion-pass checks, but was not independently verified visually here (mark NOT TESTED for the drawer interaction) |

---

## 3. Findings

| ID | Severity | Finding | Root cause / fix direction |
| --- | --- | --- | --- |
| VM-007 | MEDIUM | `/settings/admin/users` horizontal page overflow at 768 (+369 px), 1024 (+369 px), 1280 (+113 px). Table content (Role/Status/Actions) cut off; toolbar pushed off-screen. 1440 and 320–430 are fine. | Desktop table (`min-w-[1120px]`) inside `overflow-x-auto` activates at `md`; ancestors lack `min-w-0`. Constrain wrapper / switch to card list below `lg`. |

No clipped controls, overlapping content, or unintended horizontal page scrolling were found on any other tested page at any width. No page needed page-level horizontal scrolling except the one above. Modal at 390 scrolls correctly and does not exceed the viewport.

---

## 4. Limitations (not tested)

- Real touch devices and gesture interactions (swipe, pinch, pull-to-refresh, on-screen keyboard behaviour).
- iOS/Android HEIC camera capture upload flow in a mobile browser.
- 1024/768 interactive use beyond layout/overflow (dropdowns, modals, sticky columns on tablet).
- Screen-reader and keyboard focus order on mobile.
- Landscape orientation and zoomed text (200%).
- Performance on low-end mobile hardware.

These require the device/browser sweep listed as blocker BM-04.
