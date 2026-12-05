# 2026-12-05 D83 demo readiness (branch feat/d83-demo-readiness from main d1d9575)

Frontend only. Razorpay LIVE, CSP, auth/session and the D70 reader untouched. No deploy.

- [x] Diagnose: homepage card flash (shipped Coming Soon until 5 reads finish); new-mock form default 1; student folders already render (D77-1)
- [x] Fix: data-cards-pending + html.psu-js + 4 s fallback; Attempts allowed starts blank
- [x] vitest 1358/1358 (exit 0, no Errors line); build-pages 0 updated
- [ ] Headless Chrome 320/390/1440 on the owner's machine (no Chrome download possible in the cloud session)
- [ ] PR + CI green
- [ ] Production deploy (separate authorization)

# 2026-12-04 D82 owner full delete + Study resources drill-down (branch feat/owner-full-control-d82 from main f4353bb)

Migration 0033. Razorpay LIVE, auth/session, CSP and the D70 reader are untouched. Orders and audit rows are never deleted. No deploy.

- [x] 0033 + refusing .down.sql: drop 4 order product FKs, product_deleted anomaly, full course/mock delete, deleteImpact counts
- [x] SQL: test_0033 (9) + 0032 refusal tests run unwound to 0032; suite green
- [x] UI: deleteWarning dialogs (no fallback); Study resources 3 levels (subjects → chapters → 4 folders, Batch Upload in place)
- [x] JS: d82-owner-full-control.test.js (10); vitest 1352/1352; build --check
- [x] Headless Chrome 320/390/1440, light+dark, CSP enforced, axe WCAG 2.2 AA: 26/26 (tools/d82-release/owner_full_control_check.mjs)
- [x] DECISIONS.md D82-1…5
- [ ] PR + CI green
- [ ] Srinivas's written OK for D82-2 (attempt deletion) before 0033 touches production
- [ ] Production: backup → 0033 → deploy → probe (separate authorization)

Review: one known gap. test/ui-mock/resources.browse.sh (a manual gstack script) still drives the old dropdown UI; the new Playwright check replaces it.

# 2026-11-12 D63 Google sign-up + required profile (branch feat/google-signup-profile-20261112 from D59 production 9a56aad)

Phone OTP (D62: Auth0, MSG91, Worker tokens, migration 0026) cancelled by the client — nothing from it is used.
Production stays on deployment a7d68818 until a separate owner authorization.

- [x] Migration 0028 (profiles columns + my_student_profile/complete_my_profile + owner list/detail) and guarded rollback
- [x] SQL tests: validation, E.164, current session only, isolation, owners exempt, existing-student compatibility, owner masked list / audited record, rollback (19 new; suite 477/477)
- [x] Browser: /accounts/complete-profile/, sign-in routing gate, dashboard gate, owner Students tab fields (JS 1163/1163)
- [x] DECISIONS.md D63; option lists labelled pending client confirmation
- [ ] PR + CI green
- [ ] Development: apply 0028 to phase9-development; TEST deploy; hosted checks (anonymous/student/owner/isolation/mobile viewport)
- [ ] Real Google sign-up + returning login on TEST — needs a person with a Google account (cannot be automated honestly)
- [ ] Production: backup → 0028 rehearsal → owner-typed APPLY → deploy → post-deploy checks (separate authorization)

# 2026-10-22 Owner CMS CRUD completion (branch feat/owner-cms-crud from prod 37146d6)

Audit: tasks/cms-crud-audit-2026-10-22.md. Not combined with 0020/D46, D47 or Razorpay LIVE. No production change.

- [x] Phase 1a static audit + matrix; baseline vitest 935/935, SQL 278/278
- [ ] Phase 1b hosted cms-dev owner run of every matrix row (owner signs in by hand; disposable `crud-<tag>` records)
- [ ] F2 examination-folder helper + tolerant title matcher (D42-4 scope) → vitest + pages tests
- [ ] F1 homepage module cards / hero (needs client decision D48 first) → migration 0021 + SQL tests + rollback, API, CMS tab, homepage hydration with static fallback
- [ ] F3 draft previews (blog, mock student view) — only if approved
- [ ] Phase 5 full regression (vitest, SQL, Django), security regression, hosted browser re-run
- [ ] Deliverables: matrix, client CMS guide, prod deploy + rollback plan (separate guarded approval)

# 2026-09-30 execution plan (single implementation session; CMS first)

Authorised 2026-09-30 for **development/testing only** (no production, DNS, live Razorpay, purchases or
high-volume provider traffic). Branch `build/owner-cms-dev`, worktree `D:/financepsuguide-9b`.
Decisions: DECISIONS.md D22.1, D25.1, D25.2, D32. Dev migrations 0008–0011 approved (dev only).
Evidence is kept separate per environment: LOCAL / DEV (`phase9-development`) / CMS-DEV (Pages preview) / STAGING / PRODUCTION (blocked).

Order: A docs → B CMS C0–C7 → C cms-dev owner journey → D D32 (0011) → E k6 harness → F Razorpay test mode (0010) → G cms-dev regression → H staging prep.

## A. Documentation
- [x] D25.1 / REQ-CMS / checklist committed (25f9057)
- [x] D22.1 live catalogue, D25.2 CMS decisions, D32 approval recorded

## B. Owner CMS (REQ-CMS-01…10)
- [x] **C0 — content model, migration 0008** (SQL 134/134 incl. 40 new; rollback down/up + refusal tested) (SQL + tests + rollback; no UI):
      courses (edit, thumbnail key, publish/unpublish/archive, order); course↔subject many-to-many (ordered);
      subject/chapter edit, reorder, archive, hard-delete only if never used; resources: types
      Study Material / Summary / Mind Map / Previous Paper / Other (+ legacy MCQ/Model kept), description,
      display order, access Public / Signed-in / Entitled (default Unpublished + Entitled), versioned objects
      (`cms.asset_objects`) with atomic replacement + rights re-confirmation + restore, archive / delete-draft;
      optional paper metadata (name only required, D29); course price plans (validity, price, on-sale);
      entitlements with source `owner-grant`/`payment`, validity, reason, audit; one visibility/readability
      rule used by every student read; owner student search/access/grant/revoke/adjust; public catalogue read.
- [x] **C1 — Worker API** (vitest 326/326 incl. 71 new) for 0008 (owner routes, replacement flow, thumbnails with image signature checks, public cached catalogue per D22.1) + vitest
- [x] **C2 — Owner UI** part 1: courses + pricing + thumbnail, subjects/chapters (reorder/archive), resources (upload/replace/publish/order/archive), previous papers, students/access
- [ ] **C3 — Student/public side**: courses list + detail (plans), library by course → subject → chapter → resource, exact entitlement rule
- [ ] **C4 — migration 0009**: practice MCQs (chapter), mock tests (per-test rules, mock-only questions, course links, standalone price plans, mock entitlements), blog; + API + owner UI
- [ ] **C5 — blog pages** (list + permalink) and mock-test catalogue pages
- [ ] **C6 — hostile/security pass**: student cannot reach any owner route; key/answer leakage tests; upload limits
- [ ] **C7 — acceptance automation** (API-level journey + DOM tests) → dev apply 0008/0009 with backup → cms-dev deploy → hosted browser owner journey (REQ-CMS-10) with evidence

- [x] **P1 (2026-10-01) — real cms-dev owner journey** PASS (owner + student, real Worker/Neon/R2); fixed list-route
      router defect (`b88bf8f`); deploy order enforced (`749c712`). Evidence: `tasks/evidence/cms-dev-2026-10-01-p1/`.

## Release phases (client directive 2026-10-01) — P2 is ONE phase, split only for implementation

**P2 passes only when BOTH the owner authoring and the student consumption journeys work on cms-dev.**
Migration numbering in force (2026-09-30 plan): **0009** practice/mocks/blog · **0010** Razorpay · **0011** D32.
(The older C-slice numbering further down — 0009 pricing, 0010 questions/mocks, 0011 access/blog — is
superseded: pricing and access shipped in 0008.)

- [x] **P2a — migration 0009 + owner authoring/persistence** (LOCAL: 29ee29d, e3f20fa, 8908bfa) (REQ-CMS-05, 06, 07, 08; D23, D25.2 item 4)
  - [ ] Practice MCQ authoring/persistence (per chapter; options, correct answer, explanation; publish/unpublish; delete/archive)
  - [ ] Mock Test authoring/persistence (rules, questions + order, attempts, result/solution visibility, price plans, publish, course links)
  - [ ] Blog authoring/persistence (create, edit, publish/unpublish)
  - [ ] migration 0009 (+ rollback, up/down/up, SQL tests)
- [x] **P2b — student-facing experience** (LOCAL: 46dc22c) (REQ-WEB-03/04/05, REQ-DASH-02/03, REQ-COURSE-01/04/05, REQ-MOCK-01/02/04/05; D21, D22.1, D23)
  - [ ] `/courses/` catalogue + course detail (name, description, price/validity from the DB)
  - [ ] student library navigation: course → subject/book → chapter/topic, resources by type (incl. Study Material), entitlement-checked
  - [ ] Practice MCQ student experience (immediate feedback + explanation; no mock key leakage)
  - [ ] `/mock-tests/` listing + mock-test detail (course-linked + standalone, price, entitlement state)
  - [ ] attempt start/resume, answer save/autosave (IndexedDB + server checkpoint), submit, scoring/results, visibility rules, attempt limit
  - [ ] `/blog/` listing + post detail (unpublished → 404)
  - [ ] dashboard: My Courses and My Mock Tests link to the real pages
- [x] **P2 gate**: local ✅ 2026-10-01 (`tasks/evidence/local-2026-10-01-p2/`) → approved → dev 0009 ✅ → cms-dev `5cd3a732` ✅ → hosted owner + student ✅ (`tasks/evidence/cms-dev-2026-10-01-p2/`). Original line:
  STOP for approval → dev apply 0009 → cms-dev deploy → hosted owner + student journeys

## P6 — production integration (existing phase; items placed here 2026-10-01)
- [ ] **D29 previous-paper importer**: Drive dry-run; byte verification; idempotent import; no invented metadata;
      owner-entered metadata preserved; R2 upload; DB metadata creation; reconciliation counts/bytes; zero-failure
      report; production execution only with explicit production approval.
- [ ] Production dry-run / reconciliation / import of previous papers (needs the importer above)
- [ ] Production runbook/docs correction (production-integration blockers, resolve before P6):
  - docs bodies still describe Supabase where the implementation uses Neon (D31 added only banners)
  - obsolete `supabase db push` production instructions (DEPLOYMENT.md)
  - obsolete OCI/SSH `.github/workflows/nightly-backup.yml` (D18 removed the VPS)
  - conflicting migration-number references (resolved above for 0009–0011; old C-slice list kept only as history)
- [ ] Production deployment workflow + production `wrangler.toml` environment/config (none in repo yet)

## D–H (after the CMS gate)
- [ ] D32 rev 4 → migration **0011** test-first (T-1…T-11, mutations T-12, hosted T-12); widened P-3 parser; vitest failure reporting
- [ ] k6 `noCookiesReset: true`; tiny LOCAL readers run (401 = 0, cookie persists, 8/8 refusals, users deleted)
- [ ] Razorpay test mode, migration **0010** (orders from owner prices, webhook grant, 9 cases) — LOCAL ✅ 2026-10-01 (`tasks/evidence/local-2026-10-01-p3/`) → STOP for approval (dev apply + cms-dev)
- [ ] cms-dev regression (E1–E9, CMS journey, k6 L0; L1 only once readers are proven)
- [ ] Staging/capacity preparation (no high-volume runs without approval)

# Phase 9C–9H plan: move the approved Django features onto Neon + Cloudflare Pages

Status: **APPROVED** by the client on 2026-09-27 ("start with the existing approved migration plan").
9C done; next slice 9D-1.

Source of truth: DECISIONS.md D18–D31, TESTING.md §6.3 (slice gates), API.md, DATA_MODEL.md.
Parity oracle: the Django suite (575 tests) on `main` + the redesigned demo worktree (`314695b`).
Target: Neon `phase9-development` + Pages preview `phase9-dev` only. Production, `main`, DNS untouched.

## Guardrails carried into every slice (unchanged from 9B)

- [ ] Every new table: RLS on, no direct grants to `anon`/`authenticated`; reads/writes only via
      `public` SECURITY INVOKER wrappers → `app_private` SECURITY DEFINER functions with pinned
      `search_path` and explicit grants.
- [ ] Every protected function checks the `x-psu-session` nonce (D20/D31.2) via the existing
      `request_uid()` path (migration 0002), and fails closed with PSU01.
- [ ] Browser never trusted for score, deadline, entitlement or question membership (D21, D23).
- [ ] Formal mock answer keys never leave the database (D23); scoring only in SQL.
- [ ] Workers only for secret-bearing work (webhook, presign); ordinary reads go browser → Data API.
- [ ] No file bytes in Postgres; PDFs in private R2 only, 60 s presigned single GET (D11.4, D24).
- [ ] Each migration: SQL tests on throwaway PG 18 first, dry-run, then apply to `phase9-development`
      only with explicit approval; gitleaks + Django reference suite green at every gate.

## Reuse map

| Asset | Reuse | Notes |
|---|---|---|
| Neon Auth, proxy, claim, single session (9B) | **As is** | frozen at `phase-9b-freeze` |
| Design system `static/css/site.css` + redesigned markup | **Copy** | same Bootstrap 5.3.3 pin; Django template tags → static HTML / small JS render |
| Client JS: PDF viewer, practice UI, mock attempt UI, plan selector, checkout script | **Port** | same browser logic; data calls change from Django endpoints to Data API RPC / Worker |
| Data model (16 Django models, constraints) | **Re-express in SQL** | migrations 0003+ mirror DATA_MODEL.md constraints; `AttemptAnswer` → one snapshot per attempt (D21) |
| Business rules (access.py, attempts.py, payments.py, progress/D11.5) | **Rewrite as SQL functions** | Django code + tests are the spec; same lock-first order (`FOR UPDATE`) |
| Django tests (575) | **Oracle + test list** | each serverless slice ports the relevant cases to SQL/vitest/browser tests |
| Test harnesses (db/tests on PG 18, vitest, e2e_live) | **Extend** | add hosted-preview mode (browser UA, `--app`) to the live runner |
| Demo content (`_demo_content.py`) | **Port to a dev-only SQL seed** | `phase9-development` only, clearly synthetic |
| Django views/templates/allauth/admin | **Not carried** | Django stays reference/operator-only (D25) |

## Slices (fastest safe order = the approved 9C→9H order)

Estimates are rough engineering days for one developer, excluding waiting on approvals.

### 9C — shell + design (≈0.5 day) — REQ-WEB-06, ACC-01..04 (UI only)
- [x] Copy site.css; shared nav/footer partial rendered by a tiny build step; auth-aware nav.
- [x] Restyle existing 9B pages (login, signup, reset, verify, Google done, dashboard shell).
- [x] Gate: vitest + browser E2E auth/session tests (E1–E9 run locally against `phase9-development`;
      hosted-preview rerun happens when `phase9-dev` is redeployed).

### 9D-1 — catalog: home, courses, course detail, mock-test list/detail, blog (≈1.5 days) — REQ-WEB-*, COURSE-01..02
- [ ] Migration 0003: courses, pricing plans, books, chapters, mock tests, course↔mock links, blog posts
      (metadata only), RLS; published-only read function for the build.
- [ ] D22: public catalog is **static output built at deploy time** from Neon (build reads published
      rows with a read-only role on the operator machine / CI; publishing ⇒ rebuild).
- [ ] Dev seed with the demo content.
- [ ] Gate: seeded parity with Django (cards, prices "From ₹…", "3 / 6 / 12 months", counts), no drafts leak.

### 9D-2 — student dashboard + library + progress (≈1.5 days) — REQ-DASH-01..04, COURSE-03/04
- [ ] Migration 0004: enrollments, mock-test enrollments, chapter progress; `my_dashboard()`,
      `my_courses()`, `course_library(id)` with entitlement + D11.5 recently-accessed rule.
- [ ] Dev-only entitlement fixture (operator SQL on `phase9-development`) until 9G payments exist.
- [ ] Gate: parity counts/progress %, expired-course handling, cross-student denial.

### 9E — practice + mock tests (≈3 days) — REQ-COURSE-05, MOCK-01..05, D21, D23, D11.2
- [ ] Migration 0005: questions (key column never exposed), attempts with answer snapshot + sequence.
- [ ] Practice: entitled `practice_payload(chapter)` (D23 allows keys + explanations for practice only).
- [ ] Mocks: `start_attempt`, `checkpoint_attempt(seq)`, `submit_attempt` — lock row first, server
      deadline, idempotent submit, membership validated, score in SQL; client IndexedDB + 120 s checkpoint.
- [ ] Gate: SQL concurrency tests (parallel submit/checkpoint/deadline), browser attempt test.

### 9F — PDFs on R2 (≈2 days) — REQ-COURSE-03, D11.4, D15, D22, D24
- [ ] Private R2 bucket; D24 spike (Worker signing is the accepted fallback).
- [ ] Worker `POST /api/pdf/:chapter` → entitlement check via DB function → 60 s presigned GET.
- [ ] Port viewer (no download, print allowed, one GET, render from memory).
- [ ] Gate: expiry, bucket privacy, one-GET loading, viewer controls, Workers quota measured.

### 9G — Razorpay (≈2 days) — REQ-PAY-01..03, D11.1
- [ ] Migration 0006: orders; `app_private.process_razorpay_event()` (single transaction,
      `FOR UPDATE`, unique constraints); Worker webhook verifies HMAC, calls it as `psu_worker`.
- [ ] Grant only on exact `payment.captured` + `status == "captured"`.
- [ ] Gate: every API.md §2 case, parallel-webhook test, test-mode end-to-end on the preview.

### 9H — admin/content (scope depends on D25 decision) + previous-papers importer (D29)

### 9I / 9J — production integration, load/security/rollback (later; each needs explicit approval)

## Decisions needed before or during these slices

1. **Catalog build source (9D-1):** build static pages on the operator machine from a read-only
   Neon role (recommended now), or from GitHub Actions later (needs that role's URL as a GitHub secret).
2. **R2 enablement (9F):** Cloudflare may require a payment method on file to enable R2 even on the
   free tier — client decision; no purchase without approval.
3. **Razorpay test keys (9G):** needed from the client's Razorpay account (test mode only).
4. **Admin approach (9H, D25):** interim operator-only tool vs a client-operable admin page.
5. **Previous Papers access tier (D29):** still open; papers stay fail-closed until decided.

## Review

### 9C — shell + design (2026-09-27, branch `build/phase-9c-shell`)
- Shared header/footer in `serverless/partials/`, stamped into every page by `scripts/build-pages.mjs`
  (part of `npm run build`; pages are committed rendered). Catalogue nav links appear only once
  their page exists, so no dead links before 9D-1. `site.css` copied unchanged from the Django redesign.
- `nav.js`: signed-in/out links from the local session marker (UX only; authorization unchanged).
- All 8 pages restyled; every id read by `pages.js` kept (pinned by `test/shell.test.js`).
- Evidence: vitest 75/75 (was 39; +35 shell tests, +1 dashboard success test); SQL 39/39; branch guard 6/6;
  live E1–E9 on local proxy → Neon `phase9-development`: 36 PASS / 0 FAIL / 3 MANUAL (unchanged);
  real browser (gstack browse): signup page → verified test account → login page → populated
  dashboard, desktop 1366 and mobile 375 (no horizontal scroll, menu opens), nav Log out →
  0 live server sessions, `/dashboard/` → login, no console/CSP errors; gitleaks on staged files clean.
  Test account deleted.
- Not done in 9C: preview `phase9-dev` not redeployed (keeps the accepted 9B build live until approved).

### Audit + backup (2026-09-27)
- Backups (outside every repo, not committed): `D:\financepsu-backups\2026-09-27\` — Neon
  `phase9-development` (11 tables), Django `finance_psu_dev` and `finance_psu_demo` (31 tables each),
  local demo R2 files; `SHA256SUMS`. `pg_restore --list` verified each dump.
- Neon architecture confirmed live: branch `phase9-development`, PG 18.6, Data API on (Neon Auth provider).
- Docs still mention Supabase (API 9, ARCHITECTURE 13, DATA_MODEL 6, DEPLOYMENT 11, REQUIREMENTS 15,
  SECURITY 10, TESTING 7; DECISIONS 46 are history superseded by D31) — needs a docs pass.
- No production domain is recorded anywhere in `/docs` — needed from the client for 9I.

---

## CMS-dev remediation (client directive 2026-09-28 00:40) — branch `build/owner-cms-dev`

Scope: cms-dev preview + Neon `phase9-development` + R2 `finance-psu-content-dev` only. No production,
main domain, DNS, live payments or merge to `main`.

- [x] 1. Record owner-confirmed manual E3/E6/E7 (NOT automated) in evidence + CL-12; matrix refresh.
- [x] 2. Commit tested state (e2e_live `--app`, evidence, matrix) after gitleaks on staged files.
- [x] 3. Fix findings (tests first where testable):
  - [x] F2 viewer (CL-15, D11.4/D15): port the Django PDF.js 6.3.289 reader (self-hosted, SRI-verified
        bytes) → `/library/read/?id=` renders from memory; toolbar prev/next/zoom/fullscreen/print, no download.
        Owner preview uses the same reader. → vitest page checks + headless render screenshot.
  - [x] F4 hierarchy (CL-04): `safePublicAsset` keeps subject/chapter titles; library groups subject → chapter;
        owner list shows Subject / Chapter. → cms-core test.
  - [x] F6 shared resource (CL-09): owner-UI "Link to course" control + linked-course names per document.
  - [x] F3 access label: migration 0004 `cms_student_readable()` + `GET /api/assets/readable`;
        library shows "Course access required" instead of Open PDF. → SQL + worker tests.
  - [x] F5 preview status: success message after Private preview.
  - [x] F1 displaced wording (D20): migration 0004 records superseded nonces (trigger, no change to frozen
        9B claim code); CMS Worker answers 409 SESSION_CONFLICT for a displaced nonce. → SQL + worker tests.
- [x] 4. Apply 0004 to `phase9-development` (dry-run first), redeploy cms-dev, rerun hosted browser + negative
       tests + E1–E9.
- [x] 5. Production-isolation audit, read-only only.
- [x] 6. Keep test accounts/content until regression passes; then revoke temporary owner grant, clean up.
- [x] 7. Report: matrix, client decisions, next priorities.

### Review (2026-09-28)

- Commits: `368ee22` (evidence + owner-confirmed E3/E6/E7), `e4fc36a` (F1–F6 fixes + 0004). Deployed
  `94334018` to the `cms-dev` alias only. Migration 0004 applied to `phase9-development` only (dry-run first).
- Gates: vitest 174/174, SQL 74/74 (mutation-probed), Django 549 OK, gitleaks clean on changed paths.
- Hosted regression: all six findings PASS; 12 negative checks PASS; E1–E9 36/0. Evidence:
  `tasks/evidence/cms-dev-2026-09-28-regression/`.
- Isolation audit (read-only): no production deployment or bindings; production bucket empty; all buckets
  private; production Neon compute idle since before this work.
- Cleanup: owner grant revoked (verified 403), run `f20e9a` accounts/content/R2 object deleted
  (verified empty), `cms.audit` kept. Local password copies deleted.
- Matrix: CL-07, CL-09, CL-12 PASS (dev); CL-06, CL-10 BLOCKED on client; rest PARTIAL.

---

## Approved next development stage (client directive 2026-09-28 ~19:00 IST) — branch `build/owner-cms-dev`

Scope: `cms-dev` preview alias, Neon `phase9-development`, R2 `finance-psu-content-dev` only. No production,
main domain, DNS, live payments, approved client material, push or merge.

- [x] S1. Deploy `cc5ccf0` (JPEG 2000/JBIG2 fix `306e98b`) to `cms-dev` only; record deployment id;
      keep `94334018` (`e4fc36a`) as known-good rollback target (not deleted). → alias serves new reader files.
- [x] S2. One temporary audited owner grant (`neon_dev.py grant-owner --by <approver>`); disposable verified
      `@example.com` accounts; labelled synthetic JPEG 2000 / JBIG2 fixtures. Revoke + remove immediately after S3.
- [x] S3. Hosted tests: authorized render (JPX, JBIG2), print, no Download, unauthorized denial, unpublish,
      single session. Screenshots + actual results → `tasks/evidence/cms-dev-2026-09-28-jpx/`.
- [x] S4. Profile Worker CPU per route (local `wrangler pages dev`), optimize the hot path; PDFs stay behind
      the authenticated Worker (no direct R2 links). → vitest + before/after timings.
- [x] S5. `Cache-Control: immutable` for version-pinned `/static/vendor/pdfjs-6.3.289/*` only (never `/api/*`);
      tap targets ≥ 24 px; retest 375 px layout on the redeployed preview.
- [x] S6. CSP unchanged (no `wasm-unsafe-eval`); document the JPEG-export alternative.
- [x] S7. F1/F3 production recommendations R1/R2: exact migration diff, rollback, security implications —
      document only, no production migration.
- [x] S8. Acceptance matrix + per-subtask report (time, commit, tests, evidence).

### Review (2026-09-28 19:03 → 2026-09-29 00:55 IST)

| Subtask | Completed (IST) | Commit | Tests | Evidence |
|---|---|---|---|---|
| S1 deploy fix to cms-dev | 09-28 19:07:36 | `cc5ccf0` deployed → `790f00ca` (rollback `94334018` kept); record `058e76d` | alias SHA-256 = local; CSP unchanged; vitest 176/176 | `tasks/evidence/cms-dev-2026-09-28-jpx/hosted-jpx-jbig2-results.md` |
| S2 owner grant + synthetic fixtures | grant 19:12:03; revoke 22:56:32; cleanup 22:59:20 | `058e76d` | baseline = after-cleanup counts; R2 key absent | same file, "S2" + "Cleanup" |
| S3 hosted tests | 09-28 22:55 | `058e76d` | 15/15 PASS (render, print, no Download, denial, unpublish, single session) | same file, `screenshots/J01–J14` |
| S4 CPU p99 | code 09-28 23:39; hosted 09-29 00:04 | `91f70d1`, evidence `cead44d` | neon-http 12 + vitest 188/188; real-endpoint check; E1–E9 36/0; CF p99 10.80 → 8.23 ms | `tasks/evidence/perf-2026-09-28/cpu-profile.md`, `hosted-after.md` |
| S5 caching + tap targets | code 09-28 23:55; deployed `bea875f9` 23:58:52; retest 09-29 00:06 | `8f892b6`, evidence `cead44d` | build-config 5 + vitest 193/193; served headers; 375 px 30–31 px | `perf-2026-09-28/hosted-after.md`, `screenshots/M-375-*` |
| S6 CSP / JPEG alternative | 09-29 00:14 | `41e426b` | CSP guard test | `tasks/content-acceptance/JPEG2000-CSP-DECISION.md` |
| S7 R1/R2 | 09-29 00:52 | `d984b6d` | SQL 79/79 (PG 18.6, incl. 4 for 0005); R1a patch 194/194 then reverted | `tasks/reviews/0004-production-r1-r2.md`, `R1-worker-nonce-lookup.patch`, `serverless/db/proposed/` |
| S8 matrix + report | 09-29 00:58 | this commit | — | `tasks/ACCEPTANCE_MATRIX.md` |

Disclosures: session interruption 19:17–22:45 kept the temporary owner grant live ~3.5 h longer; one S4
commit was made before a gitleaks finding was read (false positive, pre-existing dummy password in
`measure-quota.mjs`, not in the commit) — later commits are gated. Production, main domain, DNS, payments,
client material untouched; nothing pushed or merged.

---

## Next stage — development only (client directive 2026-09-29 ~01:30 IST) — branch `build/owner-cms-dev`

Scope: `cms-dev` preview, Neon `phase9-development`, dev R2. `cms-dev` and `phase9-dev` stay working; no
production, DNS, push/merge, client content or payments.

- [x] N1. R1: review the patch, apply in dev; regression: Google login start, password recovery, session
      validation, anonymous public requests.
- [x] N2. R2: review 0005; verified dev backup; apply to `phase9-development` only; measure; rehearse rollback.
- [x] N3. Rate limiting: verify plan availability, pages.dev coverage, sensitive routes → proposal only.
- [x] N4. P5: print layout fix; print-layout + reader-security regression.
- [x] N5. PDFs stay Worker-streamed; CPU/quota measured over a whole day (script + result).
- [x] N6. Proposal: automatic expiry / independent cleanup for temporary dev owner grants.
- [x] N7. Per-subtask report + acceptance matrix.

### Review (2026-09-29 01:30 → 04:05 IST)

| Subtask | Completed (IST) | Commit | Tests | Evidence |
|---|---|---|---|---|
| N1 R1a in dev | code 01:55; hosted 02:17 | `4310128` (+ evidence `1e87572`), deployed `aa760ab2` | vitest 194/194; hosted E1–E9 36/0 (incl. E6 recovery, E7 Google start); displaced browser → `session_conflict`; anonymous public 200, cookie-less/forged 401 | `tasks/evidence/r1-2026-09-29/` |
| N2 R2 / 0005 | backup 02:37:58; applied 02:40:29; post-rehearsal 02:45:21 | `5da4ead` | SQL 79/79; restore digest-identical (21 tables) before and after; E1–E9 36/0 after apply | `tasks/evidence/r2-2026-09-29/`, backup `D:\financepsu-backups\2026-09-29\` |
| N3 rate limiting | 03:08 | `1f84de5` | docs + read-only API verified | `tasks/reviews/rate-limiting-proposal.md` |
| N4 P5 print | code 02:05; hosted 02:15 | `66304a2` (+ `1e87572`) | print 24/24 one sheet (control reproduces bug); vitest 196/196; hosted reader denial checks | `tasks/evidence/p5-print-2026-09-29/` |
| N5 whole-day usage | 03:47 | `18ddb55` | 24 h report; p99 18.61 → 8.37 ms (split at fix) | `tasks/evidence/usage-day-2026-09-29/` |
| N6 owner-grant expiry | 04:00 | `811b195` | SQL 8/8 new, mutation-probed; suite 87/87 | `tasks/reviews/owner-grant-expiry-proposal.md` |
| N7 matrix + report | 04:05 | this commit | — | `tasks/ACCEPTANCE_MATRIX.md` |

Disclosures: one unexplained single vitest failure right after a mutation-check file swap (8 clean reruns
after); the whole-day numbers are test traffic only; zone ruleset contents unreadable with the wrangler token.
No owner grant was used in this stage. Production, DNS, payments, client content untouched; nothing pushed.

## Owner CMS — REQ-CMS-01…10 (D25.1, 2026-09-30) — branch `build/owner-cms-dev` — **AWAITING CHECK-IN**

Release-blocking, first priority (D25.1 order: CMS → mock engine → Razorpay test E2E → D32 → k6 → prod).
Done = the REQ-CMS-10 browser journey passes on hosted `cms-dev` with evidence. CRUD alone is not done.
Target: Neon `phase9-development` + Pages preview `cms-dev` only. Each migration: PG 18 SQL tests first,
dry-run, apply to dev only with explicit approval (guardrail), rollback file, gitleaks-gated commit.

### Design baselines (from D25.1; change on request)
- Hierarchy: `cms.course_subjects(course_id, subject_id, sort_order)`; subjects/chapters keep `sort_order`,
  gain `archived_at`. Student order = sort_order, then title.
- Resource kinds: add `STUDY_PDF` (Study Material/Notes) and `OTHER_PDF`; keep SUMMARY/MIND_MAP/PAPER and the
  existing MCQ_PDF/MODEL_PDF (CL-04/05). Add `description`, `sort_order`, `archived_at`.
- Replace: new table `cms.asset_files(id, asset_id, storage_key, sha256, byte_size, created_at, superseded_at)`;
  key `<env>/assets/<asset_id>/<file_id>.pdf` (server-generated; CHECK ties key to ids). Asset points to its
  current file; old objects kept and reported, never overwritten. Lock asset FOR UPDATE + version CAS.
- Papers: relax 0003 validation to D29 — only the name is required; paper number, organization/exam,
  exam date/year optional; duplicates allowed.
- Question bank: `cms.questions(scope practice|mock, chapter_id, stem, options, correct_option, explanation,
  sort_order, status)`. **Mock-scope questions never appear in a practice payload** (otherwise D23 practice
  keys would leak formal mock keys). Mock: `cms.mock_tests(title, classification subject|exam, subject_id/
  exam_tag, duration_minutes, marking jsonb, attempt rule jsonb, status)`, `cms.mock_test_questions`,
  `cms.course_mock_tests`. Marking fields stored now; engine semantics wait for A1.
- Pricing: `cms.price_plans(course_id XOR mock_test_id, validity_days, price_paise, on_sale, archived_at)`;
  one server function `app_private.price_for_order(plan_id)` is the only source create-order may use.
- Access: `cms.entitlements` gains `expires_at`, `reason`, source `owner-grant`; `cms.mock_entitlements`
  mirrors it. Grant/revoke/adjust audited. Student lookup by exact email (no listing of all users).
- Blog: `cms.blog_posts(slug unique, title, body, status, published_at)`.
- Thumbnails: JPEG/PNG/WebP by magic bytes, ≤ 2 MB, key `<env>/thumbs/<course_id>/<file_id>.<ext>`,
  served through an owner/public-safe Worker path (thumbnails are public catalogue data, not premium).
- Every new function: `app_private` SECURITY DEFINER, pinned search_path, EXECUTE to psu_worker only,
  re-checks owner + current session nonce (`cms_actor`), audit row per mutation.

### Slices (rough dev days, excluding approval waits)
- [ ] **C0 (0.5)** Paper validation fix (D29 conflict) + STUDY/OTHER kinds + description/sort — validation.mjs,
      SQL CHECKs. Tests: vitest validation cases; SQL constraint tests.
- [ ] **C1 (1.5)** Migration 0008 `cms_catalog_edit`: course edit/status/archive/thumbnail, course_subjects,
      subject/chapter edit/archive/reorder, asset edit/reorder/archive/hard-delete-draft, asset_files + replace.
      Tests: SQL (owner-only, stale session PSU01, student 42501, version conflict, archive hides, replace
      serves new key, hard delete refused when published/linked); vitest router + service.
- [ ] **C2 (1)** Migration 0009 `cms_pricing`: price_plans + owner CRUD + `price_for_order`; catalogue shows
      "From ₹…" and validity. Tests: browser amount ignored; off-sale plan refused; price change leaves orders alone.
- [ ] **C3 (1.5)** Migration 0010 `cms_questions_mocks`: question CRUD (practice/mock scope), mock-test editor
      data, course links; practice payload function (entitled, practice scope only) + practice page with the
      Django feedback behavior. Tests: mock keys absent from every student-reachable function (hostile SQL),
      practice feedback parity with Django cases.
- [ ] **C4 (1)** Migration 0011 `cms_access_blog`: student lookup, access view, grant/revoke/adjust
      (course + mock, expiry), blog CRUD + public blog pages. Tests: student cannot look up anyone; expired
      grant denies; audit rows written.
- [ ] **C5 (1.5)** Admin UI rebuild (`/admin/`): sections Courses (edit, price plans, subjects order,
      publish), Library (chapters, resources, upload/replace/archive), Papers, Questions, Mock tests, Blog,
      Students & access, with a publish-status board. Bootstrap + plain JS (NFR-02). Tests: DOM tests honoring
      real form semantics (lessons 2026-09-27, 2026-09-29).
- [ ] **C6 (0.5)** Student side: library order/archived/replacement, catalogue price, practice entry.
- [ ] **C7 (1)** REQ-CMS-10 hosted journey on `cms-dev`: scripted with `/browse` (exact refs only, lessons
      2026-09-28), a client-style owner account and a test student; evidence under `tasks/evidence/cms-journey-*`.
      Then a CMS security review (student token against every `/api/admin/*` route) and a checklist update.

### Questions for the check-in
1. D22 says the public catalogue is static and rebuilt on publish; today's `/api/catalog` is dynamic. Pick:
   (a) keep D22: publish triggers a Pages deploy hook automatically (a few minutes' delay; counts toward
   Pages build quota), or (b) amend D22: dynamic public catalogue read with a short edge cache.
2. Replacing a published resource: keep it published if the owner re-confirms the rights attestation in the
   replace dialog (the student sees the new file at once), or unpublish until re-approved (the current CL-14 rule)?
3. Approval to apply 0008–0011 to `phase9-development` and redeploy `cms-dev` slice by slice.

## P4 — D32 rev 4 limiter (approved 2026-09-30; clarification C1 2026-10-04) — branch `build/owner-cms-dev`

REQ-ACC-01..04, DECISIONS.md D32 (+C1). Spec `tasks/reviews/D32-security-spec-rev4.md` (§1B = C1 + implementation notes).

- [x] Pre-checks: no migration 0012 existed; 0013 applied and not renumbered; spec surface located
- [x] Failing tests first: `db/tests/test_d32_limiter.py` (71), `test_d32_concurrency.py` (15), `test/d32-worker.test.js` + parser/page cases
- [x] Migration `0012_d32_limiter.sql` + rollback; full SQL suite green
- [x] Worker: `lib/d32.js`, `auth-proxy.js` (sign-in, e-mail actions, reset), `session-claim.js` (C1 handoff → trusted-device cookie)
- [x] UI: `psu-auth.js` accepts waits up to 86400 s; `pages.js` "about N hours"; 503 limiter message
- [x] Mutation probes: SQL 13/13, Worker 11/11 caught
- [x] Physical footprint measured locally (PG 18.6): 218 B/row ≈ 208 MB at 1,000,000 rows (staging re-measure stays T-13)
- [x] Full local gate — LOCAL PASS (evidence `tasks/evidence/local-2026-10-04-p4-d32/`); live guard blocked: TCP 5432 to Neon times out from this network
- [ ] Encrypted pre-0012 dev backup + restore rehearsal (step 13 = 0012 up/smoke/down/up on real dev data)
- [ ] Apply 0012 to `phase9-development` + `verify_0012_dev.py`
- [ ] Owner creates Preview secrets `D32_KEY_SECRET`, `D32_DEVICE_SECRET` (D30); guarded cms-dev deploy refuses without them
- [ ] Hosted auth smoke (T-12, small and spaced) + E1–E9

## Mobile-first homepage — 2026-11-08

- [x] Preserve approved content, CMS and routes on an isolated design branch.
- [x] Implement single-column phone layout, readable type, larger controls and one primary CTA.
- [x] Verify 375px and responsive/large-text cases, generated shell and focused regressions.
- [x] Record evidence and audit limitations in [review report](mobile-first-20261108/README.md).

Review: local implementation complete. Production, D59, database, payments and authentication unchanged.

## Separate mobile-first production release preparation — 2026-11-08

Baseline: 93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830. Rollback: 59b06198-ec10-4f55-9614-2d7cce1516a1. REQ-WEB-01/03/06, NFR-02; preserve D60/D61 and approved copy.

- [x] Compare exact source scope; preserve D60/D61 and exclude D59/D62.
- [x] Resolve material audit defects and explicitly classify every remaining kit finding.
- [x] Verify 320/375/768/1440/1920, themes, 200% text, keyboard, touch, WCAG2.2AA, links and signup/course contracts.
- [x] Review separate release guard and negative controls without altering legacy pins.
- [ ] Commit reviewed source/evidence, push design branch and obtain successful exact-SHA CI.
- [ ] Run guarded check-only preflight; report exact deployment command and owner confirmation gate.

Plan review: no production writes or migration; public HTTP and production metadata/ledger checks are read-only. Browser fixtures use local disposable UI state. Existing auth/payment code and production secrets remain unchanged.

Release preparation review: 463 local browser assertions pass; 1113 JavaScript regressions pass; 8 separate and 8 legacy guard controls pass. Generic audit remains 34 FAIL / 10 WARN with explicit per-group dispositions and owner-visible requirement conflicts. Final candidate/CI/preflight evidence is kept outside the commit, preserving exact-SHA identity; pending release steps are tracked there.

## Mobile imagery and integrity remediation — 2026-11-08

REQ-WEB-01/03/06, NFR-02; latest owner directive requires exact original client imagery on all four cards, including Coming Soon. No production mutation without separate authorization; no D59/D62/DB/auth/payment changes.

- [x] Preserve incident evidence and compare Git/build/immutable/custom-domain HTML.
- [ ] Prepare verified rollback; obtain owner confirmation before execution.
- [x] Diagnose exact transformation; regression-test narrow normalization with negative controls.
- [x] Locate original client assets and prove hashes/section associations; stop for any missing asset.
- [x] Restore original imagery and retain approved copy, labels, links and nine CMS fields.
- [x] Capture before/after375/768/1440 and verify all required widths/themes/200% text, accessibility, image integrity/loading/performance.
- [x] Refresh generic design audit honestly; retain explicit unresolved findings.
- [ ] Commit/push new candidate and pass exact-SHA CI, source-integrity and release negative controls.
- [ ] Run guarded check-only preflight after production-safety prerequisites; report GO/NO-GO.

Plan review: work occurs on a new branch from the failed candidate, preserving its immutable evidence. Production rollback and any replacement deployment each require explicit owner confirmation. Original image bytes/associations prevail over generic design-kit rules and outdated image-hiding tests.
