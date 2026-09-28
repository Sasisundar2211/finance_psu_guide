# Hosted JPEG 2000 / JBIG2 reader test — cms-dev preview (S1–S3)

Client directive 2026-09-28 ~19:00 IST ("APPROVED NEXT DEVELOPMENT STAGE", items 1–3).
Scope: `cms-dev` preview alias, Neon `phase9-development`, R2 `finance-psu-content-dev`. Production, main
domain, DNS, payments, client material: untouched.

## S1 — deployment (19:07:20–19:07:36 IST)

| Item | Value |
|---|---|
| Commit deployed | `cc5ccf0` (contains the fix `306e98b`; later commits are docs only) |
| Deployment | **`790f00ca-84bb-4c5b-b4d1-505c2a748387`**, `https://790f00ca.finance-psu-guide.pages.dev`, branch/alias `cms-dev` (Preview) |
| Known-good rollback target (kept, not deleted) | **`94334018-a047-4c84-967f-86485446e5a9`**, commit `e4fc36a` |
| Build | `npm run build` with `PUBLIC_NEON_DATA_API_URL` = `phase9-development` Data API (endpoint `ep-twilight-voice-b3jjivst`, confirmed by `neon_dev.py verify`); "pages rendered (0 updated)", tree clean |
| Checks after deploy | alias `reader.js` SHA-256 = local (`7de372a8…`); vendored `wasm/jbig2.wasm` SHA-256 = local; CSP identical, no `wasm-unsafe-eval`; `/library/read/` 200; anonymous `/api/assets/readable` 401 |
| Other deployments | `phase9-dev` `e6485a25` untouched; production deployments: none |

Rollback (≈1 min, rehearsed 2026-09-28 in `../rehearsal-2026-09-28/`): export the known-good commit and redeploy
it to the same alias, then re-check a changed file (the alias can lag a few seconds):

```bash
git -C D:/financepsuguide-9b archive e4fc36a serverless | tar -x -C <tmp>   # or check out e4fc36a in a worktree
cd <tmp>/serverless && npm ci && PUBLIC_NEON_DATA_API_URL=<phase9-development Data API URL> npm run build
npx wrangler pages deploy public --project-name finance-psu-guide --branch cms-dev --commit-hash e4fc36a
curl -s https://cms-dev.finance-psu-guide.pages.dev/static/js/reader.js | sha256sum   # must equal e4fc36a's file
```

No database change is part of S1, so no database rollback is needed.

## S2 — temporary owner grant and synthetic material

| Item | Value |
|---|---|
| Run id | `4udkqb` |
| Accounts | `psu-cms-owner-4udkqb@example.com`, `psu-cms-student-4udkqb@example.com` — signed up through the real `/accounts/signup/` page (19:11); verification **simulated** (`emailVerified=true`, exact two addresses only) |
| Owner grant | 19:12:03 IST, `neon_dev.py grant-owner`; `cms.owners.granted_by` = "Client (project owner) in chat 2026-09-28 19:03 IST: APPROVED NEXT DEVELOPMENT STAGE item 2; temporary, run 4udkqb" |
| Fixtures | `serverless/test/fixtures/pdf-compat/synthetic-jpeg2000.pdf` (SHA-256 `6b9ea4e5…af19`, JPXDecode) and `synthetic-jbig2.pdf` (`3d857205…ffc3`, JBIG2Decode); every page reads "SYNTHETIC TEST DOCUMENT - NOT CLIENT CONTENT" |
| Content | course "SYNTHETIC TEST course 4udkqb (JPX/JBIG2)", subject/chapter "SYNTHETIC … 4udkqb", assets `6e0c6232…` (JPEG 2000, MCQ) and `4243312e…` (JBIG2, Summary), rights "owned — synthetic fixture", policy `entitled` |
| Student access | `neon_dev.py grant-entitlement` (dev-grant) 19:16:11 |
| Baseline before the run | owners 0, CMS content rows 0, audit 18, auth users 3, sessions 2 |

## S3 — results (19:13–19:17 and, after a session interruption, 22:47–22:55 IST)

Browser: gstack browse (headless Chromium), separate browser instances for owner, student (A) and the
student's second device (B). Ink = share of non-white canvas pixels (blank render = 0.00 %; local harness
expectation JPEG 2000 15.78 %, JBIG2 15.74 %).

| # | Test | Expected | Actual | Evidence |
|---|---|---|---|---|
| T1 | Owner private preview, JPEG 2000 | renders | Page 1/1, ink **15.78 %**, no error box | `J03` |
| T2 | Student, entitled, JPEG 2000, 1280 px | renders | ink **15.78 %**, exactly **1** `/api/` request (`/api/assets/<id>/pdf` 200, 68 881 B), no overflow | `J08-student-jpx-1280x900` |
| T3 | Student, entitled, JBIG2, 1280 px | renders | ink **15.74 %**, 1 API request | `J08-student-jbig2-1280x900` |
| T4 | Both at 375 × 812 | renders, no horizontal scroll | JPEG 2000 16.24 %, JBIG2 16.21 %; canvas 325 px; `scrollWidth = 375` | `J08-*-375x812` |
| T5 | Decoder errors | none | 0 × "Unable to decode image". One expected warning per open: PDF.js tried WebAssembly, the CSP refused it (`'unsafe-eval'` not allowed), the JS fallback decoder rendered | console |
| T6 | Download control | absent | no Download button, no `<a download>`, no `blob:` link, no iframe/embed/object | probe |
| T7 | Print | normal browser print | Print enabled after load; one click → exactly one `window.print()` call; print-media output shows the rendered page with nav/toolbar hidden | `J09-print-output-jpx.pdf`, `J09-print-page1/2.png` |
| T8 | Anonymous reader URL | refused | redirected to `/accounts/login/` | `J05` |
| T9 | Anonymous API: PDF, owner preview, readable list | 401 | 401 ×3 | curl |
| T10 | Student before entitlement: library | no open action | "Course access required" for both | `J06` |
| T11 | Student before entitlement: reader URL | refused | "This document isn't available to your account…" (no canvas render) | `J07` |
| T12 | Student → owner API (catalog, preview, unpublish) | 403 | 403 ×3; PDF route 404 before entitlement | js |
| T13 | Owner unpublishes JBIG2 (22:53:36) | student loses access | library shows "Summary · Coming soon"; reader refused; direct API **404**; JPEG 2000 still readable | `J10`, `J11`, `J12` |
| T14 | Single session: same student signs in on browser B while A is open | A loses access on next protected request | DB: **1** live session for the student; A → `/accounts/login/?error=session_conflict`, "You were signed out because your account was signed in on another device."; B renders the document (15.78 %) | `J13`, `J14` |
| T15 | Owner grant revoked (22:56:32) | owner API refused | `/api/admin/catalog` → **403** for the former owner session | js |

**All 15 PASS.**

### Finding (new, not fixed — outside the approved scope)

- **P5 — print wastes one sheet.** Print media keeps the "Study material" heading; the page image does not fit
  under it and moves to sheet 2, leaving sheet 1 almost blank (`J09-print-page1.png`). Fix proposal: hide the
  reader heading in `@media print` (or size the printed canvas to the page). Needs approval.

### Disclosures

- The working session was interrupted between 19:17 and 22:45 IST. The temporary owner grant, the two
  accounts and the published synthetic content therefore stayed live for ~3.5 h longer than intended
  (dev only, `@example.com` accounts, synthetic content, `entitled` policy — never public).
- An early scripted signup attempt used wrong field selectors; the page refused it client-side ("The two
  passwords do not match"); no account was created (verified: user count unchanged).

## Cleanup (22:56–22:59 IST)

| Step | Result |
|---|---|
| `neon_dev.py revoke-owner` | "owner rows removed: 1"; owner API 403 |
| Delete run rows (dry-run in a rolled-back transaction first, exact email match, titles must contain "SYNTHETIC") | course_assets 2, entitlements 1, assets 2, chapters 1, subjects 1, courses 1, users 2 (sessions/profiles cascade) |
| After | owners 0, CMS content 0, auth users 3, sessions 2 = baseline; `cms.audit` kept (18 → 30 rows, the run's trail) |
| R2 `finance-psu-content-dev` | both `dev/assets/<id>.pdf` deleted; `get` → "The specified key does not exist." |
| Public `/api/catalog` | `[]` |
| Local | password file deleted; browser instances stopped |
