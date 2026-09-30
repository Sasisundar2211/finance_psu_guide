# Release checklist: Finance PSU Guide serverless production (evidence-backed)

Maintained per the client directive of 2026-09-29.

**Status values:** PASS (dev) · PASS (prod) · PARTIAL · FAIL (missing) · BLOCKED (decision or approval) · UNVERIFIED.
- A row may say **PASS (prod)** only with production evidence.
- Development evidence never upgrades a production row.
- Last updated 2026-09-30 12:30 IST. Branch `build/owner-cms-dev`, development build `2ec3edd`.

**Launch status: NOT READY. No public launch.** No production deployment, production migration, paid resource, DNS change or live payment has been made or authorized.

## 1. Hard release gate (directive §7)

| # | Condition | Dev | Prod | Evidence / blocker |
|---|---|---|---|---|
| G1 | All required functionality in the production codebase | FAIL | FAIL | Missing: mock tests, practice MCQs, payments, catalogue/detail, My Mock Tests, question admin, D32 (audit §1) |
| G2 | Critical dev, integration, security, hosted tests pass | PARTIAL | — | vitest 234/234, SQL 94/94, ops 43/43, hosted E1–E9 36/0 (cms-dev `77ce7d6c`). Missing features have no tests |
| G3 | Migrations, permissions, backup/recovery | PARTIAL | FAIL | 0001–0005, 0007 on dev with rollbacks; backup jobs built but not enabled; no production environment |
| G4 | D32 and final Cloudflare config approved and verified | BLOCKED | BLOCKED | Decision sheet B1–B3 |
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
| Per-account limiter D32 | proposed D32 | BLOCKED | `tasks/reviews/D32-security-spec-rev3.md` | Approval (B1), then T-1..T-12 |
| Owner CMS, hierarchy, publish rules | REQ-COURSE-01, D25 | PASS (dev) / PARTIAL | CL-02/04/07/08/09/14 | Real content (A5) |
| PDF reader, no download, print | REQ-COURSE-02/03 | PASS (dev) | CL-15 | — |
| Entitlement-scoped access | REQ-COURSE-04 | PARTIAL | 0004 tests; operator grants only | Payments (A3) |
| My Courses | REQ-DASH-02 | PASS (dev), empty state hosted | `d64a74d`, `tasks/evidence/my-courses-2026-09-29/` | Populated hosted check needs an owner grant |
| My Mock Tests / recent / progress | REQ-DASH-01/03 | FAIL (missing) | — | After A1 |
| Catalogue + course detail (prices, counts) | REQ-COURSE-05, catalogue | FAIL (missing) | — | A3 |
| Practice MCQs | REQ-COURSE-05, REQ-MOCK-01 | FAIL (missing) | — | A2 |
| Timed mock tests | REQ-MOCK-01..05, D11.2, D21, D23 | FAIL (missing) | API.md §10.4 contract only | A1 |
| Payments (Razorpay order + webhook, idempotent) | REQ-PAY-01..03, D11.1 | PARTIAL | **Webhook verification core built** (`serverless/lib/razorpay-webhook.js`): raw-body HMAC, event **and** status, 400/200/503 per API.md §2; 21 unit tests, 4 mutations caught. Not routed: orders/enrollment schema + grant function await A3 | A3 + Razorpay test keys |
| Question/test admin | REQ-MOCK-03, D25 | FAIL (missing) | — | A1 |
| Previous papers | D29 | BLOCKED | Metadata only; fails closed | A4 |

## 3. Security

| Item | Dev | Prod | Evidence |
|---|---|---|---|
| Code review of the built serverless surface | PASS (dev) | — | `tasks/reviews/security-review-serverless-2026-09-29.md`; S1 fixed `2f89c0c` |
| Secret scanning gate on every commit | PASS | — | gitleaks on the staged diff, non-zero-bytes check (lessons 2026-09-29) |
| RLS, grants, SECURITY DEFINER placement | PASS (dev) | FAIL (no prod DB) | SQL structure and hostile-privileges tests |
| HSTS, `allow_localhost` off | — | BLOCKED | Decision sheet B5 |
| Review of mock, payments and admin code | — | — | Not built |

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

## 6. Next actionable blockers (in order of impact)

1. **Mock-test specification (A1).** It blocks the largest missing feature and the M1/M2 tests.
2. **Pricing and Razorpay test keys (A3).** They block payments, the catalogue and entitlement purchase.
3. **D32 rev 3 approval (B1).** It closes the only medium security gap; implementation is ready to start test-first.
4. **Send the Neon request (B4).** Its answer gates every authentication stage.
5. **Capacity contract, targets and k6 approval (C1–C4)**, plus the one-time **$20 budget** and staging accounts (E1).
6. **Recurring hosting costs (E2)** and **alerts (D2)** for production at 9I.
7. **An owner grant on dev** (optional), to verify the populated My Courses and the owner-upload 413 path on the hosted site.
