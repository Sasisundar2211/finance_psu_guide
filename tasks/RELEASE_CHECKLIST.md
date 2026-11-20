# Release checklist: Finance PSU Guide serverless production (evidence-backed)

Maintained per the client directive of 2026-09-29.

**Status values:** PASS (dev) · PASS (prod) · PARTIAL · FAIL (missing) · BLOCKED (decision or approval) · UNVERIFIED.
- A row may say **PASS (prod)** only with production evidence.
- Development evidence never upgrades a production row.
- Last updated 2026-09-30 15:30 IST (D25.1 owner-CMS requirement recorded). Branch `build/owner-cms-dev`, development build `2ec3edd`.

**Launch status: NOT READY. No public launch.** No production deployment, production migration, paid resource, DNS change or live payment has been made or authorized.

## 1. Hard release gate (directive §7)

| # | Condition | Dev | Prod | Evidence / blocker |
|---|---|---|---|---|
| G0 | **Owner CMS: REQ-CMS-10 browser journey passes (D25.1, release-blocking, first priority)** | FAIL | FAIL | Only part of REQ-CMS-01/02/03 exists (§2a). CRUD/API existence is not a pass |
| G1 | All required functionality in the production codebase | FAIL | FAIL | Missing: owner CMS (G0), mock tests, practice MCQs, payments, catalogue/detail, My Mock Tests, D32 (audit §1) |
| G2 | Critical dev, integration, security, hosted tests pass | PARTIAL | — | vitest 234/234, SQL 94/94, ops 43/43, hosted E1–E9 36/0 (cms-dev `77ce7d6c`). Missing features have no tests |
| G3 | Migrations, permissions, backup/recovery | PARTIAL | FAIL | 0001–0005, 0007 on dev with rollbacks; backup jobs built but not enabled; no production environment |
| G4 | D32 and final Cloudflare config approved and verified | PARTIAL | BLOCKED | D32 approved 2026-09-30 (DECISIONS.md D32), not yet implemented; Cloudflare config B2–B3 |
| G5 | Provider approvals | BLOCKED | — | Neon request awaiting your authorization (B4) |
| G6 | 5,000-user workload and sustained stages pass | BLOCKED | — | Needs C1–C4, the E1 budget, staging accounts, and the features themselves (G1) |
| G7 | Authentication and shared-IP tests to the agreed peak | BLOCKED | — | B2, B4 and Neon's reply |
| G8 | Complete approved mock-test workload passes | BLOCKED | — | A1 (mock spec), then the engine |
| G9 | Hosting capacity and ongoing charges approved | BLOCKED | — | Decision sheet E2 |
| G10 | Production smoke tests after deployment | — | BLOCKED | No production environment |
| G11 | Client's explicit final launch approval | — | NOT GIVEN | — |

## 2. Features (REQ → serverless implementation)

| Area | REQ | Dev status | Evidence | Next step |
|---|---|---|---|---|
| Sign-up, verify, login, reset, Google | REQ-ACC-01..04 | PASS (dev) | E1–E9 36/0 on `77ce7d6c` | Production smoke at 9I |
| Single active session | REQ-ACC-03, D20 | PASS (dev) | E5, R1a evidence | — |
| 429 countdown + resend fix (P3) | proposal P-3 | PASS (dev) | `tasks/evidence/p3-*`, `f6e07bb`, `c1bced0`, `ac2e41e` | — |
| Upstream timeouts, fail-closed | directive §5 | PASS (dev) | `2ec3edd`; vitest 234/234; E1–E9 36/0 | Staging fault injection (runbook §1A) |
| Per-account limiter D32 | D32 (approved 2026-09-30) | FAIL (not built) | `tasks/reviews/D32-security-spec-rev4.md` | T-1..T-12, migration 0011 |
| Owner CMS, hierarchy, publish rules | REQ-COURSE-01, D25 | PASS (dev) / PARTIAL | CL-02/04/07/08/09/14 | Real content (A5) |
| PDF reader, no download, print | REQ-COURSE-02/03 | PASS (dev) | CL-15 | — |
| Entitlement-scoped access | REQ-COURSE-04 | PARTIAL | 0004 tests; operator grants only | Payments (A3) |
| My Courses | REQ-DASH-02 | PASS (dev), empty state hosted | `d64a74d`, `tasks/evidence/my-courses-2026-09-29/` | Populated hosted check needs an owner grant |
| My Mock Tests / recent / progress | REQ-DASH-01/03 | FAIL (missing) | — | After A1 |
| Catalogue + course detail (prices, counts) | REQ-COURSE-05, catalogue | FAIL (missing) | — | A3 |
| Practice MCQs | REQ-COURSE-05, REQ-MOCK-01 | FAIL (missing) | — | A2 |
| Timed mock tests | REQ-MOCK-01..05, D11.2, D21, D23 | FAIL (missing) | API.md §10.4 contract only | Engine build; rules are owner data (D25.2) |
| Payments (Razorpay order + webhook, idempotent) | REQ-PAY-01..03, D11.1 | PARTIAL | **Webhook verification core built** (`serverless/lib/razorpay-webhook.js`): raw-body HMAC, event **and** status, 400/200/503 per API.md §2; 21 unit tests, 4 mutations caught. Not routed: orders/enrollment schema + grant function await A3 | A3 + Razorpay test keys |
| Question/test admin | REQ-MOCK-03, REQ-CMS-05/06 | FAIL (missing) | — | CMS plan (`tasks/todo.md`); rule values A1 |
| Previous papers | D29, REQ-CMS-04 | FAIL (missing) | Metadata only; fails closed | CMS upload/edit (REQ-CMS-04); per-paper access policy (D25.2) |

## 2a. Owner CMS (REQ-CMS-01…10, D25.1): gap against the requirement

The status column reflects the code on `build/owner-cms-dev` as of 2026-09-30.

| REQ | Requirement | Dev status | What exists / what is missing |
|---|---|---|---|
| CMS-01 | Courses/packages | PARTIAL | Exists: create (title, description, generic/exam-specific). Missing: edit/rename, thumbnail, price, validity, course publish/unpublish, archive |
| CMS-02 | Hierarchy | PARTIAL | Exists: create subject and chapter. Missing: course↔subject link, edit, delete/archive, reorder |
| CMS-03 | Document resources | PARTIAL | Exists: upload draft PDF, rights clearance, publish/unpublish, link to course. Missing: Study Material and Other types, description, display order, replace file, archive/delete, metadata edit after publish |
| CMS-04 | Previous papers | PARTIAL | Exists: `PAPER_PDF` upload. Its validation requires a paper number and company/exam, which conflicts with D29's "invent nothing". Missing: optional fields, edit, replace, archive; student access A4 |
| CMS-05 | Practice MCQs | FAIL (missing) | No question tables, editor or serverless practice |
| CMS-06 | Mock-test editor | FAIL (missing) | — |
| CMS-07 | Pricing | FAIL (missing) | No price/plan data; no create-order |
| CMS-08 | Blog, student lookup, access grant/revoke, status | FAIL (missing) | Grants are operator-only (`neon_dev.py grant-entitlement`) |
| CMS-09 | Security boundary and uploads | PARTIAL | Exists: owner and session check in every SQL function; PDF signature/size; server keys. Missing: image validation; per-type limits |
| CMS-10 | Browser owner journey | FAIL | Not runnable until 01–09 exist |

## 3. Security

| Item | Dev | Prod | Evidence |
|---|---|---|---|
| Code review of the built serverless surface | PASS (dev) | — | `tasks/reviews/security-review-serverless-2026-09-29.md`; S1 fixed `2f89c0c` |
| Secret scanning gate on every commit | PASS | — | gitleaks on the staged diff, non-zero-bytes check (lessons 2026-09-29) |
| RLS, grants, SECURITY DEFINER placement | PASS (dev) | FAIL (no prod DB) | SQL structure and hostile-privileges tests |
| HSTS, `allow_localhost` off | — | BLOCKED | Decision sheet B5 |
| Review of mock, payments and admin code | — | — | Not built |
| Owner-CMS boundary: student cannot reach any CMS endpoint or private data; upload type, size and key rules (REQ-CMS-09) | PARTIAL | — | 0003 + 0008 owner functions tested in SQL; C1: every 0008 owner route refuses a student before any body is read (vitest); PDF/image signature, size, server keys. Residual: an anonymous Public-PDF request costs 1 DB lookup (D22.1) |

## 4. Operations

| Item | Dev | Prod | Evidence / missing |
|---|---|---|---|
| Nightly DB backup (D26) | PARTIAL | FAIL | `500d4fb`; rehearsed with a stub upload; needs client secrets and bucket |
| Weekly R2 content copy (D26) | PARTIAL | FAIL | `3ef61a5`; fake-client tests only |
| Restore rehearsal | PASS (dev) | FAIL | Digest-identical on dev; production rehearsal at 9I (runbook §1A) |
| Deploy rollback | PARTIAL | FAIL | cms-dev only |
| Alerts | FAIL | FAIL | None configured (D2) |
| RTO/RPO | proposed | not demonstrated | Runbook §1 / §1A |

## 5. Capacity

| Item | Status | Evidence |
|---|---|---|
| Capacity contract and targets | BLOCKED | C1/C2 |
| k6 implementation | READY (tooling), 1 open issue | `serverless/loadtest/`, `k6 inspect` 7/7. Real-app local contract run: smoke 8/8 OK; **readers cookie-persistence issue open**; auth stages not measurable locally (`tasks/evidence/k6-local-2026-09-30/`) |
| Staging environment | BLOCKED | Separate Cloudflare account, Neon project, R2 bucket (E1) |
| L0–M2 and the 60-min 5,000 hold | NOT RUN | — |

## 6. Current release blockers (CMS-first order, D25.1; updated 2026-09-30)

1. **Owner CMS (G0, REQ-CMS-01…10).** Build the missing CMS parts (§2a) and pass the REQ-CMS-10 browser owner journey on hosted `cms-dev`, with evidence. Engineering work; the dev owner account is provisioned once as a setup step (REQ-CMS-09 note).
2. **Mock-test engine (REQ-MOCK-01..05, D21, D23).** Timed attempts, autosave, lock-first submit and server-side scoring, driven by the per-test rules the owner enters in the CMS.
3. **Razorpay test mode end-to-end (REQ-PAY-01..03, REQ-CMS-07).** Needs owner-entered prices (item 1) and the client's Razorpay **test** keys as Pages Preview secrets.
4. **D32 implementation (T-1…T-12).** Needs `D32_KEY_SECRET` and `D32_DEVICE_SECRET` as Pages Preview secrets (client) for the hosted T-12.
5. **k6:** fix the readers cookie harness, then L0/L1. Authentication stages still wait on the Neon request (B4).
6. **Capacity contract, targets and k6 approval (C1–C4)**, plus the one-time **$20 budget** and staging accounts (E1).
7. **Production environment (9I):** recurring hosting costs (E2), alerts (D2), HSTS and `allow_localhost` off (B5).
8. **Production acceptance:** security checks and the REQ-CMS-10 journey again with the client's own owner account (DEPLOYMENT.md §10.5), then the 5,000-active-user validation before scale launch.

## Production release checklist — D47 / D48 (updated 2026-10-26 22:45 IST)

The sections above are the 2026-09-30 baseline and are kept for history. This section is current for the next
production releases. PASS (prod) needs production evidence; development or tooling evidence never upgrades it.

| # | Control | D47 `2d9c6c9` | D48 `a13a1d0` | Evidence |
|---|---|---|---|---|
| R1 | Reviewed source = tested source | `cebba2a` (cms-dev accepted) + live-off patch only (patch-id) | `serverless/` = `e436698` (cms-dev `45d6f3c1`) + live-off patch only | guards 1/1c |
| R2 | Remote CI green on the release tree | 40365147910 (`b6074d2`, tree-identical) | 40364724795 | `ci-cd-evidence-2026-10-26.md` |
| R3 | Full regression | vitest 956/956 | vitest 1015/1015; SQL/Django on `main` | dry-run logs |
| R4 | Database prerequisite | none (ledger 20/0 recorded) | 0021 applied + verified 2026-10-26; ledger 20/0 | guard 1b |
| R5 | `RAZORPAY_ALLOW_LIVE = "false"` in the release | PASS (guard 2 + patch-id) | PASS | `test_gates.sh` 44/44 |
| R6 | Razorpay key mode verified | **UNVERIFIED** (owner) | **UNVERIFIED** | — |
| R7 | 0 production price plans | PASS (read-only) | PASS (read-only) | guard 3b |
| R8 | Release order | first | after D47 is deployed + accepted (guard 1d PENDING) | — |
| R9 | Rollback target recorded | `137d252e` (`37146d6`) | the D47 deployment | guard 5 |
| R10 | Deploy authorization | **NOT GIVEN** | **NOT GIVEN** | — |
| R11 | Post-deploy | README smoke plan + `check_live_flag.py 2d9c6c9` → `"false"` | README §4 + `check_live_flag.py a13a1d0` | — |
| — | Result | **NO-GO** (R6, R10) | **NO-GO** (R6, R8, R10) | |

Other production controls: HSTS staged plan (Stage A ready, owner; includeSubDomains blocked on DNS export);
backups NOT PASS (credentials, real run, restore, schedule outstanding); LIVE payments not activated.

### Update 2026-10-26 23:10 IST

- R5 also verified at runtime on `2d9c6c9` (`wrangler pages dev`, LIVE key + `"false"` → 503 on both checkout
  endpoints; controls 401). `main` now carries `"false"` too (PR #8, `ebdee8f`).
- R6 key mode: still **UNVERIFIED** → D47 and D48 remain **NO-GO**. D47 is deployed alone; D48 is prepared for its own
  authorization only after D47's production SEO, security, payment-disable (`check_live_flag.py 2d9c6c9` → `"false"`)
  and rollback checks pass.
- HSTS Stage A approved (owner applies; no includeSubDomains, no preload). Backup schedules stay disabled.
- No LIVE payments, no price plans, no handover certification.
