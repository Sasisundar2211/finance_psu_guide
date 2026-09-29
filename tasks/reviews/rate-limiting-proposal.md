# Authentication rate limiting — revised proposal (N3 rev 3)

Revision history:
- rev 1: commit `1f84de5`, one rule at 20 per 10 s.
- rev 2: 2026-09-29 ~13:00, recalibrated for shared-IP classrooms.
- **rev 3: 2026-09-29 ~14:30, after the T0 measurements.**

> **Status update 2026-09-29 15:20 IST.** Nothing in rev 3's proposals changed, but:
> - **P-3 is deployed to cms-dev** (`7acf628e`, commit `ac2e41e`) and hosted-tested
>   (`tasks/evidence/p3-2026-09-29/`).
> - The resend-verification false success noted below is **fixed** (`c1bced0`).
> - D32 now has a security specification for review (`D32-security-spec.md`). It is still not implemented.
> - The final Neon question is in `neon-support-question.md`.
> - T0 is marked PARTIAL, with T0b deferred.
> - Shared-IP peaks for 500 and 1,000 students are in `capacity-plan-5000.md` §6A. P-1 at 300 per 10 s
>   blocks 500 students told to log in within 30 s, and 1,000 within 30–60 s.

Scope boundaries:
- **Proposal only.** No Cloudflare rule, DNS, production, or Neon configuration change was made.
- D32 (the per-account limiter) is **not implemented**.
- P-3 (429 handling) is implemented and tested with mocks, but **not deployed**.

Evidence: `tasks/evidence/t0-2026-09-29/T0-report.md`. The 5,000-user capacity plan is a separate document:
`tasks/reviews/capacity-plan-5000.md`.

## 0. What changed in rev 3

| rev 2 | rev 3 | Why |
|---|---|---|
| Suspected blocker: Neon's limiter keyed on a shared Cloudflare egress IP would throttle classrooms | **Not observed.** Proxied sign-ins were **not** limited: 6 in 3.3 s and 8 in 4.6 s, all 401. Direct calls are limited at **5 per ~10 s** (`x-retry-after: 9`). | T0 s1/s2 |
| Neon's limiter treated as a brute-force control | **Not an effective control for traffic through our proxy** at the measured rate. P-1 and D32 carry that job. | T0 §3 |
| Better Auth's default of 3 per 10 s was assumed | Measured 5 per window. Neon publishes no numbers and exposes no setting. **Exact policy pending from Neon** (draft question in T0 §5). | Neon docs and API, T0 §1 |
| P-1 expression `method eq "POST" and path in {...}` | **Path only.** On Free, a rate-limiting rule expression may use only **Path and Verified Bot**. Method, Host, Query and headers are not available. | Cloudflare WAF docs, availability table (fetched 2026-09-29) |
| P-3 included one automatic retry with jitter | **No automatic retry of auth or e-mail requests.** Countdown, form locked for the wait, repeated submits ignored. | Client instruction 2026-09-29 |

## 1. Verified facts

| Fact | Source |
|---|---|
| The Free zone rule allows: **1 rule**; **expression fields: Path, Verified Bot only**; counts by **IP only**; **10 s** period and **10 s** mitigation timeout; **no counting expression** (so it cannot count by response code) | developers.cloudflare.com/waf/rate-limiting-rules/ (availability table) |
| Actions: `block`, `js_challenge`, `managed_challenge`, `challenge`, `log`. `block` can set a custom status (400–499, default 429), content type, and body. **Free-plan availability of `log` and of custom responses is not stated**, so treat them as unavailable until the dashboard shows them. | …/rate-limiting-rules/parameters/ |
| A challenge fails for fetch/XHR calls. Our auth pages use `fetch`, so a challenge acts like a block. | …/cloudflare-challenges/challenge-types/challenge-pages/ |
| Zone rules do not cover `*.pages.dev`. | rev 1 |
| **Neon Auth direct:** 5 wrong-password sign-ins allowed, then the 6th gets 429 `text/plain` with `x-retry-after: 9`. | T0 run `s1-3935e2` |
| **Neon Auth via our proxy:** 8 in 4.6 s, all 401, no 429. | T0 runs `s2-a40c06`, `s2-86b279` |
| Neon documents that "global rate limits" exist but gives no numbers. The Neon API exposes no rate-limit setting. | T0 §1, `auth-config.json` |
| The proxy sends no client IP, and the Neon Auth host is on AWS, not Cloudflare. | rev 2 |
| Brevo Free allows **300 e-mails/day**. This caps sign-up and reset volume regardless of any rule. | brevo.com/pricing (fetched 2026-09-29) |

## 2. Burst model (unchanged from rev 2)

The model is in `tasks/reviews/rate-limit-burst-model.py`: 2,000 seeded runs per scenario, counting the POSTs in the worst 10 s window from one shared IP.

| Scenario | median | p99 |
|---|---:|---:|
| Login, 100 students, 60 s | 45 | 58 |
| Login, 300 students, 30 s | 206 | 226 |
| Sign-up day, 300 students, 120 s | 71 | 86 |
| Login 300 / 30 s with button-mashing | 397 | 440 |

Implications for rev 3:
- The P-3 lock removes the button-mashing row.
- Because the Free rule cannot match on method, **every request to the listed paths counts**, including stray GETs. The proxy answers those with 405, so legitimate pages never send them.

## 3. Layers

| Layer | Status | Protects | Shared-IP effect |
|---|---|---|---|
| **P-3:** 429 countdown, proxy keeps valid retry headers, no resubmission | **Built, tested with mocks, not deployed** | Stops students from turning a short limit into a retry storm | Reduces load |
| **P-1:** single Free zone rule, path-only, 300 per 10 s per IP, block | Proposed for 9I | Single-IP floods on the auth paths; Worker quota | None up to about 300 students per IP |
| **D32:** per-account limiter (Worker + server-only Postgres function) | **Proposed, not implemented** (awaiting the client decision) | Password guessing on one account; e-mail bombing of one recipient | None: per account |
| **Neon Auth limits** | Managed; exact policy pending from Neon | Direct callers (5 per ~10 s per IP) | **Proxied traffic is not limited at the measured rate** |
| Turnstile (optional, needs approval) | Not proposed now | Scripted sign-ups | None |

### P-1 — the single Free rule (9I, production zone, after approval)

| Field | Value |
|---|---|
| Name | `psu-auth-flood` |
| Expression (**Path only**, as Free requires) | `(http.request.uri.path in {"/api/auth/sign-in/email" "/api/auth/sign-up/email" "/api/auth/request-password-reset" "/api/auth/send-verification-email" "/api/auth/reset-password"})` |
| Characteristics / period / timeout | IP / 10 s / 10 s |
| Requests | **300 per 10 s per IP**, which is 1.33× the p99 for 300 students told to log in within 30 s |
| Action | Block, 429. Custom JSON body only if Free offers it; P-3 does not depend on it and defaults to 10 s. |

Before saving, confirm in the dashboard expression builder that:
- the `in {…}` set is accepted on Free;
- the Free UI offers exactly Path and Verified Bot as fields.

If `in` is not accepted, use five `eq` conditions joined with `or`.

What this rule is, and is not:
- It is a flood backstop.
- At this threshold it is **not** a brute-force control.
- T0 shows Neon does not throttle proxied sign-ins at the measured rate. So until D32 exists, one IP can make up to about 30 password guesses per second across accounts before this rule acts.

**This is the main residual risk, and it is why D32 should be decided before public launch.**

### P-3 — built (dev only, not deployed)

- **Proxy.** It relays `retry-after` and `x-retry-after` only when the value is whole seconds from 0 to 3600. Anything else is dropped. Upstream headers are never passed through raw.
- **Client.**
  - A 429 produces `retryAfter` from the header, or 10 s if the header is missing or invalid. Cloudflare's own block page may send no header.
  - Login, sign-up, password reset, set new password and resend verification show "Too many attempts right now. Please wait N seconds, then try again." (plus a Google hint on login).
  - The form or button stays disabled for the wait.
  - A submit during the wait or while a request is in flight is ignored.
  - **There is no automatic retry.**
- **Evidence:**
  - vitest 220/220.
  - 4 mutations, all caught.
  - A real-browser run with a mocked 429: 1 POST in 27 s, the form re-enabled after 5 s, and a deliberate click sent the 2nd request.
  - Details in T0 report §6.
- **Not deployed.** Deploying to the cms-dev preview needs your go-ahead.

**Pre-existing gap noted, not changed:** "Resend verification" shows its neutral "has been sent" text after *any* non-429 answer, including a 5xx. The 2026-09-27 lesson says neutral text belongs only to a 2xx. This is a one-line fix if you want it.

### D32 — per-account limiter (proposed; not implemented)

The design is unchanged from rev 2:
- The key is an HMAC of the e-mail, the same whether or not the account exists.
- 5 free failures per 15 minutes, then a cool-down that doubles up to 15 minutes.
- Never a permanent lockout.
- Reset and verification e-mails capped at 3 per recipient per hour, answered with the same neutral 2xx.
- Each check is one atomic upsert.
- If the check fails, the request fails open (**client decision**).
- No cron job.

T0 raises its priority: it is now the only brute-force control in front of proxied sign-ins.

## 4. Testing procedure

| ID | Status | What |
|---|---|---|
| T0a/s1–s2 | **done** | Direct vs proxied limit (T0 report §2). |
| T0b attribution | **ready; needs network B** | A phone on mobile data via USB tethering. `t0_probe.py attribution --a-bind <wifi ip> --b-bind <tether ip>`, at most 9 requests. |
| T0c | **dropped** | Forwarding an IP header is excluded by the client, and it would not be conclusive anyway. |
| T0d | **client action** | Send the Neon support question (T0 report §5). |
| T1–T2 | D32 only | SQL and unit tests, when D32 is approved. |
| T3 | **done with mocks** | P-3 in a real browser. Repeat on cms-dev after deploy approval. |
| T5 | 9I, separate approval | Create P-1. From the operator's IP, send 320 POSTs to `/api/auth/reset-password` with an invalid token (no e-mail is sent) within 10 s. Expect about 300 to pass, then Cloudflare 429s; then recovery after 10 s. Then run E1–E9. **Rollback:** disable the rule. |
| T6 | post-handover | A real classroom "log in now" (see the capacity plan, stage A1). |

## 5. Decisions needed

1. **Deploy P-3 to cms-dev** (and repeat T3 there)?
2. **T0b:** provide network B (phone tethering), or accept T0 without the attribution check.
3. **Send the Neon support question** (T0 report §5).
4. **D32:** approve, amend, or reject. Given T0, it is recommended before public launch.
5. **P-1** at 300 per 10 s, path-only: confirm the largest group behind one IP.
6. Fix the resend-verification neutral message for non-2xx answers?
