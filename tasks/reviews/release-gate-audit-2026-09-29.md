# Release-gate audit against the 5,000-user production directive (2026-09-29 18:40 IST)

**Scope of this audit:**
- Branch `build/owner-cms-dev` at `339c287`, working tree clean.
- Compared against the client's directive (sections 1–8) and `/docs`.
- Only the **serverless** implementation (`serverless/`) counts as production. The Django tree (`core/`, `apps/`, `templates/`) is the non-production functional reference (D25/D29). It is never evidence of production readiness.

## Update 2026-09-29 23:30 IST: latest evidence, development vs production

**Latest development build:** commit `2ec3edd` (10 s timeouts on every database and Neon Auth call, fail-closed). It is followed by documentation-only commits.

| Evidence | Result | Where it was verified | Counts as |
|---|---|---|---|
| Worker/page unit tests (vitest) | **234 / 234 pass**. 3 new timeout tests; 2 mutations caught; the two affected files 10/10 reruns | Local | **Development verification** |
| SQL tests (throwaway PG 18) | 94 / 94 pass (incl. 0007 My Courses) | Local | Development verification |
| Ops/backup tests | 43 / 43 pass (D26 jobs, workflow guards) | Local | Development verification |
| Hosted login regression E1–E9 | **36 PASS / 0 FAIL**, 3 MANUAL (inbox, Google consent); test accounts cleaned up | cms-dev preview, deployment `77ce7d6c`, Neon `phase9-development` | **Development-environment verification (hosted)**, not production |
| Backup job and restore | Pipeline rehearsed with a stub upload; restore digest-identical | Dev branch to local PG 18 | Development verification |
| k6 load-test tooling | All 7 stages statically validated (`k6 inspect`); safety rails refuse production and unknown hosts | Local, no traffic sent | Tooling readiness only, **no capacity evidence** |

**Production verification: none.** There is no production environment for the serverless build yet: no production Neon project or migrations, no production Pages deployment, no alerts, and no production restore or rollback rehearsal. Every PASS above is development evidence and is carried forward unchanged. **Passing authentication tests does not certify the rest of the application**, and passing development tests does not certify production.

New documents for approval (update of 23:30):
- `D32-security-spec-rev3.md`: supersedes §4 below.
- `neon-support-question.md`: test rates added; awaiting authorization to send.
- `decision-sheet-2026-09-29.md`: every open decision and all costs.
- `incident-runbook-and-recovery-objectives.md` §1A: proposed vs demonstrated.
- `serverless/loadtest/`: k6 implementation.
- `tasks/RELEASE_CHECKLIST.md`: evidence-backed release checklist.

## 0. Bottom line

- **The release gate cannot be met tonight.**
- Three production-critical feature areas do not exist in the serverless implementation:
  - timed mock tests, including autosave, submission and results;
  - interactive chapter practice MCQs;
  - payments and purchases.
- Two of them are also blocked on client decisions that were never made:
  - CL-06: mock format, timing and marking.
  - CL-10: price matrix and Razorpay test keys.
- The capacity gate needs the following, none of which exists yet:
  - accounts the client must create;
  - spend the client must authorize;
  - a Neon answer that has not arrived.
- **Recommendation: NO-GO for a public launch.**
  - Deliver a tested release candidate of what exists.
  - Collect the approvals in §6.
  - Build the missing features in the order in §7.
- No production deployment is proposed tonight. Even a private one would ship a product without its paid and mock-test core.

## 1. Feature audit (serverless = production target)

| Area | Requirement | Serverless status | Evidence | Gate |
|---|---|---|---|---|
| Sign-up, e-mail verification, login, password reset | REQ-ACC-01..03, D19 | **Built.** Same-origin proxy to Neon Auth. | Hosted E1–E9 36/0 on cms-dev (CL-12) | PASS (dev) |
| Google login (additive) | REQ-ACC-04, D14 | Built | E7 hosted | PASS (dev) |
| Single active session | REQ-ACC-03, D20, D31.2 | Built: claim nonce, RLS header check, R1a superseded-nonce | E5 hosted, R1a evidence | PASS (dev) |
| 429 handling (P3) and resend-fix | proposal P-3 | Built, deployed to cms-dev | `tasks/evidence/p3-*`, commits `f6e07bb` `c1bced0` `ac2e41e` | PASS (dev) |
| Per-account limiter D32 | proposed D32 | **Not built.** Spec has defects (§4). | `tasks/reviews/D32-security-spec.md` | FAIL (missing) |
| Zone rate-limit rule P-1 | proposal | Not configured. The Free rule is Path-only; threshold and largest classroom not agreed. | rate-limiting proposal rev 3 | BLOCKED (decision) |
| Course → subject → chapter hierarchy, owner CMS | REQ-COURSE-01, D25 | Built (0003/0004) | CL-02/04/07/09 hosted | PARTIAL (real content, names) |
| PDF reader (no download, print, JPX/JBIG2) | REQ-COURSE-02/03, D11.4, D15 | Built: Worker-streamed, one GET per open | CL-15 hosted | PASS (dev) |
| Entitlement-scoped access | REQ-COURSE-04 | **Partly built.** `cms.entitlements` and reader checks exist. Entitlements are granted **only by an operator command**; no validity plan or expiry. | 0004, CL-09 | PARTIAL |
| Catalogue / course listing and detail with prices, MCQ count, mock count | REQ-CAT-*, REQ-COURSE-05 | **Library listing only.** No course detail, no prices, no counts. | `public/library/` | FAIL (missing) |
| Student dashboard: My Courses, My Mock Tests, recent, progress | REQ-DASH-01..04 | Profile and username; **My Courses built** (0007, `d64a74d`, dev + cms-dev; populated list not hosted-verified because dev has no courses). My Mock Tests, recent and progress missing. | `public/dashboard/`, `tasks/evidence/my-courses-2026-09-29/` | PARTIAL |
| Nightly DB backup + weekly content copy (D26) | REQ-OPS-02 | **Jobs built, manual-only** (`500d4fb`, `3ef61a5`); need client-created secrets and bucket | `tasks/evidence/backup-job-2026-09-29/` | PARTIAL |
| Chapter practice MCQs (interactive) | REQ-COURSE-05, REQ-MOCK-01 | **Not built.** Only "MCQ PDFs" as reading content. | — | FAIL (missing) |
| Timed mock tests: timer, autosave (D21), submit, scoring, results; answer keys stay server-side (D23); row lock on every mutation (D11.2) | REQ-MOCK-01..05 | **Not built.** Django reference only. **Format, timing and marking undecided (CL-06).** | `core/mock_views.py` is reference only | BLOCKED (decision) + FAIL |
| Payments: Razorpay order, webhook (`payment.captured` **and** `status=="captured"`), atomic idempotent grant | REQ-PAY-01..03, D11.1 | **Not built.** Django reference only. **Price matrix and Razorpay test keys missing (CL-10).** | `core/payments.py` is reference only | BLOCKED (decision) + FAIL |
| Admin for questions, tests and student access | REQ-MOCK-03, D25 | Owner CMS covers PDFs only. No question or test admin. Student access is operator-only. | — | FAIL (missing) |
| Previous papers importer / tier | D29 | Metadata table only; tier undecided (fails closed) | CL-03 | BLOCKED (decision) |
| Restore rehearsal | D26 | Rehearsed on dev: digest-identical, 21 tables | `rehearse_restore.sh` evidence | PASS (dev) |
| Deployment rollback | — | Pages deployment rollback rehearsed on cms-dev (previous deployment kept) | S1 evidence | PARTIAL (not rehearsed for production) |
| Upstream timeouts / failure recovery | directive §5 | **10 s timeouts** on every database and Neon Auth call; stalls now fail closed instead of hanging (`2ec3edd`, cms-dev `77ce7d6c`, E1–E9 36/0). Incident runbook + proposed RTO/RPO drafted. | `tasks/reviews/incident-runbook-and-recovery-objectives.md` | PARTIAL (RTO/RPO await approval; no load-time behaviour measured) |
| Monitoring, usage and billing alerts | REQ-OPS-05, D30 | `usage_day.py` (manual). **No alerts configured.** | N5 | FAIL (missing) |
| Production environment | REQ-OPS-01, D18/D31 | Production Neon project/branch, Pages production and custom domain **not set up for serverless**. Zone on Free. | — | FAIL (missing) |
| Migrations | — | 0001–0005 applied to `phase9-development` only. 0006 proposed. | SQL 79/79, 87/87 with 0006 | PARTIAL (not production) |
| Security checks before go-live | REQ-OPS-03 | gitleaks-gated commits. **Code review of the built serverless surface done:** S1 fixed (`2f89c0c`, deployed cms-dev `02aa88da`); S2 HSTS and Neon `allow_localhost=off` are 9I production settings; S3 = D32. Unbuilt features (mock, payments, question admin) still need review. | `tasks/reviews/security-review-serverless-2026-09-29.md` | PARTIAL |
| Capacity 5,000 concurrent | REQ-OPS-04, D27 | **Not tested.** Plan rev 2 exists. Staging does not. | `capacity-plan-5000.md` | BLOCKED (approvals) |

## 2. Hard release gate (directive §7)

| # | Condition | Status | Why |
|---|---|---|---|
| G1 | All required functionality in the production codebase | **FAIL** | Mock tests, practice, payments, catalogue/detail, dashboard sections, question admin and serverless backups are missing (§1). |
| G2 | Critical dev, integration, security and hosted tests pass | **PARTIAL** | What exists passes: vitest 223, SQL 79/87, E1–E9 36/0. The missing features have no tests. |
| G3 | Migrations, permissions, backup/recovery | **FAIL** | No production migrations applied; no serverless backup job. |
| G4 | D32 and final Cloudflare configuration approved and verified | **BLOCKED** | D32 revised design (§4) awaits approval; P-1 awaits the classroom-size decision. |
| G5 | Provider approvals obtained | **BLOCKED** | Neon support question not sent (awaiting your approval to send). |
| G6 | 5,000-user workload and sustained stages pass | **BLOCKED** | No staging environment, no approved workload or targets, and the features to be loaded (mock, practice) do not exist. |
| G7 | Authentication and shared-IP tests pass to the agreed peak | **BLOCKED** | Peak not agreed; Neon permission missing. |
| G8 | Complete approved mock-test workload passes | **BLOCKED** | Mock engine not built; CL-06 undecided. |
| G9 | Hosting capacity and ongoing charges approved | **BLOCKED** | Cost model only (capacity plan §8); no measured workload. |
| G10 | Production smoke tests pass after deployment | **BLOCKED** | No production environment. |
| G11 | Your explicit final launch approval | **NOT GIVEN** | — |

## 3. Proposed capacity contract (for approval; nothing here is a requirement until you approve it)

### 3.1 Definition of "5,000 concurrent users"

5,000 distinct synthetic students, each already authenticated with a claimed session, simultaneously active within the same measurement window.

- "Active" means the student sends at least one application request in any rolling 5-minute window, following the mix below.
- Idle open tabs do **not** count.
- Each student is a separate identity with its own session (no shared tokens). Entitlements: 70 % have one course, 20 % two, 10 % none.

### 3.2 Baseline workload mix (per active student per hour; proposal)

| Activity (directive item) | Requests per student-hour | Path |
|---|---:|---|
| Catalogue and course browsing | 4 page views | static (free) + `/api/catalog` (Worker) |
| Student dashboard | 2 views | Data API `my_profile`, my courses, my mock tests |
| Course-entitlement validation | inside every PDF, practice and mock call | Neon function |
| PDF open into the authorized reader + reopen | 6 opens, 1 of them a reopen; page navigation is in-memory (0 requests) | Worker stream from R2 |
| Chapter practice MCQs | 1 set of 10 questions: 1 payload + 10 answer checks | Data API / Worker (feature **not built**) |
| Timed mock tests | 20 % of students in an attempt at any time: autosave every 120 s (D21) = 30/h each, plus start, final submit and result | Data API / Worker (feature **not built**) |
| Token refresh and single-session checks | 4 refreshes/h (JWT 900 s, to be measured) and a session check on every protected call | Worker `/api/auth/token`, RLS header |

**Coverage rule:** the report lists every feature *not* in the measured workload. No claim is made for those features.

### 3.3 Separate peak scenarios (each has its own limit; none is implied by W1)

| ID | Scenario | Metric reported |
|---|---|---|
| A1 | Authentication ladder (distinct IPs) | Highest sign-in rate with all criteria met, within Neon's permitted limit |
| SH | Classroom: N students on one IP log in within 30 s, for N = 100, 300, then the agreed maximum | Largest N that passes through **the production zone rule** (validated on an equivalent test zone) |
| A2 | 5,000 readers + the approved auth rate | Reader criteria hold during the burst |
| M1 | Readers + 20 % in mocks (autosave) | Autosave criteria below |
| M2 | Simultaneous final submission: N submits within 60 s, for N = 500, 1,000, 2,500, 5,000 | Largest N meeting the submit criteria |
| P | Payments: test-mode orders and webhook replays, including duplicates and out-of-order | Correctness only (idempotency, no double grant, no grant without the verified event). **Not a load claim.** |
| S | Sign-up | Correctness only. Volume bounded by Brevo (300/day on Free). **Not a load claim.** |

### 3.4 Proposed mock-test thresholds (new; for approval)

| Metric | Proposed |
|---|---|
| Acknowledged autosave lost | **0** (every answer the server acknowledged is present at submit and in the score) |
| Autosave acknowledgement | p95 < 1 s, error rate < 0.1 % (client retries unacknowledged saves; D21 IndexedDB keeps them locally) |
| Final submission | p95 < 3 s; exactly one scored result per attempt under duplicate or concurrent submits |
| Score correctness | 100 % match against an independent oracle computed from the test fixture |
| Deadline | No answer accepted after the server deadline; auto-finalisation on the first mutating request after expiry |
| Answer-key exposure | 0 responses containing formal mock keys before submit (D23) |

The earlier proposals in `capacity-plan-5000.md` §5 still stand as proposals: Worker errors < 0.1 % with zero 1027, PDF p95 < 1 s at the Worker, first page p95 < 4 s in India, Data API p95 < 500 ms, sign-in + claim p95 < 2.5 s, no unexpected 429, no Neon connection errors.

## 4. D32 revision: the three defects and proposed fixes (for approval)

> **Superseded by `D32-security-spec-rev3.md`** (atomic sharded cap, trusted-device security, verified reset recovery). This section is kept for the history of the rev 2 reasoning.

| Defect in spec rev 1 | Why it is a defect | Proposed fix |
|---|---|---|
| **Storage growth.** One row per distinct e-mail tried, retained 2 days, pruned with probability 1/50. | Growth is bounded only by attack rate × 2 days. P-1 is per IP, so a distributed spray is unbounded. At 1,000 attempts/s that is about 170 M rows, far beyond Neon Free's 0.5 GB. §5.5's "bounded by P-1" is wrong. | **Short-lived exact rows plus a hard cap (recommended, option B):**<br>• Sign-in rows expire 30 min after their last window or cool-down ends. E-mail rows expire after 24 h, and they are written only for e-mails actually allowed, so there are at most about 300 per day under the global Brevo budget.<br>• Every `d32_hit` deletes up to 20 expired rows through an index on `expires_at`. This is deterministic, not random, and needs no cron.<br>• **Hard cap: 1,000,000 sign-in rows (about 110 MB).** At the cap, a *new* key without a device cookie falls into one shared overflow budget, which is effectively a 429 during the attack. Existing rows are **never evicted before expiry**, so flooding cannot erase a victim's cool-down. Device-cookie sign-ins (below) are unaffected.<br>• Steady-state size = attack rate × 30 min: 54 k rows at 30/s, the cap at about 560/s.<br><br>**Option A, rejected:** a fixed-size count-min sketch. At 2 × 131,072 slots (about 25 MB), a distributed 1,000 attempts/s would falsely throttle about **66 %** of innocent accounts. Keeping that negligible (3.7 × 10⁻⁶) needs 2 × 1,048,576 slots, about 190 MB of permanent storage. |
| **Cool-down.** Attempts count *before* forwarding, including attempts during a cool-down. Strikes never decay. A successful password **reset** does not clear the sign-in cool-down. | Each attempt during cool-down can escalate the strikes, so a victim sits at the 15-min maximum indefinitely. A student who just reset their password still cannot sign in for up to 15 min. | Attempts during an active cool-down are **denied without counting** and do not add strikes. Strikes decay to 0 after 24 h without a new block. After a successful `reset-password`, the Worker clears the sign-in counters for that account: Neon returns no e-mail, so the reset page sends the e-mail along with the token. It is only used as a throttle key, never trusted for authorization. |
| **Victim lockout.** Anyone who knows a student's e-mail can keep that account's password login cooling down (spec §8 residual). | Real denial of service against specific students, for example before an exam. | **Device cookie (OWASP "device cookie" pattern).** After a successful sign-in, the Worker sets `__Host-psu-dev`: HttpOnly, Secure, SameSite=Lax, 90 days, containing HMAC(`D32_DEVICE_SECRET`, account key ‖ device id ‖ issued-at). A sign-in that presents a valid device cookie **for the same account** uses a separate per-device budget, so a student on their own device is never locked out by an attacker. Attempts without the cookie keep the shared budget. Stateless verification; the per-device budget lives in the same fixed slots. |

Residual after the fix:
- A victim on a **new** device (a classroom PC) can still be cooled down by an attacker. They still have "Continue with Google" and password reset.
- With exact keys there is **no collateral** in normal operation or at the P-1 rate.
- Only when a distributed attack fills the 1 M-row cap do students signing in **for the first time on a device** share the overflow budget. Returning students on their own device are unaffected, and Google and password reset stay available.
- The overflow state is logged. It is an under-attack condition: Cloudflare "Under Attack" mode or Turnstile, both of which need approval.
- Everything else in rev 1 stands:
  - HMAC key, so no e-mail is stored;
  - atomic single-statement upsert;
  - fail-closed 503 recommended;
  - 429 with Retry-After;
  - global Brevo budget with a password-reset reserve;
  - no automatic retries;
  - T-1..T-9 tests, plus new tests for expiry pruning, the hard cap and overflow (including "flooding never evicts an active cool-down"), strike decay, reset-clears, device-cookie forgery, expiry, and cross-account reuse.

## 5. What is reversible and unblocked right now

Nothing below touches production, spends money or needs a new decision.

1. **D26 serverless backup job:** workflow and script, built and tested against dev, **not enabled**. It needs client-created secrets to run. It is approved scope (D26).
2. **Capacity tooling design:** k6 scenario definitions are written only after you approve k6 as a test tool.
3. **Documentation:** this audit; the D32 rev 2 spec update; the capacity contract.

Everything else waits on §6.

## 6. Approvals I need from you

**Decisions (no cost):**
1. The capacity contract §3.1–3.3: definition, workload mix, peak scenarios.
2. Targets: capacity plan §5 and mock thresholds §3.4, recorded as an amendment to D27/D7.
3. D32 rev 2 (§4), including D32-2 fail-closed and D32-3 budgets.
4. The largest supported shared-IP classroom (sets P-1: 300 per 10 s covers about 300 students).
5. **Mock-test format (CL-06):** question types, duration, marking (negative marking?), sections, attempts allowed, result display, and whether practice answers may be revealed per question.
6. **Commercial (CL-10):** price matrix, validity periods, what a course purchase includes (REQ-MOCK-05), GST display.
7. Previous-papers access tier (D29).
8. k6 as test-only tooling.

**Accounts and spend (client-owned, D30):**

9. Create a **separate Cloudflare account** for staging with Workers Paid ($5/month).
10. A **test zone** (a cheap separate domain, about $10/year) to validate the production WAF rule equivalently. `*.pages.dev` is not covered by zone rules.
11. A **separate Neon project** on Launch, the same compute configuration as the intended production.
12. The test budget cap: the proposal is $20, and you authorize each spend.
13. **Razorpay test-mode keys** in your account, for payment correctness tests.
14. The intended production plans: Workers Paid, Neon Launch, and Brevo tier. These are recurring costs.

**Provider:**

15. Permission to send the Neon support question (`tasks/reviews/neon-support-question.md`) through your Neon account, and to wait for its answer before stage A1.

## 7. Proposed order once approved (realistic; not tonight)

| Step | Work | Depends on |
|---|---|---|
| 1 | D32 rev 2: test-first, dev deploy, hosted T-7 | approval 3 |
| 2 | Catalogue/detail + dashboard sections (read-only views of existing data) | approval 6 for prices |
| 3 | Mock engine: schema, server-only functions with `FOR UPDATE`, D21 autosave, D23 key secrecy, results; practice MCQs | approval 5 |
| 4 | Payments: Razorpay order Worker, webhook Worker, atomic idempotent grant (API.md §2/§10.2) in test mode | approvals 6, 13 |
| 5 | Question/test admin (D25) | 3 |
| 6 | Production environment setup + D26 backup enabled + alerts | approvals 11/14, client-created secrets |
| 7 | Staging + L0 → L1 → L2 → L3 → A1 → A2 → SH → M1 → M2 → 60-min 5,000 hold | approvals 1, 2, 8–12, 15 |
| 8 | Production deploy (private) → smoke → go/no-go | all of the above |

Estimated effort for steps 1–5 alone is several days of implementation and testing, not hours.
