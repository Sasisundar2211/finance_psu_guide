# Client checklist acceptance report — 9 November 2026

**Final decision: NO-GO for claiming complete production delivery.** Every supplied checklist row is listed below, plus the seven explicit D29 subrequirements. A green local implementation check is never a claim of production or real-provider acceptance. Labels: ✅ Verified (the stated layer only), 🟡 Partial, ⬜ Pending, ⛔ Blocked, 🚫 Removed. Unavailable future content stays Coming Soon; its absence does not by itself block an independently approved honest homepage release.

Actual production: UUID `3b933555-2425-45ac-9b98-10d0dfcc016e`, SHA `54542d46dc6425f47a68e80e5110544450d0c768`, LIVE=false, ledger23/0 against accepted homepage source. Rollback is not executed. Current runtime/stack and pending candidates: [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md). Owner procedure: [OWNER-GUIDE.md](OWNER-GUIDE.md). Final source SHA and fresh CI are recorded in the external release manifest and [Issue33](https://github.com/Sasisundar2211/finance_psu_guide/issues/33); do not treat source-preparation metadata as deployment authority.

## Evidence index

All external evidence is under `~/Desktop/finance-psu-handover/evidence/` and linked in the current release dashboard. Records never include credentials/full private phone data.

| Tag | Evidence and limit |
|---|---|
| PROD | checklist-delivery-20261109/current-production-and-access.json; production-ledger.txt. Actual readback; rollback and analytics changes are approval-bound. |
| DATA | public-availability.json and public-content-summary.json: one course,26 MCQ PDFs,zero mocks/blog/announcements; display-only published metadata, not authenticated byte delivery. |
| UI | final-production-20261109/browser/browser-results.json:523 local homepage assertions; checklist-delivery-20261109/pages-browser.json:270 local page-layout checks; pages-axe.json:54 page/theme scans with zero violations. Axe incomplete/manual checks remain open. Browser emulation is not Android/iPhone certification. |
| IMAGE | final-production-20261109/original-images.json:6 exact source hashes, delivered assets preserved. Original candidate4bc76627 remains clean. |
| READER | checklist-delivery-20261109/reader-print-browser.json:16 real Chromium/CSP/print checks against a synthetic file; reader unit authorization/error tests. No real student/R2/physical printer claim. |
| CORE | Candidate JS suite plus prior447/458 SQL and73 tooling tests. No schema files changed in this checklist branch. The new exact-SHA CI reruns required suites. |
| SCORE | score-cancellation.test.js; prior7a85381 source and75 Django attempt tests. Removal is candidate-only; separate mocks/server integrity and historical data preserved. |
| CMS | final-production-20261109/cms-browser-results.json:16 local save/reset/availability/phone-directory checks; actual owner login/persistence/phone audit is still unverified. |
| PAY | final-production-20261109/d59-test-runtime.json:isolated TEST b4171ceb,6 secrets/privateR2/298 files/Auth-home200/CMS401. API pair absent; no genuine payment or production0025. Integrated78c4ffe CI42563330915. |
| AUTH | final-production-20261109/d62-readiness.json and d62-unit.txt:42 local Auth0/JWT checks; real tenant/SMS/Google and Data API compatibility absent. Current email/password remains. New d62-rehearsal.txt proves0026 up/down/up on a disposable DEV copy only (48 tables/six users/eight FKs); no claimed legacy session or real provider proof. |
| PAPER | checklist-delivery-20261109/drive-inventory.json:paginated connected view4 PDFs/2 native Docs, not proven128-source corpus; no source-byte/MD5/import verification. Current schema/route audit identifies provenance/import gaps. |
| SEC | staged gitleaks/negative-control records; no weakened CSP or email-only integrity reversal. Baseline7 findings remain explicit. Repository security config null is unknown, not proof disabled/enabled. |
| BACKUP | ~/PSU-backups/d55-0025-20261109T101112/manifest.json:47 tables/428 rows restored and0025 up/down/up on copy, expires16:12:02 IST. Backup workflow history queries empty; no nightly automation claim. |
| SEO | robots.txt/sitemap.xml and public page metadata; no Search Console ownership/submission evidence. Query-detail shells excluded from sitemap by existing policy. |
| CI | https://github.com/Sasisundar2211/finance_psu_guide/actions/runs/42563014340 and /42563330915 prove prior exact-SHA candidates only; this branch gets its own run. |
| DOC | Eight engineering docs point to current production facts; OWNER-GUIDE.md and this full matrix. Historical Django/Supabase text is labelled provenance, not current runtime. |

Rows audited: **287**. Status counts: ⛔ Blocked: 88, ✅ Verified: 32, 🚫 Removed: 10, 🟡 Partial: 157.

## 1. Homepage and website design

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C01.01 | Six-section homepage | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.02 | Hero headline: Pass Your PSU Finance Exam Faster. | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.03 | Original navy, blue, white and gold design | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.04 | Poppins typography | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.05 | All six original client-provided images | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.06 | Original full-size hero image without inappropriate cropping | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.07 | Four learning-module cards with their original images | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.08 | Correct Available Now / Coming Soon labels | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.09 | Free AAI Question Sets primary CTA | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.10 | Course catalogue CTA | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.11 | Free account signup CTA | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.12 | WhatsApp support integration | ✅ Verified | UI,IMAGE,SEO | Source/approved destination only: WhatsApp URL uses +91 9010397696; no message was sent. |
| C01.13 | Approved support number: +91 9010397696 | ✅ Verified | UI,IMAGE,SEO | Source/approved destination only: WhatsApp URL uses +91 9010397696; no message was sent. |
| C01.14 | Mobile-first homepage | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.15 | Light and dark themes | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.16 | Accessible buttons and navigation | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.17 | Responsive images and optimized loading | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.18 | SEO metadata, titles and descriptions | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.19 | Google Search Console and sitemap verification | ⛔ Blocked | UI,IMAGE,SEO | Sitemap exists; Google Search Console property/ownership/submission is not verified. |
| C01.20 | All homepage links functioning | 🟡 Partial | UI,IMAGE,SEO | Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review. |
| C01.21 | Final production design acceptance | ⛔ Blocked | UI,IMAGE,SEO | Rollback, strict domain integrity, exact-SHA preflight, design review and separate deployment approval pending. |

Source trace: `serverless/public/index.html`, `serverless/public/static/css/home-mobile.css`, `serverless/public/static/img/site/manifest.json`.

## 2. Website pages and navigation

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C02.01 | Homepage | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.02 | Courses catalogue | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.03 | Course details pages | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.04 | Model Question Sets page | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.05 | Study Material page or section | 🟡 Partial | UI,DATA,SEO | Section/CMS support exists; only AAI MCQ PDFs are currently verified available. Future resources stay Coming Soon. |
| C02.06 | Previous Papers page or section | 🟡 Partial | UI,DATA,SEO | Section/CMS support exists; only AAI MCQ PDFs are currently verified available. Future resources stay Coming Soon. |
| C02.07 | Mock Tests page or section | 🟡 Partial | UI,DATA,SEO | Section/CMS support exists; only AAI MCQ PDFs are currently verified available. Future resources stay Coming Soon. |
| C02.08 | Blog listing | 🟡 Partial | UI,DATA,SEO | Blog list/detail and owner CRUD exist; production published-post count is zero. Owner supplies approved articles. |
| C02.09 | Blog article details | 🟡 Partial | UI,DATA,SEO | Blog list/detail and owner CRUD exist; production published-post count is zero. Owner supplies approved articles. |
| C02.10 | Login page | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.11 | Signup page | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.12 | Student dashboard | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.13 | My Courses | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.14 | My Mock Tests | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.15 | My Profile | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.16 | Contact and WhatsApp support | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.17 | Owner administration | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C02.18 | Privacy Policy | 🟡 Partial | UI,DATA,SEO | Existing policy text and routes retained; footer availability corrected only. Owner must approve commercial/legal content; no legal terms invented. |
| C02.19 | Terms and Conditions | 🟡 Partial | UI,DATA,SEO | Existing policy text and routes retained; footer availability corrected only. Owner must approve commercial/legal content; no legal terms invented. |
| C02.20 | Refund/Cancellation Policy | 🟡 Partial | UI,DATA,SEO | Existing policy text and routes retained; footer availability corrected only. Owner must approve commercial/legal content; no legal terms invented. |
| C02.21 | Appropriate 404 and error pages | 🟡 Partial | UI,DATA,SEO | Source/local evidence; real authenticated/provider/production acceptance remains open. |

Source trace: `serverless/public`, `serverless/public/static/js/learn.js`.

## 3. Student registration and authentication

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C03.01 | Email signup | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.02 | Email/password login | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.03 | Email verification | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.04 | Password reset | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.05 | Logout | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.06 | Google signup | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.07 | Google login | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.08 | Genuine mobile-number-only signup | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.09 | SMS OTP verification | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.10 | OTP-only returning login | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.11 | Registration without mandatory email for phone users | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.12 | Auth0 integration | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.13 | MSG91 SMS integration | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.14 | Indian DLT-approved OTP template | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.15 | OTP resend and expiry controls | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.16 | Per-phone OTP rate limiting | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.17 | Per-IP OTP rate limiting | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.18 | Single active login session | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.19 | Existing-account preservation | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.20 | Secure Google/mobile account linking | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |
| C03.21 | Session revocation and logout | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.22 | Student-versus-owner access restrictions | 🟡 Partial | AUTH,CORE | Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts. |
| C03.23 | Real-device authenticated testing | ⛔ Blocked | AUTH,CORE | D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row. |

Source trace: `serverless/public/static/js/psu-auth.js`, `serverless/lib/auth-proxy.js`, `serverless/lib/d32.js`.

## 4. Student dashboard and profile

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C04.01 | Dashboard overview | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.02 | List of enrolled courses | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.03 | My Courses page | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.04 | Continue Learning links | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.05 | Course access validity | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.06 | Student profile details | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.07 | Verified mobile-number display | ⛔ Blocked | AUTH,CORE | my_profile currently returns username/email/member_since; verified-phone self-display needs the approved identity/profile API path, not invented client data. |
| C04.08 | Email address display | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.09 | Profile editing | ⛔ Blocked | AUTH,CORE | set_username is one-time signup recovery, not established-profile editing. Persistent compatible API/schema work requires review/approval. |
| C04.10 | Password change/reset | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.11 | Correct free-course entitlement | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.12 | Correct paid-course entitlement | ⛔ Blocked | AUTH,CORE | Genuine D59 capture/entitlement and commercial approval are absent. |
| C04.13 | Expired-course access denial | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.14 | Protection against viewing other students data | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C04.15 | Mobile dashboard usability | 🟡 Partial | AUTH,CORE | Source/local evidence; real authenticated/provider/production acceptance remains open. |

Source trace: `serverless/public/dashboard/index.html`, `serverless/public/static/js/pages.js`, `serverless/db/migrations/0001_profiles_session.sql`.

## 5. Courses and study materials

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C05.01 | Course catalogue | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.02 | Course name and description | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.03 | Course thumbnail | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.04 | Subjects covered | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.05 | Course → Book → Chapter hierarchy | 🟡 Partial | READER,CORE,DATA | Approved Book/Subject grouping is implemented as subject→chapter/topic; no distinct Book table is implied. Authenticated journey pending. |
| C05.06 | Chapter-wise MCQ PDFs | ✅ Verified | READER,CORE,DATA | Read-only production catalogue exposes26 MCQ_PDF resources; authenticated byte delivery is a separate unverified journey. |
| C05.07 | AAI Junior Executive question sets | ✅ Verified | READER,CORE,DATA | Read-only production catalogue exposes26 MCQ_PDF resources; authenticated byte delivery is a separate unverified journey. |
| C05.08 | Free AAI access for registered students | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.09 | Existing PDF content accessible | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.10 | Secure private R2 storage | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.11 | In-browser PDF reader | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.12 | PDF page navigation | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.13 | PDF zoom controls | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.14 | PDF fullscreen view | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.15 | No normal PDF Download button | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.16 | Printing permitted — **superseded by D70 (2026-11-20): no printing; print deterrence** | 🚫 Removed | READER,CORE,DATA | Removed by client decision D70. Deployed to production on 20 Nov 2026 as deployment 6832a7f8 @ e85413a (PR #53, merge 793d57f): no Print control, Ctrl/⌘+P/S refused, `beforeprint` hides the canvas, print stylesheet omits the viewer. Anonymous production probe 16/16 (evidence/handover-20261120/post-d70-production/); real-browser print check 18/18 on the TEST preview of the same commit, not yet repeated signed-in on production. Deterrence only, not DRM. |
| C05.17 | Text-copy deterrence | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.18 | Unauthorized PDF access denied | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.19 | Course access expiration | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.20 | Course-specific validity plans | ⛔ Blocked | READER,CORE,DATA | Plan structures exist; approved prices/periods/policies and genuine payment/access evidence are required before activation. |
| C05.21 | Paid study-material access | ⛔ Blocked | READER,CORE,DATA | Plan structures exist; approved prices/periods/policies and genuine payment/access evidence are required before activation. |
| C05.22 | Owner PDF upload management | 🟡 Partial | READER,CORE,DATA | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C05.23 | Protected access after purchase | ⛔ Blocked | READER,CORE,DATA | Plan structures exist; approved prices/periods/policies and genuine payment/access evidence are required before activation. |

Source trace: `serverless/public/static/js/reader.js`, `serverless/lib/cms/handler.js`, `serverless/db/migrations/0008_cms_content.sql`.

## 6. Learning modules and content

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C06.01 | Model Question Sets — published AAI PDF question sets | ✅ Verified | PAPER,DATA | Public metadata proves26 published AAI MCQ PDFs. They are PDF question sets, not interactive quizzes. |
| C06.02 | Previous Papers — original exam papers | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.03 | Study Material — notes, concepts, formulas and summaries | ⛔ Blocked | PAPER,DATA | Owner-managed future content is absent; approved material/rights and publication proof are needed. Coming Soon is allowed for staged homepage release. |
| C06.04 | Mock Tests — separate exam-style tests | ⛔ Blocked | PAPER,DATA | Owner-managed future content is absent; approved material/rights and publication proof are needed. Coming Soon is allowed for staged homepage release. |
| C06.05 | Chapter-wise MCQs — topic-organized question material | ✅ Verified | PAPER,DATA | Public metadata proves26 published AAI MCQ PDFs. They are PDF question sets, not interactive quizzes. |
| C06.06 | Mind Maps — subject-based revision resources | ⛔ Blocked | PAPER,DATA | Owner-managed future content is absent; approved material/rights and publication proof are needed. Coming Soon is allowed for staged homepage release. |
| C06.07 | Exam Packages — grouping available resources | ⛔ Blocked | PAPER,DATA | Owner-managed future content is absent; approved material/rights and publication proof are needed. Coming Soon is allowed for staged homepage release. |
| C06.08 | REQ-PAPERS-01 — source bytes, original Drive identity and filename provenance | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.09 | REQ-PAPERS-02 — deterministic private R2 previous-papers storage split | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.10 | REQ-PAPERS-03 — duplicate/missing paper numbers and unknown-name reporting | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.11 | REQ-PAPERS-04 — idempotent importer, zero-write dry-run, size/MD5/PDF/SHA checks | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.12 | REQ-PAPERS-05 — source/R2/metadata count-byte reconciliation and orphans | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.13 | REQ-PAPERS-06 — lightweight pagination-ready display-only listing | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |
| C06.14 | REQ-PAPERS-07 — fail-closed configurable access and protected delivery | ⛔ Blocked | PAPER,DATA | Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation. |

Source trace: `serverless/public/admin/ui/papers.js`, `serverless/db/migrations/0008_cms_content.sql`, `docs/REQUIREMENTS.md`.

## 7. Score tracking — removed from scope

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C07.01 | Student score-tracking dashboard | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.02 | Historical exam-score tracking | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.03 | Score improvement charts | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.04 | Performance analytics dashboards | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.05 | Marks-history reports | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.06 | Future score-tracking roadmap | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.07 | Marketing promises about tracking scores | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.08 | Score-tracking interface links | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |
| C07.09 | Score-tracking API plans | 🚫 Removed | SCORE | Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending. |

Source trace: `serverless/test/score-cancellation.test.js`, `docs/DECISIONS.md`.

## 8. Razorpay payments

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C08.01 | Razorpay checkout integration | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.02 | Razorpay TEST credentials | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.03 | Razorpay TEST order creation | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.04 | Successful genuine TEST payment | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.05 | UPI payment option | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.06 | Card payment option | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.07 | Net banking option | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.08 | Wallet payment option | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.09 | Server-side payment verification | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.10 | Webhook signature validation | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.11 | payment.captured event processing | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.12 | Duplicate webhook protection | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.13 | Correct course entitlement assignment | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.14 | Failed payment handling | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.15 | Cancelled payment handling | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.16 | Payment reconciliation | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.17 | Scheduled reconciliation | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.18 | Owner payment records | 🟡 Partial | PAY | Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed. |
| C08.19 | Student payment history | 🟡 Partial | PAY | Own-order status exists; a complete student payment-history interface is not established. Retain transaction records. |
| C08.20 | Razorpay email receipts | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.21 | Refund policy and handling | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.22 | Refund-based entitlement revocation | ⛔ Blocked | PAY | Automatic refund-based entitlement revocation is unsupported; approved policy and separate implementation/schema/provider tests are required. |
| C08.23 | Paid course pricing | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.24 | Course access periods | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.25 | Production migration 0025 | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.26 | Razorpay LIVE activation | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |
| C08.27 | Genuine production paid checkout | ⛔ Blocked | PAY | Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts. |

Source trace: `serverless/lib/checkout.js`, `serverless/lib/razorpay-webhook.js`, `docs/PRODUCTION-STATUS-20261109.md`.

## 9. Owner administration and CMS

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C09.01 | Secure owner login | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.02 | Owner-only dashboard | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.03 | Student directory | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.04 | Search student records | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.05 | View student details | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.06 | Reveal complete student phone number | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.07 | Copy complete student phone number | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.08 | Audited phone-number access | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.09 | Prevent student access to owner records | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.10 | Edit homepage text | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.11 | Save homepage changes | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.12 | Restore default homepage text | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.13 | Manage course catalogue | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.14 | Add/edit courses | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.15 | Set course prices | ⛔ Blocked | CMS,CORE | Forms exist but prices/durations/policies must be owner-approved before any paid-plan activation. |
| C09.16 | Configure access duration | ⛔ Blocked | CMS,CORE | Forms exist but prices/durations/policies must be owner-approved before any paid-plan activation. |
| C09.17 | Manage free and paid courses | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.18 | Upload course PDFs | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.19 | Publish/unpublish study resources | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.20 | Manage blog articles | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.21 | View payment status | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.22 | View security/audit history | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.23 | Mobile-friendly owner CMS | 🟡 Partial | CMS,CORE | Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open. |
| C09.24 | Complete authenticated owner acceptance | ⛔ Blocked | CMS,CORE | Actual owner login/edit/persistence/phone/audit journeys require authorized hosted test accounts. |

Source trace: `serverless/public/admin`, `serverless/lib/cms/http.mjs`.

## 10. Security requirements

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C10.01 | HTTPS | ✅ Verified | SEC,CORE,BACKUP | Production HTTPS GETs use normal certificate validation; no TLS bypass. |
| C10.02 | Secure authentication cookies | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.03 | Security headers and CSP | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.04 | Restricted admin routes | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.05 | Student data isolation | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.06 | Private R2 document access | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.07 | SMS abuse protection | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.08 | Payment HMAC validation | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.09 | CSRF protection where applicable | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.10 | Server-side authorization | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.11 | No secrets committed to Git | 🟡 Partial | SEC,CORE,BACKUP | Staged scans pass. Full-tree scan has7 unchanged baseline findings; no blanket clean-history claim or scanner suppression. |
| C10.12 | Secret scanning in CI | ⛔ Blocked | SEC,CORE,BACKUP | Current CI has no dedicated secret-scan step; native repository security config was not exposed. Adding pinned scanner tooling needs approval; local scans are not CI proof. |
| C10.13 | Production database backups | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.14 | Encrypted backup restoration | ✅ Verified | SEC,CORE,BACKUP | Local decrypt/restore and reviewed0025 up/down/up verified47 tables/428 rows; no destructive production restore or migration. |
| C10.15 | Migration rollback rehearsals | ✅ Verified | SEC,CORE,BACKUP | Local decrypt/restore and reviewed0025 up/down/up verified47 tables/428 rows; no destructive production restore or migration. |
| C10.16 | Database role least privilege | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.17 | Session hijacking protection | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.18 | Sensitive response cache protection | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.19 | Cloudflare HTML-integrity verification | ⛔ Blocked | SEC,CORE,BACKUP | Custom-domain HTML mismatch persists; exact RUM site setting unreadable (403). |
| C10.20 | Production release negative controls | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.21 | Secure logging without credential exposure | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C10.22 | Production vulnerability scanning | 🟡 Partial | SEC,CORE,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |

Source trace: `serverless/lib`, `serverless/db/tests`, `serverless/scripts/build-config.mjs`.

## 11. Mobile, accessibility and performance

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C11.01 | Mobile-first layout | 🟡 Partial | UI,READER | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C11.02 | 320px viewport | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.03 | 375px viewport | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.04 | 768px viewport | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.05 | 1440px viewport | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.06 | 1920px viewport | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.07 | Light theme | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.08 | Dark theme | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.09 | 200% text enlargement | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.10 | Keyboard navigation | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.11 | Touch targets | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.12 | Visible keyboard focus | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.13 | No horizontal overflow | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.14 | Original images optimized | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.15 | Original image aspect ratios preserved | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.16 | Automated accessibility checks | ✅ Verified | UI,READER | Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim. |
| C11.17 | Real Android testing | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |
| C11.18 | Real iPhone testing | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |
| C11.19 | Screen-reader testing | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |
| C11.20 | Authenticated mobile workflows | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |
| C11.21 | Production Core Web Vitals verification | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |
| C11.22 | Large-scale load testing | ⛔ Blocked | UI,READER | Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required. |

Source trace: `serverless/public/static/css/site.css`, `serverless/public/static/css/home-mobile.css`.

## 12. Cloudflare, database and deployment

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C12.01 | Production domain configured | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.02 | Cloudflare Pages hosting | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.03 | GitHub repository | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.04 | Exact-SHA CI | 🟡 Partial | PROD,CI,BACKUP | Prior exact-SHA homepage and D59 integration CI are green. This new source must pass its own CI; final run recorded in Issue33/external manifest. |
| C12.05 | Separate development and production environments | 🟡 Partial | PROD,CI,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C12.06 | Neon PostgreSQL production database | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.07 | Database migrations tracked | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.08 | Current production migration ledger verified | ✅ Verified | PROD,CI,BACKUP | Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance. |
| C12.09 | Cloudflare R2 document storage | 🟡 Partial | PROD,CI,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C12.10 | Secure runtime bindings | 🟡 Partial | PROD,CI,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C12.11 | Guarded deployments | 🟡 Partial | PROD,CI,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C12.12 | Previous-deployment rollback | 🟡 Partial | PROD,CI,BACKUP | Source/local evidence; real authenticated/provider/production acceptance remains open. |
| C12.13 | Current mobile rollback execution verified | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.14 | Cloudflare Insights injection resolved | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.15 | Strict HTML source integrity | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.16 | Corrected image-led candidate deployed | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.17 | Corrected image-led candidate accepted | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.18 | D59 production deployment | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.19 | D62 production deployment | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.20 | Post-deployment acceptance | ⛔ Blocked | PROD,CI,BACKUP | Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain. |
| C12.21 | Monitoring and failure alerts | ⛔ Blocked | PROD,CI,BACKUP | Hosted monitoring/failure-alert ownership, scheduled backups and recurring restore proof are not established. Existing backup workflows are manual; histories returned no runs. |
| C12.22 | Recurring backup automation | ⛔ Blocked | PROD,CI,BACKUP | Hosted monitoring/failure-alert ownership, scheduled backups and recurring restore proof are not established. Existing backup workflows are manual; histories returned no runs. |
| C12.23 | Restore rehearsal schedule | ⛔ Blocked | PROD,CI,BACKUP | Hosted monitoring/failure-alert ownership, scheduled backups and recurring restore proof are not established. Existing backup workflows are manual; histories returned no runs. |
| C12.24 | Owner-operable recovery instructions | 🟡 Partial | PROD,CI,BACKUP | Owner guide/recovery instructions are delivered; actual owner training and operational rehearsal/signoff pending. |

Source trace: `.github/workflows`, `serverless/scripts/neon_prod.py`, `docs/DEPLOYMENT.md`.

## 13. Client handover and documentation

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C13.01 | Complete source-code ownership | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.02 | GitHub repository access | ✅ Verified | DOC | Repository read/write access and candidate branch pushes are verified for this operator; client ownership remains a separate row. |
| C13.03 | Cloudflare account ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.04 | Neon database ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.05 | Razorpay account ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.06 | Auth0 account ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.07 | MSG91 account ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.08 | R2 storage ownership | ⛔ Blocked | DOC | Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence. |
| C13.09 | Current architecture documentation | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.10 | API documentation | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.11 | Database schema documentation | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.12 | Security documentation | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.13 | Deployment instructions | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.14 | Backup and restore instructions | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.15 | Rollback instructions | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.16 | Automated test documentation | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.17 | Owner CMS user guide | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.18 | Student account testing evidence | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.19 | Payment acceptance evidence | ⛔ Blocked | DOC | Genuine provider acceptance or client training/signoff has not occurred. |
| C13.20 | OTP login acceptance evidence | ⛔ Blocked | DOC | Genuine provider acceptance or client training/signoff has not occurred. |
| C13.21 | Final production acceptance report | 🟡 Partial | DOC | Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending. |
| C13.22 | Client training and handover signoff | ⛔ Blocked | DOC | Genuine provider acceptance or client training/signoff has not occurred. |

Source trace: `docs/PRODUCTION-STATUS-20261109.md`, `docs/OWNER-GUIDE.md`.

## 14. Final production acceptance gates

| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |
|---|---|---|---|---|
| C14.01 | G1 — current production deployment and source verified | ✅ Verified | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Fresh actual production UUID/fullSHA, LIVE=false and23-applied ledger readback; failed deployment is not called accepted. |
| C14.02 | G2 — Cloudflare HTML-integrity issue resolved | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.03 | G3 — six original client images live and verified | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.04 | G4 — score-tracking features and promises removed | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.05 | G5 — homepage passes production acceptance | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.06 | G6 — real email and Google signup/login verified | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.07 | G7 — real phone signup with SMS OTP verified | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.08 | G8 — existing student accounts remain functional | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.09 | G9 — owner CMS and phone-directory actions verified | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.10 | G10 — free AAI works for authenticated students | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.11 | G11 — genuine Razorpay TEST capture verified | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.12 | G12 — payment webhook and entitlement verified | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.13 | G13 — production payment migration approved and applied | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.14 | G14 — approved paid checkout works in production | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.15 | G15 — private PDFs and access controls verified | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.16 | G16 — mobile, desktop and accessibility acceptance | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.17 | G17 — encrypted backups and rollback verified | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.18 | G18 — all release guards pass with zero failures | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |
| C14.19 | G19 — documentation updated to actual production state | 🟡 Partial | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete. |
| C14.20 | G20 — client final acceptance | ⛔ Blocked | PROD,CI,DATA,PAY,AUTH,CMS,BACKUP | Mandatory production/provider/approval gate not satisfied; final decision NO-GO. |

Source trace: `docs/PRODUCTION-STATUS-20261109.md`.

## Specific remaining owner actions

1. Supply the exact prepared rollback confirmation; then verify its canonical UUID/fullSHA/LIVE/ledger/homepage. The repeated mission is not that confirmation.
2. Authenticate read-only Cloudflare RUM access or securely provide sanitized exact-site metadata; separately approve any verified auto_install delta. No guessed identifier or beacon waiver.
3. Review the new source/design exceptions and independently approve each passing production release. Approve no stale PR over newer work.
4. Enter the matching Razorpay TEST API pair only in isolated TEST Preview. Prepared webhook/reconciliation secrets are already in Keychain/Preview. Configure the verified TEST provider webhook, use authorized fixtures, and prove all genuine transaction/access controls before separate0025/deploy/LIVE approvals and commercial-plan activation.
5. Provide Auth0 tenant/plan + MSG91/DLT and authorized owner/two-student accounts securely; complete real SMS/Google/linking/Data API/device checks, production0026 backup/rehearsal and separate migration/identity cutover approval.
6. Confirm original paper corpus/access/rights and review provenance/import/schema integration before publication. Current accessible Drive view is not a complete verified128-PDF import. Provide future notes/mind maps/articles only if ready; otherwise retain Coming Soon.
7. Approve compatible persistent profile-edit/phone-display API/schema work; do not fake these features with local-only data. Confirm source-controlled legal/commercial policies and client ownership/recovery/training.
8. Confirm backup credentials, first hosted backup/restore, schedule and failure owner. Approve pinned scanner tooling if CI scanning is required; it is not currently proved by the existing workflow. Provide actual Android/iPhone/screen-reader acceptance and separate load-test environment/targets/budget.

No production schema/identity/analytics/payment activation, destructive data removal, new dependency or source deployment has been inferred from this report. Printing is the explicit checklist policy amendment; no Download action or access bypass was introduced.
