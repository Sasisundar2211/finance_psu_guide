# Finance PSU Guide — client checklist — 2026-10-10

Production: **https://financepsuguide.com** = `b13e91d810272da38f068e43e1812c44ac8cbd36` (tag `finance-psu-production-rc7`),
Cloudflare Pages deployment `eea5caa1`; rollback target `e53f4249` (RC6.2). Evidence:
`tasks/evidence/production-safe-mode-2026-10-10/` (production) and `tasks/evidence/final-gate-safe-mode-2026-10-10/` (gate).

Statuses: **PASS** (verified) · **DISABLED PENDING CLIENT APPROVAL** (built and tested, switched off on purpose) ·
**PENDING EXTERNAL ACCEPTANCE** · **PENDING LOAD TEST** · **PENDING** (not built yet).

## Live and verified

| Item | Status | Evidence / note |
|---|---|---|
| Public website (home, courses, course detail, blog, library, policies) | PASS | production smoke 43/43 |
| Responsive / mobile layout | PASS | 375 px, no horizontal scroll on `/`, `/courses/`, `/admin/`, `/dashboard/`; browser suites at phone width (gate) |
| Authentication (email + password, D20 single session) | PASS | production student + owner sign-in 200, session claim 200 |
| Google sign-in path | PASS | login + signup pages serve Google sign-in (smoke); Google-only production account exists |
| Owner CMS | PASS | `/admin/` 200; owner session 200; admin APIs refuse anonymous (401) |
| Student access restrictions | PASS | student → owner analytics 403; anonymous admin/token 401; draft PDF refused to anonymous |
| AAI content | PASS | 30 chapters; Topic 4 "Auditing + Overheads"; Topics 1, 2, 10 unchanged; no "130+" claim |
| MCQ_PDF | PASS | 28 AAI chapter-wise MCQ e-books stored as MCQ_PDF (all still **draft** — publish from the CMS when ready) |
| PAPER_PDF capability | PASS | `previousPapers` count field + PAPER_PDF kind available; no paper published yet |
| Mock tests | PASS | software: mock list/start/submit/finalize suites (gate); production: `/mock-tests/` 200, **no mock published yet** |
| Announcements | PASS | public strip + `/api/announcements` 200; owner announcements API 401 to anonymous |
| Owner Analytics dashboard | PASS | owner `/api/admin/analytics` 200, every section, 30 daily buckets, `/admin/` Analytics tab |
| Existing-data analytics (registrations, verified users, mock usage, orders, access, catalogue) | PASS | real production counts; computed live on every load (`Cache-Control: private, no-store`) |
| Safe-mode privacy gates (UI) | PASS | no consent banner, no beacon (404 `COLLECTION_OFF`), About-you / feedback / review forms not shown |
| Database permission gates (D38-13) | PASS | production student Data API calls → 403 / 42501 "permission denied" for all three; 0 rows written |
| Production backup / restore | PASS | encrypted backup before migration, restore verified on all 40 tables |
| Migration verification | PASS | 0017 + 0018 applied, ledger 17/17, schema and grants = reference, existing data unchanged |
| Payments safety | PASS (fail-closed) | checkout answers 503 `PAYMENT_UNAVAILABLE`; no Razorpay keys in production |

## Built, switched off until the privacy wording is approved

| Item | Status | To turn on |
|---|---|---|
| Visitor / page-view analytics (opt-in) | DISABLED PENDING CLIENT APPROVAL | approve `tasks/proposals/privacy-policy-analytics-addition.md` → activation release |
| Optional demographics (age bracket, employment, exam interest) | DISABLED PENDING CLIENT APPROVAL | same activation release |
| Course reviews | DISABLED PENDING CLIENT APPROVAL | same activation release |
| Feedback | DISABLED PENDING CLIENT APPROVAL | same activation release |

Activation release (separate, gated): publish approved policy → policy test → `PUBLIC_ANALYTICS_COLLECTION=on` +
`ANALYTICS_COLLECTION=on` → grant the three student RPCs (`db/activation/d38_collection_on.sql` as a migration) →
full gate → preview → production. Visitor numbers start from activation day; nothing is backfilled.

## Not done yet

| Item | Status |
|---|---|
| Razorpay hosted / live payment acceptance | PENDING EXTERNAL ACCEPTANCE (live keys + a real test payment) |
| 4k–5k concurrent workload measurement | PENDING LOAD TEST |
| Release B advanced insights (D39: testimonials, CSAT, recommendation score, improvement suggestions, feature requests, acquisition, retention, full conversion, owner attention/operations) | PENDING |

## Owner / provider actions

| Action | Why |
|---|---|
| **Disable Cloudflare Web Analytics automatic injection for financepsuguide.com** (Cloudflare dashboard → Web Analytics / Real User Monitoring) | Cloudflare injects `static.cloudflareinsights.com/beacon.min.js`; the site's Content Security Policy blocks it, so nothing is collected today, but D38 allows no third-party analytics. The site CSP will not be weakened. |
| Review and approve the privacy-policy addition (to be extended for Release B before approval) | required before any collection is switched on |
| Publish AAI MCQ e-books / mocks / papers from the CMS when ready | all content is currently draft |
