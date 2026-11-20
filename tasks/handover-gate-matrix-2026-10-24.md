# Final handover acceptance gate — status 2026-10-24 (15:45 IST)

Spec: "Finance PSU Guide — Final Handover Acceptance Gate" (client/lead, 2026-10-22). Statuses per that spec:
PASS = tested against the named deployment with evidence; FAIL = reproducible defect; NOT VERIFIED = missing proof;
NOT IMPLEMENTED; NOT APPLICABLE; PARTIAL = some required evidence present. Unit tests alone never make PASS.

**Inputs not available to engineering:** the client invoice / agreed workflow (precedence 1) and the meeting transcript
(precedence 3) were not supplied and are not in the repository. Every gate that needs them is NOT VERIFIED, and G02
cannot be signed. Open reconciliations named by the spec (print policy vs D15/D43, Previous Papers ₹10 vs REQ-PAPERS-07,
refund §2, phone OTP, hero control, chatbot, analytics) need client decisions; no code was changed for any of them
except hero/card control, which the client approved as D48 on 2026-10-22.

**Environments.** PROD = financepsuguide.com, Pages `137d252e` = `37146d6`, Neon production ledger 18 applied, 0020
pending, 0021 absent (read-only `neon_prod.py plan`, 2026-10-24). DEV = cms-dev alias, `feat/owner-cms-crud` @ `01e1823`
(Pages `a7213cf2`), Neon `phase9-development` (0020 + 0021 applied). Branch head `2ba4b33` (evidence-only after `e9b13dc`).

| Gate | Requirement IDs | Implementation location | Test executed (env, version) | Evidence | Status | Fix commit | Client approval needed |
|---|---|---|---|---|---|---|---|
| G01 | NFR-06, D18, D31 | Pages project `finance-psu-guide`, Neon `tiny-mode-61261264` | 2026-10-24 read-only: deployment list, secret NAMES, ledger plan, byte-compare domain vs deployment (PROD) | Deployment `137d252e`/`37146d6`; ledger 18 + 0020 pending; JS/admin assets byte-identical; homepage HTML differs only by Cloudflare Email Obfuscation; secrets: D32×2, NEON×2, RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET (values/mode unverified); `origin/main` = `b13e91d` ≠ production SHA | **PARTIAL** — agrees today; recheck on release day; `main` lags production | — | Decide whether `main` is fast-forwarded to the production SHA |
| G02 | all REQ-*, NFR-* | `docs/REQUIREMENTS.md`, `docs/DECISIONS.md` | — | Invoice and transcript missing | **NOT VERIFIED** | — | Supply invoice/workflow + transcript; sign matrix |
| G03 | REQ-CMS-09, REQ-ACC-01..04, D20 | `lib/cms/neon-adapters.js`, `lib/session-claim.js`, `public/static/js/psu-auth.js` | DEV hosted: owner Google login twice, CMS tabs, owner API 200, DB nonce = active nonce of newest session, cms.owners member; logout/renewal not exercised; one unexplained 401 logout observed | `tasks/evidence/cms-crud-e2e-2026-10-24/README.md` | **PARTIAL (DEV)** — PROD NOT VERIFIED | `01e1823` (Neon Auth 5xx/429 no longer logs the owner out) | — |
| G04 | D46 | `0020_owner_full_access.sql` (branch `fix/d46-owner-full-access`) | Not run on PROD (0020 not applied) | Rehearsal evidence `evidence/production-0020-2026-10-17` (local) | **NOT VERIFIED** | `23b661c` | Typed APPLY of 0020 after fresh backup |
| G05 | REQ-COURSE-02/03, D24, D11.4 | `lib/cms/service.mjs` `studentPdf`, SQL `cms_can_read` | PROD anonymous: entitled PDF 401, admin API 401; DEV: entitlement grant→read true, revoke→read false (SQL rule); SQL suites (owner/student/expired/revoked/anon) | this file; e2e README | **PARTIAL** — unpaid/expired/entitled browser sessions not run on PROD | — | Test student + audited temp grant on PROD |
| G06 | REQ-WEB-01, D42, D43 | `public/index.html`, `pages.js` | PROD browser 1280×800 and 375×812: four modules (3 Coming Soon, MQS Available), no overflow; MQS folders = AAI only; library sections | this file | **PARTIAL** — Coming Soon state is correct for current content; owner-controlled state (D48) not yet in PROD | — | — |
| G07 | D41, D45, REQ-CMS-03 | AAI subject + `pages.js` `renderModelSets` | PROD: 26 published MCQ_PDF, 2 for Topic 4, 31 cards, placeholders 1/2/10/29/30; R2 hash manifest not re-run today | 2026-10-14 28/28 hash evidence | **PARTIAL** — Topics 29/30 still draft; hashes not re-verified today | — | Owner publishes Topics 29/30 (rights basis `owned`) |
| G08 | REQ-CMS-04, D29 | `lib/cms/*`, `admin/ui/papers.js` | DEV hosted: upload (name-only + optional), edit details, chapter refusal, publish Public, signed-out open, list in library + `#previous-papers`, unpublish, archive, restore, re-archive | e2e README | **PASS (DEV)**; PROD NOT VERIFIED | `ba33278` (Public items were unlisted — **defect also in PROD**) | Previous Papers price/access tier decision |
| G09 | REQ-CMS-02/03 | `course-outline.js`, `resources.js`, SQL 0008 | DEV hosted: subject/chapter create, rename, reorder, archive/restore, delete-empty, IN_USE refusal; study PDF upload, edit, preview, publish, replace, versions, restore, unpublish, archive; never-published delete; non-PDF refusal | e2e README | **PASS (DEV)**; summary/mind-map types share the same path but were not uploaded individually; PROD NOT VERIFIED | — | — |
| G10 | D41/D42-4, D48-6 | `course-outline.js` folder/topic helpers, `pages.js` | DEV hosted: exam folder via checkbox (UI), Topic form (UI), set upload/publish → folder on `/model-question-sets/`, unpublish/archive → gone; entitlement grant/revoke vs `cms_can_read` | e2e README | **PASS (DEV)**; PROD NOT VERIFIED | `1c18ae6` | — |
| G11 | REQ-MOCK-01..05, REQ-CMS-06, D21 | SQL 0009/0013, `admin/ui/mocks.js` | DEV hosted owner CRUD (create, NO_QUESTIONS refusal, question add/edit/reorder/delete, duration edit, course link, plan CRUD, publish, archive). Student attempt/timer/autosave/score: SQL concurrency suites only | e2e README; SQL 405/405 | **PARTIAL** — no hosted student attempt | — | Client supplies mock content (D34) |
| G12 | REQ-CMS-07, REQ-PAY-02 | `planInput`, SQL `cms_*_plan`, 0010 | DEV hosted: plan create/invalid refusal/price edit/original price/archive; public price shown; order-from-plan via TEST checkout not run (Preview TEST keys rejected) | e2e README | **PARTIAL** | — | PROD has 0 price plans — client sets prices |
| G13 | REQ-PAY-01..03, D11.1, D37-3 | `lib/checkout.js`, `functions/api/razorpay/webhook.js`, 0010/0011 | Not run: cms-dev Preview TEST keys rejected by Razorpay (2026-10-20 diagnosis) | `tasks/evidence/razorpay-activation-2026-10-20/` | **NOT VERIFIED** | — | Owner installs fresh TEST keys |
| G14 | REQ-PAY-*, D47 guard | production secrets | Secret NAMES present; values/mode/webhook unverified; running deployment does not load them | this file | **NOT VERIFIED** | — | LIVE activation approval (separate) |
| G15 | Refund policy | `public/refund-policy/` | PROD page read 2026-10-24: §2 ends "Please include:" with no list; email obfuscated without JS | this file | **FAIL** | — | Client supplies §2 wording |
| G16 | refunds | none (no refund code path) | — | 2026-10-20 inspection: webhook ignores refund events; manual Razorpay refund + CMS revoke | **NOT VERIFIED** | — | Approve manual refund + revoke runbook |
| G17 | REQ-CMS-08, D44 | 0019 `cms_student_list/detail`, `students.js` | DEV: directory all/verified/today = 6/5/0, page 2 = 0; SQL from definitions: verified non-owners 5, today(IST) 0, users 6 (all includes the owner account); detail view 200 | this file | **PASS (DEV)**; PROD NOT VERIFIED | — | Should the owner account appear in the Students list? |
| G18 | REQ-ANALYTICS-01, D38 | 0017 `cms_owner_analytics` | DEV: tiles verifiedStudents 5 = directory verified 5; registrationsToday 0 = directory today 0; browser click-through of tiles not run; same payload also reports `users.verified` = 6 (incl. owner) | this file | **PARTIAL (DEV)** | — | — |
| G19 | REQ-CMS-08/09, D28 | SQL `cms_grant/adjust/revoke_access`, `cms.audit` | DEV hosted: grant/adjust/revoke 200 with reasons, reason-less grant 422, row kept as revoked, 3 audit rows; no CMS route edits or deletes orders (code inspection); audit rows only increased (76→96); student-session refusal on hosted not run (SQL suites cover) | e2e README | **PARTIAL** | — | — |
| G20 | REQ-ACC-01..04, D19, D20 | Neon Auth + proxy | Owner Google login (DEV) only; email signup/verify/reset not run; DEV reset mail broken (dev SMTP key) | memory `cms-dev reset SMTP` | **NOT VERIFIED** | — | Owner fixes dev Brevo key; real inbox test |
| G21 | D35 | phone auth (hidden, fail-closed) | — | — | **NOT VERIFIED** | — | Phone OTP priority + MSG91/DLT |
| G22 | D48, D36-1 | 0021, `homepage.js`, `home-content.js`, `/api/home` | DEV hosted: card title/status, card image (real JPEG via UI), hero image, restore originals; public `/api/home` + rendered homepage updated within cache; no redeploy | e2e README | **PASS (DEV)**; not in PROD | `1c18ae6`, `fd376c6` | Release approval (0021 after 0020) |
| G23 | REQ-WEB-05, REQ-CMS-08 | blog/announcements/course modules | DEV hosted: blog create/edit/preview(owner)/draft not public/publish/unpublish/delete rules; announcements create/edit/publish/unpublish, javascript: link refused; courses create/edit/thumbnail/publish/archive; public endpoints reconcile with DB | e2e README | **PASS (DEV)**; PROD NOT VERIFIED | `1c18ae6` (blog preview) | — |
| G24 | REQ-WEB-02 | WhatsApp link | Not re-run | — | **NOT VERIFIED** | — | Domain email / receptionist scope |
| G25 | D47 | `fix/d47-seo` (`cebba2a`) | PROD 2026-10-24: robots 200, sitemap 404, favicon 404, no canonical, meta description present; preview has `X-Robots-Tag` | this file | **FAIL in PROD** (D47 not deployed) | `cebba2a` | D47 release approval |
| G26 | NFR-06, REQ-CMS-09 | `_headers`, CMS gate, R2 adapter | PROD: CSP, HSTS 30 d, X-Frame DENY, nosniff, Referrer-Policy, Permissions-Policy; anon admin 401; anon entitled PDF 401; no keys/evidence in public JSON. DEV: cross-origin write 403. Cloudflare Web Analytics beacon still injected and CSP-blocked; secret scan not re-run on this branch | this file | **PARTIAL** | — | Owner disables CF Web Analytics auto-injection |
| G27 | D38, D40 | analytics gate 0018 | Collection OFF in PROD (prior evidence); not re-tested | — | **NOT VERIFIED** | — | Privacy wording/legal sign-off |
| G28 | NFR-02 | site.css, pages | PROD 1280/375: no horizontal overflow on home; axe/keyboard not run | this file | **PARTIAL** | — | — |
| G29 | D22.1, version locks | `http.mjs` cache, SQL versions | DEV: stale-version writes 409 (course, homepage), CMS change visible publicly after ≤90 s, reload-safe; two-tab race not run | e2e README | **PARTIAL** | — | — |
| G30 | D26, D27, NFR-01 | backup/restore tooling, loadtest | 0020 rehearsal 2026-10-20 (backup expired since); load test not run; `main` still carries obsolete nightly OCI schedule (failed nightly until Oct 8) | prior evidence | **PARTIAL** | — | Workers Paid / load-test approval |
| G31 | process | branch `feat/owner-cms-crud` | `git status --porcelain` empty, untracked none, `diff --check` clean, HEAD = origin `2ba4b33`; remote `serverless-ci` success on `e9b13dc` (no code after it); **no PR opened** | this file | **PARTIAL** — PR + PR checks pending | — | Approve opening a PR |
| G32 | D30, DEPLOYMENT | operator procedure | No production release in this work | — | **NOT VERIFIED** | — | Separate guarded release approvals (D46, D47, LIVE, D48/fixes) |
| G33 | REQ-CMS-10 | owner CMS | Owner signed in and observed; walkthrough was engineer-driven | — | **NOT VERIFIED** | — | Supervised client walkthrough + dated acceptance |
| G34 | D30 | handover inventory | — | — | **NOT VERIFIED** | — | Client acknowledgement |

## Defects confirmed in production (fixed on `feat/owner-cms-crud`, not released)

1. Public-access resources are never listed in `/api/catalog` (`ba33278`). No PROD content uses Public today (26/26 entitled), so no student is affected yet; any Public paper the owner publishes would be invisible.
2. A Neon Auth 5xx/429 answer is treated as "signed out" and ends the browser session (`01e1823`).
3. Refund policy §2 incomplete (G15, needs wording).
4. SEO basics missing (G25, D47 built, not released).
5. Cloudflare Web Analytics beacon injected and blocked (dashboard setting).

## Handover verdict

**Not certifiable.** Mandatory production gates (G01 recheck on release day, G02, G04, G13–G16, G20, G32–G34) are open,
G15 and G25 fail in production, and client inputs/approvals are outstanding. Development scope for the CMS CRUD work is
complete and evidenced on cms-dev.

## Security update — 2026-10-26 (security audit + remediation acceptance)

These rows supersede the 2026-10-24 status for these gates only; every other row is unchanged. Evidence:
`tasks/security-audit-2026-10-26.md` §8.

| Gate | Status 2026-10-26 | Change |
|---|---|---|
| G14 | **NOT VERIFIED — release blocker** | Production key mode UNVERIFIED (the owner must run `rzp_key_check.py`). `RAZORPAY_ALLOW_LIVE="true"` is in the live production config and in the running deployment's source. "Running deployment does not load them" is unverified (Pages binds secrets per deployment) |
| G26 | **PARTIAL** | Headers, CSP, SRI, CORS, CSRF and error handling PASS (read-only, PROD). HSTS 30 d without includeSubDomains is an open low finding; a staged proposal awaits the owner (no preload) |
| G30 | **NOT VERIFIED (backups)** | `production-backup` environment ready (`main` only), 0/13 secrets; no backup has run; neither job writes a checksum or manifest. Not PASS until a scheduled run succeeds after a verified restore |
| G32 | NOT VERIFIED (unchanged) | No production release: PR #6 merged (`7e20cb4`) and deploys nothing (Pages Git provider "No") |

Supply chain: `npm audit` 0, `pip-audit` 0 (reference + operator requirements), gitleaks history/tree 0 after triage.
This is a tooling result, not a production security sign-off.

## Security update 2 — 2026-10-26 22:45 IST (R1–R4 resolution, D47/D48 preparation)

Supersedes "Security update — 2026-10-26" for these gates; evidence `tasks/security-audit-2026-10-26.md` §9.

| Gate | Status | Change |
|---|---|---|
| G13 | NOT VERIFIED (unchanged) | No TEST checkout run; LIVE refused by code when the flag is `"false"` (automated) |
| G14 | **NOT VERIFIED — release blocker** | Key mode UNVERIFIED (owner check). Production binds `RAZORPAY_ALLOW_LIVE="true"` today; D47/D48 releases carry `"false"` (guarded, patch-id); 0 price plans |
| G25 | FAIL in PROD (unchanged) | D47 live-off release `2d9c6c9` prepared, dry run OK; NO-GO pending key-mode check + deploy authorization |
| G26 | PARTIAL | HSTS staged plan + rollback ready; DNS inventory PARTIAL (owner export); nothing applied |
| G30 | NOT VERIFIED | Integrity code + rehearsal done (PR #9, 7/7 on dev); 0/13 credentials; no real backup/restore/schedule |
| G32 | NOT VERIFIED | No production release; D47/D48 manifests and rollback targets recorded |

## Security update 3 — 2026-10-26 23:10 IST (release decisions)

Supersedes update 2 for these gates; evidence `tasks/security-audit-2026-10-26.md` §10.

| Gate | Status | Change |
|---|---|---|
| G14 | **NOT VERIFIED — release blocker** | Code on `main` and both releases: LIVE refused (unit + runtime on `2d9c6c9`). Production binds `"true"` until D47 deploys. Key mode still UNVERIFIED |
| G25 | FAIL in PROD | unchanged; D47 NO-GO |
| G26 | PARTIAL | HSTS Stage A approved for the owner (not applied); `main` has no enforced required check (finding) |
| G30 | NOT VERIFIED | integrity code merged (`7014588`); schedules disabled; no credentials, no real run |
| G31 | process | PRs #6–#11 merged with exact-head CI + secret scan + scope checks |
| G32 | NOT VERIFIED | no production release |
| G34 | NOT VERIFIED | handover not certified (owner instruction) |
