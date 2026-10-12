# UI premium restructure — preview record (2026-10-12)

| Item | Value |
|---|---|
| Branch | `feature/ui-premium-restructure` (from `main` `b13e91d`) |
| Preview SHA | `fecbf06` |
| Preview | https://ui-preview.finance-psu-guide.pages.dev (deployment `bb8e3a8e`; earlier `3a86635b` = `2c59ef5`, superseded) |
| cms-dev | untouched: still help-chat `21aada8` (`67e815e4`) |
| Production | untouched: `eea5caa1` = `b13e91d` |
| Deploy procedure | `serverless/scripts/deploy-cms-dev.sh` unchanged except `--branch ui-preview` (branch guard, clean tree, preview secrets, vitest, SQL, script tests, build) |

Approved items implemented: A1 (softer home artwork), A2 (admin tabs on brand blue + scrollable on phones),
A3 (one presentational line in `admin/app.js`: keep the active tab in view; the analytics toolbar/table needed CSS only),
A4 (course detail two-column layout in `learn.js`, same panels and content).

## Verification on `fecbf06`

- Local gate 22/22 (`gate-ui-logs-final`): vitest 859/859, script tests, live dev guard, migration dry-run (none
  pending), build + `build-pages --check`, build left tree clean, 12/12 UI-mock browser suites, SQL 378 OK, Django
  ops-config 38 OK. Earlier attempts on `2c59ef5`: attempt 1 red (3 suites: Windows Store `python` stub on PATH and
  timing; all three green on immediate rerun), attempt 2 overlapped by a stopped run (discarded), attempt 3 22/22.
- Hosted preview: 6 pages × 7 widths (320/360/375/390/768/1024/1440) = 42 checks, horizontal overflow 0.
- UI mock (signed-in student + owner): 7 pages × 7 widths, overflow 0, `site.css` loaded, active admin tab in view on
  phones; 320/360 small buttons never clipped; keyboard: first 12 focus stops on login and admin all show the focus ring;
  0 script errors (the only console errors seen anywhere are Cloudflare's injected analytics beacon, blocked by CSP).
- Diff guard: no new colour values, no font, logo, copy, route, API, schema, auth, payment, analytics-logic, help-chat
  or CSP change.

## Notes for review

- The preview build has analytics collection ON (same as cms-dev), so the opt-in banner shows; production keeps it off.
- Neon Auth accepts sign-in only from the cms-dev origin, so signed-in pages cannot be used on `ui-preview`; they are
  shown from the UI mock in `screenshots/mock-*.png`.
- Screenshots: `screenshots/sheet-preview-1440.png`, `sheet-preview-390.png`, per-page `preview-*.png`;
  before: `before-prod-home-1440-sheet.png`, `before-mock-admin-1440-analytics.png`.
