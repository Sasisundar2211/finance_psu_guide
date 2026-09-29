# Capacity plan: 5,000 simultaneous users (production-equivalent), for approval

Prepared 2026-09-29. **Plan only; nothing large-scale has been run.** Every stage from L1 onwards needs separate approval.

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

## 7. Stop conditions (checked continuously; any one stops the stage)

- Error rate > 1 % over 1 minute, **any Error 1027**, or > 10 Error 1102.
- p95 of any §5 metric above 2× its target for 3 minutes.
- Neon compute pinned at max CU for 5 minutes with latency rising, or any connection error.
- Any 429 from Neon Auth outside stage A1, or **any** message or notice from Neon or Cloudflare.
- **Any e-mail sent** (expected: zero).
- The production health check degrades, or anything touches a non-test resource.
- The spend meter reaches the approved test budget (proposed cap: **USD 20**).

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
| GitHub Actions: about 10 runners × 60–90 min, private-repo quota of 2,000 min/month | $0 if within quota |
| Brevo | $0 (no e-mails) |
| **Total** | **about $8–11. Proposed cap: $20.** |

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
5. Send the Neon question (T0 §5, question 4) before stage A1.
6. Approve L0–L1 first. L2 and above follow separately.
