# VIP Motors — Visual Design Audit (Baseline 2026-12-18)

Audit-only. No styling or layout changes were made. Reviewed in a real Chromium session as Master Admin against the isolated QA stack. Screenshots are stored in `artifacts/audit-evidence/desktop/` (39 pages at 1440×900, some at 1280/1024) and `artifacts/audit-evidence/mobile/` (390 px and tablet widths). No production data is shown.

Branding direction (VIP Motors gold/black/cream, logo, serif accents, “TITLE TRACKER” lockup) was preserved and is consistent across the shell.

---

## 1. Pages captured

Desktop (1440/1280): `/dashboard`, `/vehicles`, `/vehicles/new`, `/vehicles/import`, `/customers`, `/contacts`, `/dealers`, `/title-records`, `/transfers`, `/transfers/new`, `/title-deadlines`, `/bmv-documents`, `/bmv-documents/workflows`, `/bmv-documents/library`, `/bmv-documents/templates`, `/bmv-documents/states`, `/timesheet`, `/expenses`, `/expenses/new`, `/earnings`, `/earnings/submissions`, `/earnings/settings`, `/earnings/history`, `/weekly-summary`, `/weekly-summary/reports`, `/insurance`, `/settings/admin/users`, `/settings/admin`, `/settings/locations`, `/settings/bmv-locations`, `/settings/tag-rules`, `/settings/recently-deleted`, `/settings/account`, `/account/security`, `/admin/security`, `/admin/email`, `/settings/admin/system-health`, `/settings/admin/insurance`.

Mobile/tablet captures: `login_390.png`, `dashboard_390.png`, `customer_modal_390.png`, `customer_detail_390.png`, `users_390.png`, `users_768.png`, `users_1024.png`.

Dynamic records: created a QA customer through the real UI at 390 px (`QaUi Buyer661515`, CUS-001034) and opened its profile; no vehicle/customer detail pages for every module were captured (blocker BM-04 / limited time).

---

## 2. Overall observations

- **Branding and shell:** consistent. Desktop sidebar uses the VIP Motors logo, sectioned navigation with collapsible groups, global dealership selector, prominent gold “Refresh” control, user chip, and footer “VIP Motors · Internal use only”. Mobile header condenses to logo/title, refresh icon, avatar and dealership selector.
- **Typography and spacing:** consistent card system (`card`, rounded corners, light borders), gold primary buttons, secondary outline buttons, consistent labels. Headings and tables are legible; data density on lists is appropriate.
- **Dashboard:** clear hierarchy: quick actions row, “My work today” with Urgent/Awaiting Action/Follow-ups/Exceptions summary boxes, Time Clock card, My Earnings card, deadline summary, recent activity. The dashboard at 1440 shows all controls without crowding; the sidebar has an internal scrollbar so lower items (Dealers, Administration) are reachable.
- **Tables:** Customers, Vehicles and lists align columns, show badges and row links; empty states are present (“No title earnings yet…”).
- **Forms/modals:** Add Customer modal fits 390 px, scrolls within the viewport, has clear field labels, required location selector hint, and a full-width primary action. Custom dropdowns open as overlays with readable options and proper stacking.
- **Loading/success/error states:** success/error banners use colour + text; loading buttons show “Saving…”, “Clocking in…”. Not every async state was visually exercised.
- **Accessibility basics:** focusable native buttons/links, 44 px+ primary controls, `aria-label`s on icon buttons, dialog `role="dialog" aria-modal="true"`. Full keyboard/screen-reader/contrast tooling audit was not run (BM-04).

---

## 3. Findings

| ID | Severity | Location | Finding |
| --- | --- | --- | --- |
| VM-007 | MEDIUM | `/settings/admin/users` | At 768/1024/1280 px the employee table forces horizontal page scroll (369 px at 768/1024; 113 px at 1280). Right columns (Role, Account Status, Last Login, actions) are clipped outside the visible frame and the toolbar is pushed beyond the viewport. Root cause: `table.min-w-[1120px]` inside an `overflow-x-auto` wrapper whose flex/grid ancestors lack `min-w-0`, plus the desktop table switching on at `md` while it cannot fit there. Mobile card layout at 390 px is good. |
| VM-012 | LOW | Dashboard deadline summary | Summary line uses “Waiting on customer: N” while deadline cards use “Waiting on Customer”; “Missing Tag Expiration” appears only on cards where target date is missing, not in the summary card. Inconsistent capitalisation/wording across views. |
| VM-013 | LOW | Time clock controls | Button reads “Clock In”/“Clock Out” (mixed case) while other headings use uppercase tracking; QA asserts `CLOCK IN`. Visual inconsistency only. |
| VM-015 | LOW | Settings/Administration | Two user-mangement surfaces (`/settings/admin` older Users manager vs `/settings/admin/users` console) and duplicate admin routes (email at `/admin/email` and `/settings/admin/email`; system health and insurance under `/settings/admin/*`) create inconsistent navigation paths. |
| — | Observation | Dashboard “Restore Default Layout” | Appears grey/disabled-looking on first load; unclear when it becomes active. Low priority; not confirmed as broken. |
| — | Observation | Sidebar scrolling at 768–1024 | Sidebar is fixed and scrolls internally; bottom “Administration” group is below the fold at 900 px height. Acceptable but should be checked during the accessibility sweep. |

No clipped text, overlapping controls, broken images, or missing branding assets were found on the 39 desktop pages. No console errors were captured on page loads. The Users & Permissions overflow is the only confirmed visual defect.

---

## 4. Recommended visual corrections (not applied)

1. Constrain `/settings/admin/users` table wrapper (add `min-w-0` to parents; use card list below `lg` or keep table scroll inside the card) — VM-007.
2. Align deadline wording and make “Missing Tag Expiration” visible where relevant — VM-012.
3. Standardise capitalisation/test hooks for clock controls — VM-013.
4. Consolidate duplicate admin routes after owner sign-off — VM-015.

## 5. Not verified visually

- Every dynamic detail page (vehicle workspace tabs, customer profile sections below the fold, transfer detail, expense detail, BMV workflow detail, insurance workspace).
- Hover/focus/active/disabled states and modal focus trapping.
- Error/toast states, empty states for every list, pagination controls on large datasets.
- Dark mode is not implemented/offered and was not evaluated.
- Colour-contrast ratios were not measured with a tool; visual inspection suggests adequate contrast for body text, but muted slate micro-labels on light backgrounds should be checked formally.
