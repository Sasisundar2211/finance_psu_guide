> Scope amendment, 9 November 2026: all score-tracking commitments below are withdrawn permanently. The current section heading is “Study Chapter by Chapter.” Historical brief text is retained only as provenance.

# Six-section homepage revision — D57 integration checkpoint

Worktree: `/Users/taylor/Desktop/finance-psu-handover/homepage-six-sections-d57`
Branch: `integration/homepage-six-sections-d57`
D57 public Git source commit: `c7f57661482866517ab88d1f7bb5b93f5da1c48c`.
Current/rollback deployment: `6b050677-912a-4ad0-9ae0-ace91101f65f`.
Razorpay LIVE remains disabled. No deployment, migration or production CMS write is authorized.

## Source and scope

Created directly from verified accepted D57. Ported only six reviewed homepage runtime/build files and three supporting tests from Option B `4052bc9c16a7d0dd19eb365fb5c610e103f1885e`, then revised them for the newer six-section brief. No merge/cherry-pick conflicts. The previous branch/worktrees remain unchanged.

Preserved D60 image-led hero, blue/white palette, gold CTAs, Poppins, theme persistence, safe textContent CMS rendering, nine existing text keys and 40-character limits. Hero tags form the supporting sentence; feature1–4 are the four benefits. The new `psu.heroText.sixSections` cache avoids replaying older copy. Homepage-only shell rendering retains other routes in the footer without modifying account pages/shared partials.

All six D57 files are byte-identical to accepted production. Authentication, Google/email flows, directory APIs/UI, payment processing, entitlements, Worker code, migrations, security configuration, shared partials, workflow configuration and dependency manifests are unchanged. D59 reconciliation/migration are absent. Evidence: `evidence/regression-provenance.json`.

## Copy and claims

The exact final copy, qualifiers, section order and CTA destinations are in `COPY.md`.

Public `/api/catalog` and `/api/courses` currently expose only the AAI bundle: 26 MCQ PDFs, freeForRegistered=true, no plans, no published mocks, interactive questions, notes or previous papers. No inventory number is hard-coded in marketing. `/api/home` has no overrides/announcements. Read-only operator query also returned zero price plans. Evidence: `evidence/public-claims.json`.

Selected accounting, costing, financial management, Income Tax, audit and business-law topics are supported by published titles. Dedicated Corporate Accounting/full tax coverage is not claimed. General Aptitude is explicitly proposed syllabus areas, not included resources or an official verified syllabus. No package claims are made for other PSUs. Promotional module artwork implying unsupported PSU packages/current products is hidden; CMS image replacement targets remain usable and no assets were deleted. Approved hero imagery remains visible.

WhatsApp `+91 9010397696` is the client-approved number recorded in accepted `serverless/test/site-content.test.js` (client instruction dated2026-10-06), and already used in accepted navigation/footer. No mentor availability/response-time promise is added. No notes, mind maps, papers, paid package, interactive feedback or scoring is advertised as currently included.

## Verification

- Full local JavaScript suite after production-config generation: **1,104 PASS,0 FAIL**,36 files,exit0. Includes homepage regression,CMS/API and navigation contracts. Counts can differ in a clean unbuilt tree because tests enumerate generated files; no fixed count is a release gate.
- Chrome responsive/accessibility matrix: **130 PASS,0 FAIL**,exit0. Widths320,375,768,1440,1920;light/dark;keyboard skip/menu/focus/touch targets;CTA routes;images;no overflow;normal/reduced motion;max-length CMS text;AX names.
- Ten axe WCAG2.2 AA scans: **zero violations**. Axe contrast incompletes for pseudo elements, gradients and imagery received computed contrast review. No full manual screen-reader certification or real-device acceptance is claimed.
- Owner CMS real local UI with mocked APIs: **16 PASS,0 FAIL**,exit0. Hero save/reset and labels/limits,card text/status,public rendering,fixed links,D57 Verified phones request/empty state,no JS exceptions. No production writes; this is not hosted persistence or live authentication acceptance.
- New release-guard offline checks: **8 PASS,0 FAIL**. Includes fixed-count regression (both1101/1102 pass), test failures, unhandled/global errors, nonzero exit, missing/empty results, protected paths, renamed/deleted files and edited HEAD rejection.
- Production public-config build/generated-page check:PASS. Full fresh-install audit/test/build runs again in preflight.
- Fresh exact-SHA CI and guarded preflight execute after this source is committed. Logs/status live outside the source tree at `~/Desktop/finance-psu-handover/tools/homepage-six-sections-release/` so saving gate evidence cannot invalidate the tested SHA. Final report gives actual CI/guard results.
- Free AAI regression: CI SQL suite includes unchanged `serverless/db/tests/test_0023_free_course_access.py` and D57 directory tests on throwaway PostgreSQL18. No production database test writes.

Screenshots: `evidence/1440-light.png`, `1440-dark.png`, `375-light.png`, `375-dark.png`.

## Guarded release

`release.py` is a new wrapper for this revision. Historical failed Option B guard is unchanged. The corrected guard uses Vitest JSON success/zero failures plus process exit code, rejecting unhandled errors, rather than counting an exact number of passes. Offline tests prove the correction without weakening security gates.

It retains exact source/clean-tree/path/no-deletion checks,D57 byte preservation,D59 exclusion,exact-SHA successful CI,current Cloudflare fullSHA/deployment/LIVE-off,read-only23/0 ledger,required secret names,zero plans,fresh isolated npmci from unchanged lockfile,production audit,full tests,production config/CSP/cache/analytics/OTP/palette/hero/CMS checks and browser/CMS evidence. It never invokes migration or writes production in default mode.

From this worktree (substitute final full SHA from report):

```sh
python3 -B tasks/homepage-six-sections/release.py --candidate FULL_SHA
```

This checks/builds only. Only after separate owner approval:

```sh
python3 -B tasks/homepage-six-sections/release.py --candidate FULL_SHA --deploy
```

The deployment path requires the exact phrase `DEPLOY HOMEPAGE FULL_SHA TO PRODUCTION`, then rechecks production,HEAD/clean tree and built-public-byte fingerprint. Changed production refuses release. No deployment was performed in this task.

After an authorized release, independently verify exact Cloudflare source/deployment and served bytes,headline/CTA/public availability,headers and anonymous protected-content rejection,unchanged ledger,owner phone directory/CMS and owner-run Google/email/student AAI reader checks on desktop/mobile. Roll back the application by promoting the D57 deployment above; no schema rollback is part of a homepage release.

## Changes

Implementation/test files:
- `serverless/public/index.html`
- `serverless/public/static/css/site.css`
- `serverless/public/static/js/home-content.js`
- `serverless/public/admin/model.js` (homepage defaults/order only)
- `serverless/public/admin/ui/homepage.js` (homepage labels only)
- `serverless/scripts/build-pages.mjs` (homepage-only shell)
- `serverless/test/home-content.test.js`
- `serverless/test/site-content.test.js`
- `serverless/test/shell.test.js`
- `serverless/test/admin-model.test.js`
- `tasks/lessons.md`
- `tasks/homepage-six-sections/` — plan,copy,report,browser/CMS tests,guard/self-tests and evidence.

The complete exact manifest is `git diff --name-only c7f57661482866517ab88d1f7bb5b93f5da1c48c HEAD` and is saved beside final external release evidence.

## Outstanding approval and limits

Owner authorization is required for deployment. No production sign-in,hosted CMS persistence,real-device or post-deployment acceptance is claimed. Local browser APIs are stubbed; actual source/API/SQL contracts are tested separately. No new dependencies,source-file deletion,schema change,security-policy change or production mutation was made.

## D61 integration (2026-11-07)

Branch `release/homepage-six-sections-d61`, created from production D61 `a1226ce0f67a3296d16d9c6737742e0bf4051e9b`
(deployment `b55a584f-856c-4353-89bc-dec59160815f`). Commit `8ee9b94` cherry-picked with no conflicts and no file overlap with
D61. All 11 files that D57 and D61 added since D60 are byte-identical; D59 and migration 0025 are absent.
`release.py` is repinned: `BASE` = D61, `ROLLBACK` = `b55a584f-856c-4353-89bc-dec59160815f`, and the preservation gate now
covers every D57 **and** D61 addition. Its other gates are unchanged.
Re-run on the D61-based production build: unit suite 1112 PASS / 0 FAIL; `browser-check.mjs` 130 PASS / 0 FAIL;
`cms-browser-check.mjs` 16 PASS / 0 FAIL (local, APIs stubbed). Rollback: promote `b55a584f-856c-4353-89bc-dec59160815f`.

## Client copy revision (2026-11-07)

H1 "Pass Your PSU Finance Exam Faster."; CTAs "Try Free AAI Question Sets" / "See All Courses"; section headings as briefed,
with these factual adjustments (checked against production `/api/courses`, `/api/catalog`, `/api/mock-tests` the same day:
26 MCQ PDFs only; 0 notes, papers, practice questions, mocks; no price plans):
- Section 3 heading "Study Chapter by Chapter. Score Tracking Is Coming Soon." (score tracking does not exist yet).
- Section 4 heading "Subjects in Our Chapter-Wise MCQ E-Book" ("Every Subject Covered" is not true: no dedicated
  Corporate Accounting, no General Aptitude); both marked planned.
- Section 5 splits "Available now" from "Coming soon" (notes, mind maps, previous-year papers, timed scoring; open-circle
  markers, not ticks); CTA "View Available Courses" because no prices are configured.
- Section 6: no "30 seconds" claim; Mock Tests link labelled "(Coming Soon)" (the page exists, no mocks are published).
Re-run: unit 1113 PASS / 0 FAIL; browser 134 PASS / 0 FAIL (4 new CTA/qualifier checks); CMS 16 PASS / 0 FAIL.
