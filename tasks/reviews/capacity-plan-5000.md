# Capacity plan: 5,000 simultaneous users (production-equivalent), for approval

Prepared 2026-09-29. **Rev 2, 15:25 IST (task 6):**
- adds the shared-IP scenarios SH-100/300/500/1000 (§6A), backed by a model run (`shared-ip-model.py`);
- specifies isolated staging and the k6 set-up (§4A);
- sets acceptance thresholds per stage (§5), stop conditions (§7), costs (§8) and provider approvals (§10).

**Plan only; nothing large-scale has been run.** Every stage from L1 onwards needs separate approval.

> **Budget:** USD 20 is the **proposed maximum** for the whole test. It is **not** permission to spend: no paid
> plan, account or project is created until the client approves §9 items 2 and 4 in writing.

Basis:
- **D27:** 4,000–5,000 concurrently-online users is a target, accepted only after a production-like load test. The client chooses whether to reduce usage, change architecture, or pay.
- **REQ-OPS-04:** the load test is a post-handover gate before public launch.
- `serverless/QUOTA.md`: measured Worker requests per journey.
- `tasks/evidence/usage-day-2026-09-29/usage-day.md`: CPU p99 8.37 ms after the S4 fix.
- T0: `tasks/evidence/t0-2026-09-29/T0-report.md`.

> **About the numeric targets in §5.** D7 and D27 record that the client rejected numeric thresholds the assistant had
> invented. The client has now **asked** for performance targets. The ones below are therefore **proposals for
> approval**. If accepted, they amend D27's "no numeric threshold" clause, and that amendment should be recorded
> as a decision. They do not become requirements on their own.

## 1. Two different workloads

Three things mean "5,000 users" in different ways. They load different components and must be tested separately.

| | **W1: 5,000 already-authenticated students reading** | **W2: simultaneous authentication burst** | **W3: sign-up wave** |
|---|---|---|---|
| What happens | Students are signed in and read PDFs **from memory** (D11.4: one authorized GET per open, no Range requests). They open chapters, view the library, and refresh the JWT about every 15 min. | Many students sign in within minutes (class or exam start). Each login is proxy → Neon Auth → `/api/session/claim`, which writes the session nonce. | Many new accounts. Each sends a verification e-mail. |
| Hot components | Pages Functions (`/api/assets/*`, `/api/catalog`, `/api/auth/token`), R2 reads, Neon compute (authorization queries, Data API) | **Managed Neon Auth** (password hashing, sessions) and Neon compute (claim write) | Neon Auth plus **Brevo** |
| Worker requests | about 11–22 per student-hour (§2) | 2 per login | 1–2 per sign-up |
| Binding limit on Free | **Workers Free quota of 100,000 requests/day** | Neon Auth's undocumented global limits (T0); the WAF rule only above 300 per 10 s per IP | **Brevo Free: 300 e-mails/day** |

## 2. Model (estimates to be measured, not facts)

Assumptions:
- A library view costs 2 Worker requests (`/api/catalog` + `/api/assets/readable`).
- JWT lifetime is 900 s, so there are 4 token refreshes per hour (`QUOTA.md`; the real value is not yet measured).

The "light" profile has 3 PDF opens and 2 library views per student-hour. The "heavy" profile has 6 of each.

| W1 quantity | Light | Heavy |
|---|---:|---:|
| Worker requests per student-hour | 11 | 22 |
| **At 5,000 students: requests/hour (per second)** | **55,000 (15.3/s)** | **110,000 (30.6/s)** |
| Hours until the Free daily quota (100k) is gone | **1.8 h** | **0.9 h** |
| R2 Class B reads per month (5,000 students for 3 h/day) | 1.35 M | 2.7 M (Free: 10 M) |
| Neon public egress, Worker queries only, 1–2 KB per response, 3 h/day | 5–10 GB/month | 10–20 GB/month (Free: **5 GB**; Launch: 500 GB) |

| W2 quantity | 5,000 logins in 15 min | 5,000 logins in 30 min |
|---|---:|---:|
| Average logins/s (peak at 3× average) | 5.6 (≈17) | 2.8 (≈8) |
| Worker requests | 10,000 | 10,000 |

What the model says:
1. **A 5,000-concurrent hour uses about 55–110 % of the Workers Free daily quota by itself.** The D27 target is not reachable on Workers Free for more than about 1–2 hours a day. **Workers Paid ($5/month, 10 M requests included) is a prerequisite** for D27 at 5,000 concurrent. This matches `QUOTA.md`'s earlier conclusion.
2. **Neon Free** (100 CU-hours/month, 5 GB public transfer, 0.5 GB storage) is likely exceeded by compute hours and egress at this level. The load test must measure it (§6).
3. **Sign-up waves are capped by Brevo Free at 300 per day**, whatever the other limits.
4. W2 is small for our own components: 10,000 Worker requests, and one row-locked write per login. **The unknown is managed Neon Auth.** We must not load-test it at scale without Neon's agreement (T0 §5, question 4).

## 3. Cloudflare Free restrictions this plan respects

- **Zone rate limiting:**
  - 1 rule.
  - The rule expression can use **Path and Verified Bot only**. There is no method, host, query or header matching.
  - It counts by **IP only**, over a 10 s period with a 10 s timeout.
  - There is no counting expression, so it cannot count by response code.
  - A challenge acts as a block for fetch calls.
- **What that means for the plan:**
  - The only production rule is P-1 (path-only, 300 per 10 s per IP).
  - Any load generator that sends many auth POSTs from one IP to the **production zone** would trip it and measure Cloudflare instead of our system.
  - So load tests run against a **Pages preview in a separate test account** (`*.pages.dev` is not covered by zone rules).
  - The rule itself is verified separately at small scale (T5 in the rate-limiting proposal).
- **Workers Free:**
  - 100,000 requests/day per **account**, shared by all Workers and Pages Functions of that account.
  - 10 ms CPU per request.
  - Over quota, requests get Error 1027.
  - ⇒ **Load tests must never run on the client's production account while it is on Free**: a test would consume production's daily quota. Use a separate account on Workers Paid.
- **R2:** Free covers 10 GB-month, 1 M Class A, 10 M Class B, and free egress.

## 4. Test environment (production-equivalent, isolated)

| Component | Test setup | Why |
|---|---|---|
| Cloudflare | **Separate test account**, Pages project from the release commit, **Workers Paid for the test month** | Keeps production quota untouched and avoids the 100k/day ceiling during the test |
| Neon | **Separate project** on **Launch**, same region (`ap-southeast-1`), autoscaling max 2 CU (as Free) then one run at 4 CU, same migrations and RLS | Measures real CU-hours and egress; the dev and production branches stay untouched |
| Neon Auth | The test project's own Managed Better Auth; **5,000 synthetic, pre-verified users** created through the Neon API `/auth/users` (verify the API allows pre-verified creation), so **zero e-mails** are sent | Brevo is not exercised; the D19 login flow is unchanged |
| R2 | Test bucket with synthetic PDFs at 1, 5 and 15 MB (JPX/JBIG2 mix, as in the content-compat set) | Matches real read sizes |
| Load generator | **k6 (OSS)** protocol-level scripts that replay the page flows' fetch sequences, run on **GitHub Actions `workflow_dispatch`** as 5–10 parallel runners (separate IPs), about 500–1,000 VUs each | Approved CI platform. **k6 is new tooling and needs client approval.** No cron, so there is no public-repo cron risk. |
| Real-user sample | 3–5 real browsers in India (operator laptop and phones) running the reader during each hold | GitHub runners are in the US: their DB latency is pessimistic and their download times are not representative |
| Monitoring | `usage_day.py` (Cloudflare GraphQL), Neon console and consumption API, k6 summaries, a production health check running throughout | Evidence, plus the stop conditions in §7 |

## 4A. Isolated staging and k6 details (rev 2)

**Isolation rules** (all must hold before L0):
1. **Separate Cloudflare account**, not a project in the client's production account.
   - The Workers request quota and the WAF are per account/zone.
   - A separate account cannot spend production's quota or trip its rule.
2. **Separate Neon project** (not a branch of production), holding only synthetic data. Its Neon Auth
   instance and users are separate too.
3. **No production secret** in staging. Staging gets its own:
   - `NEON_AUTH_BASE_URL`;
   - `psu_worker` password;
   - R2 bucket;
   - `D32_KEY_SECRET` (if D32 exists by then).
4. **E-mail disabled at the source.** Staging Neon Auth gets **no e-mail provider**, or a sink that is
   verified to deliver nothing. Users are created pre-verified. The run also checks "zero e-mails" in the
   Brevo log of the *production* account, which must show no staging traffic.
5. The staging Pages project is reachable only at its `*.pages.dev` name. **Tests never target a
   `financepsuguide` domain**; the k6 script refuses any base URL that is not in an allow-list of the
   staging host.
6. **The repository is public** (checked 2026-09-29), so **Actions run logs are public**. Rules:
   - The workflow masks the staging base URL, which is passed as a secret.
   - It prints only k6's aggregate summary: no per-request URLs, tokens, e-mails or IPs.
   - Its artifacts upload the redacted summary only.
   - The workflow file has no `schedule:` trigger (public-repo cron risk, see the handover memory).
7. Everything created is listed in a teardown checklist and deleted after the report:
   - the Neon project;
   - the Pages project;
   - the R2 bucket;
   - the API tokens;
   - the paid plan (downgraded).

**k6 set-up (test-only tooling; needs approval as new technology):**
- **Protocol-level scripts** replay the same fetch sequences the pages send:
  - sign-in → `/api/session/claim` → `/api/auth/token`;
  - library: `/api/catalog`, `/api/assets/readable`;
  - reader: `/api/assets/{id}/pdf`, one full GET per open, never Range (D11.4).
- **No browser VUs** at scale. The 3–5 real browsers of §4 cover rendering.
- **Executors:**
  - readers (L-stages): `ramping-vus` with think time from the §2 profiles;
  - auth ladder (A1): `ramping-arrival-rate`, so a slow server cannot hide by lowering the arrival rate;
  - shared-IP (§6A): **one runner = one IP**, with a precomputed arrival schedule per student (from the
    model's seeded runs, at its p99 worst window) loaded as a `SharedArray`.
- **Auto-retry off:**
  - k6 `http` requests are made once;
  - a 429 or 5xx is **recorded, never retried**, as in P-3;
  - the only "retype" is the modelled student behaviour (a wrong password, then the right one after
    4–15 s).
- **Runner topology** (GitHub Actions `workflow_dispatch`, manual only, no schedule):
  - L-stages: 5–10 jobs × 500–1,000 VUs;
  - shared-IP stages: **exactly one job**.
- **Egress check.** Each job records its egress IP (the staging Worker echoes `cf-connecting-ip` on a
  test-only route). It **aborts if the IP changes mid-run**, because that would invalidate a shared-IP
  result.
- **Thresholds are encoded as k6 `thresholds`** with `abortOnFail: true` where §7 says stop. A breach ends
  the job instead of letting it run on.
- **Test users:**
  - 5,000 synthetic, pre-verified accounts in the staging project, created before the test;
  - the creation rate itself is limited and agreed with Neon (§10);
  - passwords are generated per run and stored only as a GitHub Actions secret, never in the repo or logs.

## 5. Proposed performance targets (need approval; see the note at the top)

| Metric | Proposed target | Where measured |
|---|---|---|
| Worker errors (5xx, 1027, 1102) | < 0.1 % of requests; **zero 1027** | Cloudflare analytics |
| Worker CPU per request | p99 < 10 ms (keeps the Free-plan fallback viable) | Cloudflare analytics |
| Authorized PDF open (Worker wall time to first byte) | p95 < 1 s | Cloudflare analytics |
| PDF open, click to first page rendered, 5 MB, India browser | p95 < 4 s on broadband | real-user sample |
| Data API reads | p95 < 500 ms (runner-side, US) | k6 |
| Login (sign-in + claim) during the W2 stage | p95 < 2.5 s; **no 429 for legitimate users** | k6 plus the browser sample |
| Neon compute | below 80 % of the max CU; no connection errors | Neon console |
| Model check | measured requests per student-hour within ±50 % of §2 | Cloudflare analytics |
| **Shared-IP login (SH-*)**: correct-password students signed in and claimed on their first correct attempt | **100 %**; **zero 429** of any origin; zero 5xx | k6 (one runner = one IP) |
| SH-* login latency (sign-in + claim), runner-side | p95 < 2.5 s, p99 < 5 s at the modelled p99 peak | k6 |
| SH-* single-session invariant (D20) | after the run, every test user has exactly one `active_session_nonce` equal to the nonce the runner received, and a stale one gives PSU01 | SQL check + 20 sampled k6 requests |
| SH-* and A-* e-mails sent | **0** | staging auth log, Brevo |

Pass rule: a stage passes only if **every** row that applies to it holds. A single miss marks the stage
FAIL with the measured value. It is not re-run until the cause is understood (2026-09-27 lesson: a 429 is
inconclusive, never widened into a pass).

## 6. Stages (each stage needs a go/no-go; stages L1 onwards need separate approval)

| Stage | Load | Duration | Purpose |
|---|---|---|---|
| **L0** | 1 virtual user, full journey | 15 min | Verify scripts, metrics collection, cost meters, zero e-mails |
| **L1** | 50 readers | 10 min | Smoke; calibrate requests per student-hour |
| **L2** | Readers 500 → 1,000 → 2,500 → **5,000** | 15 min hold per step | W1 capacity; find the first saturating component |
| **L3** | 3,500 readers | 60 min soak | CU-hours and egress per hour; memory and CPU drift |
| **A1** | Auth ladder 1 → 3 → 6 → 12 → 17 logins/s | 2 min per step | W2. **Only after Neon agrees, and capped at what Neon agrees.** Stop at the first unexpected 429. |
| **A2** | 5,000 readers plus auth at 6/s | 15 min | Mixed peak |
| **S1** | Sign-up wave | not load-tested | Bounded by Brevo (300/day on Free). Model only, plus 5 real sign-ups as a functional check. |

The mock-test checkpoint and submit load (REQ mock, Data API writes) is added to L2 and A2 **only if** the serverless mock engine is built by then. D27 explicitly makes no claim of 5,000 simultaneous writes.

## 6A. Shared-IP scenarios: students behind one public IP (rev 2)

**Why.** Coaching centres and campuses put many students behind one NAT address. Two things key on IP:
- **P-1**, the proposed production zone rule: 300 per 10 s per IP on the auth paths;
- **Neon Auth's own limiter**, whose key for proxied traffic is unknown (T0 PARTIAL, Neon question Q2).

D32 keys on the account, so shared IPs do not affect it.

**Model** (`tasks/reviews/shared-ip-model.py`):
- It reuses `rate-limit-burst-model.py` unchanged: seed 20260929, 2,000 runs.
- Each student submits once after a lognormal reaction to "log in now". 15 % mistype once, 25 % of those
  mistype twice, and 3 % end in a reset request.
- The table counts auth POSTs, the ones P-1 counts, in the worst 10 s window.

| Students on one IP | Told to log in within | median | **p99** | max | POSTs per class |
|---:|---:|---:|---:|---:|---:|
| 100 | 30 s / 60 s / 120 s / 300 s | 70 / 45 / 29 / 16 | **81 / 56 / 38 / 22** | 88 / 61 / 47 / 28 | 122 |
| 300 | 30 / 60 / 120 / 300 s | 205 / 131 / 79 / 39 | **225 / 152 / 94 / 50** | 233 / 163 / 104 / 57 | 366 |
| 500 | 30 / 60 / 120 / 300 s | 340 / 215 / 128 / 63 | **366 / 240 / 149 / 77** | 374 / 257 / 157 / 86 | 610 |
| 1,000 | 30 / 60 / 120 / 300 s | 678 / 426 / 249 / 118 | **716 / 464 / 279 / 138** | 729 / 475 / 293 / 147 | 1,218 |

**What the model already says (before any test):**
- With **P-1 at 300 per 10 s**:
  - 100 and 300 students are safe in every window;
  - **500 students told to log in within 30 s would be blocked** (p99 366);
  - **1,000 students are blocked within 30 s or 60 s** (716 and 464), and are borderline within 120 s
    (p99 279, 7 % headroom).
- A Free rule can use a higher threshold, but a higher threshold weakens it as a flood backstop. The
  choice is the client's (§9, item 8):
  - (a) keep 300 and tell large centres to stagger logins over ≥ 2 minutes;
  - (b) raise P-1 to cover the largest confirmed group (for 1,000 in 60 s: ≥ 600 per 10 s);
  - (c) both.
- 1,000 students in 30 s is **72 sign-ins/s from one IP**. That is 4× the top of the A1 ladder, so it
  must not run before Neon agrees (§10).

**Test stages** (staging `*.pages.dev`, so no zone rule applies; they measure our Worker, Postgres and
Neon Auth under a one-IP burst):

| Stage | Students / window | Peak replayed (p99 worst 10 s) | Precondition |
|---|---|---:|---|
| **SH-100** | 100 in 60 s, then 100 in 30 s | 56, then 81 | L1 passed |
| **SH-300** | 300 in 60 s, then 300 in 30 s | 152, then 225 | SH-100 passed; A1 reached ≥ 6/s |
| **SH-500** | 500 in 60 s, then 500 in 30 s | 240, then 366 | SH-300 passed; A1 reached ≥ 12/s; Neon agreed to ≥ 40 sign-ins/s |
| **SH-1000** | 1,000 in 120 s, then 60 s, then 30 s | 279, 464, 716 | SH-500 passed; Neon agreed to the step's peak (≈ 28, 46, 72/s) |

- Each step runs **once**.
- There are ≥ 10 minutes between steps, so any rolling limiter window empties. Neon's window is about
  10 s, so this is conservative.
- Between steps, the operator checks the D20 invariant and the e-mail count.
- **P-1 itself is not load-tested here.** It is deterministic, and T5 of the rate-limiting proposal verifies
  it at small scale. Testing it at SH scale would need a staging **zone** (a registered test domain on a
  Free zone), which is an optional extra cost (§8) and needs separate approval.
- **If D32 is implemented by then**, the SH stages also cover it:
  - mistyping students must stay under 5 attempts;
  - the stage must show zero D32 429s for legitimate students;
  - `d32_hit` p95 latency is recorded.

## 7. Stop conditions (checked continuously; any one stops the stage)

- Error rate > 1 % over 1 minute, **any Error 1027**, or > 10 Error 1102.
- p95 of any §5 metric above 2× its target for 3 minutes.
- Neon compute pinned at max CU for 5 minutes with latency rising, or any connection error.
- Any 429 from Neon Auth outside stage A1, or **any** message or notice from Neon or Cloudflare.
- **Any e-mail sent** (expected: zero).
- The production health check degrades, or anything touches a non-test resource.
- The spend meter reaches the approved test budget (proposed cap: **USD 20**).

Added in rev 2:
- **SH stages:**
  - **the first 429 of any origin stops the stage immediately**, with no retry, no "wait and continue",
    and no widened assertion;
  - the runner's egress IP changes;
  - more than 1 % of correct-password logins fail;
  - login p95 > 5 s for 30 s.
- **Spend check before each stage.** The Cloudflare and Neon billing pages are read before every stage.
  If the projected spend after the next stage would pass **USD 16** (80 % of the cap), stop and ask the
  client before continuing.
- **Anything unexpected in staging isolation:**
  - a request reaches a non-allow-listed host;
  - a production metric moves;
  - any Brevo send.

  The whole plan pauses, not just the stage.
- **Stop means:**
  - cancel the k6 job, and leave the auto-scale limits as they are;
  - record the time and the values;
  - take no remedial action on shared services without the client;
  - report.

## 8. Estimated costs (USD; not verified against invoices)

Price sources, fetched 2026-09-29:
- **Verified:** Workers Standard is $5 per month minimum, 10 M requests included, then $0.30 per million; CPU is 30 M ms included, then $0.02 per million ms.
- **Verified:** Neon Launch is $0.106 per CU-hour, $0.35 per GB-month, 500 GB transfer included, no minimum. Neon Free is 100 CU-hours, 0.5 GB and 5 GB transfer.
- **Verified:** Brevo Free is 300 e-mails/day; Starter is listed at $9/month (its e-mail volume was not verified).
- **Not re-verified today:** R2 paid prices.

**One-off test (about one month):**

| Item | Estimate |
|---|---:|
| Workers Paid on the test account | $5 |
| Neon Launch test project: about 12 h at 2 CU plus the soak; storage; transfer within 500 GB | $3–6 |
| R2 test bucket | $0 (within Free) |
| GitHub Actions: about 10 runners × 60–90 min for L/A stages, plus 1 runner × about 60 min for all SH stages | $0 (standard runners are free on a public repo; a private repo stays within 2,000 min/month) |
| SH stages (rev 2): about 2,200 logins + claims + page calls ≈ 8–10 k Worker requests; a few CU-minutes | < $0.10 (inside the items above) |
| Brevo | $0 (no e-mails) |
| **Optional:** staging zone to test P-1 at SH scale (a test domain registration) | about $10/year (**price not verified**; only if the client approves) |
| **Total** | **about $8–11** (about $18–21 with the optional zone). **Proposed maximum: $20.** It is not an authorisation to spend. |

Spend controls:
- Neon: set the project's autoscaling maximum to 2 CU, and 4 CU for one run only. Delete the project after
  the report, which stops storage billing.
- Cloudflare: downgrade Workers Paid after the test month.
- Record every charge in the report, against the cap.

**Recurring production, if the D27 target is reached** (5,000 concurrent for about 3 h/day). The load test replaces these with measured values:

| Item | Estimate / month |
|---|---:|
| Workers Paid: 5.3–10.2 M requests, CPU within the included 30–40 M ms | $5–5.30 |
| Neon Launch: 180–480 CU-hours by the model, plus storage under 1 GB, transfer within 500 GB | $19–51 |
| Brevo Starter, only if sign-ups or resets exceed 300 per day | about $9 |
| R2 | $0 (within Free at the modelled volume) |
| **Total** | **about $24–65 per month** |

Staying at $0 (NFR-04/D27) is realistic only well below the target: about 1–2 hours a day at 5,000 concurrent before the Workers quota runs out, with Neon Free likely exceeded on compute hours and egress. **The client chooses** (D27): reduce usage, change architecture, or pay.

## 9. Decisions needed before any stage runs

1. Approve the §5 targets, or amend them. This amends D27's no-threshold clause and should be recorded as a decision.
2. Approve the test environment: a separate Cloudflare account on Workers Paid for one month, and a separate Neon Launch project.
3. Approve **k6** as test tooling (new technology, test-only, never in production).
4. The budget cap for the test (proposed: $20).
5. Send the Neon question (now `tasks/reviews/neon-support-question.md`, Q5) before stage A1 or any SH stage.
6. Approve L0–L1 first. L2 and above follow separately.
7. (rev 2) Approve the SH stages and their order (§6A), each step subject to Neon's agreed peak.
8. (rev 2) Choose the P-1 policy for large groups: keep 300 and ask centres to stagger, raise the threshold, or both (§6A).
9. (rev 2) Optional staging zone for testing P-1 at SH scale: yes or no.

## 10. Provider approvals and notices (rev 2)

| Provider | What is needed | Status / source |
|---|---|---|
| **Neon** | Written agreement for an auth load test against the separate staging project, covering: the peak sign-in rate (up to 72/s from one IP if SH-1000/30 s is kept); the creation of 5,000 pre-verified users through the API, and at what rate; the plan required; and any notice period. Also answers to Q1–Q4 (limits, IP key). | **Not requested yet.** The client sends `neon-support-question.md`. A1, SH-300+ and user creation wait for the reply. |
| **Cloudflare** | Confirmation that load-testing our own Pages/Workers on a separate paid account needs no prior notice. We found no published load-testing policy page (searched 2026-09-29). Ask support or check the Terms before L2. | **Unverified.** Treat as required until confirmed. |
| **GitHub** | None, if the target is our own authorised staging. The Actions terms forbid "disrupting … any service … (other than those authorized)" and any "burden on our servers … disproportionate to the benefits". Hosted runners are limited to "testing … of the software project associated with the repository". | Verified from docs.github.com "Terms for Additional Products and Features" (2026-09-29). Keep the runs short and manual. |
| **Brevo** | None: no e-mail is sent. Isolation rule 4 must hold. | — |
| **Razorpay** | None: no payment flows in any stage. Payments stay out of scope (no live payments). | — |
| **The client** | Every row in §9. Separate go/no-go per stage. The client owns every account created (D30). | Pending |
