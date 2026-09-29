# Neon support question (final, sanitized) + proxy limiter investigation — 2026-09-29

Status: **ready for the client to submit.** Not sent by us (the Neon account and support channel belong to the client, D30).

**Before submitting, the client authorizes two things:**
1. Sending the request.
2. The proposed test rates in Q5. These are taken from `capacity-plan-5000.md` stages A1, A2 and SH.

No high-volume managed-auth test runs until Neon replies, and none exceeds what Neon approves. If Neon
approves less, the capacity plan's A-stages shrink to the approved rate, and the report states the
resulting limit. The acceptance criteria are not lowered to match.
Sanitized: no project/branch IDs, hostnames with IDs, e-mail addresses, IPs, request IDs or secrets. When
submitting, Neon support may ask for the project ID; the client can add it in the support form's own field
(not pasted into this text, which may be shared further).

---

## Text to paste

**Subject:** Managed Better Auth rate limits for email/password when called through a server-side proxy

Hello Neon team,

We use Neon Auth (Managed Better Auth) with email/password and Google sign-in. The browser never calls
Neon Auth directly: all `/api/auth/*` requests go to a same-origin proxy running on Cloudflare
Workers/Pages Functions, which forwards them to our Neon Auth base URL. Following the pattern in your
SDK's server proxy, the proxy sends `x-neon-auth-middleware: true`, forwards `user-agent`, `authorization`,
`referer`, `content-type`, `origin` and Neon Auth cookies, and does **not** forward `x-forwarded-for` or
any other client-IP header.

In a small test on a development branch (wrong-password sign-ins with never-registered test addresses,
at most 8 requests per series, stopped at the first 429):

- **Direct** calls to the Neon Auth base URL: the 6th `POST /sign-in/email` within ~2.3 s returned
  **429** with `x-retry-after: 9`. Changing the e-mail address did not reset it, so it looks keyed on the
  caller's IP.
- **Proxied** calls (through our Worker): **8** requests in 4.6 s all returned 401; no 429.

Questions:

1. What are the Managed Better Auth rate limits (window, maximum, key) for `/sign-in/email`,
   `/sign-up/email`, `/request-password-reset`, `/send-verification-email` and `/reset-password`?
   Are there also per-account or per-project limits, and are e-mail sends capped separately?
2. For requests from our proxy, which client address is used as the rate-limit key? Does the service
   see an IP for them at all? If no usable IP is found, is limiting skipped (as in open-source Better
   Auth, where the limiter is bypassed when `getIp` returns null)? Does `x-neon-auth-middleware: true`
   change rate limiting in any way?
3. Is there a supported way for a server-side proxy to pass the end user's IP (for example a trusted
   `x-forwarded-for` from our Worker) so that your per-IP limits apply per student? If so, how is that
   header trusted, so that it cannot be spoofed by a direct caller?
4. Many of our users share one public IP (100–1,000 students at a coaching centre or campus). If we
   pass the end-user IP, can the per-IP limits be raised or configured per project so that such a group
   is not blocked at the start of a class?
5. May we run a staged authentication load test against a **separate Neon project created only for
   staging** (synthetic accounts only, no e-mail provider configured)? The proposed profile is:
   - **Account set-up:** create about 5,000 pre-verified test users through the Neon API, at no more than
     5 per second (about 17 minutes), before the test day.
   - **Sign-in ladder:** 1 → 3 → 6 → 12 → 17 sign-ins per second, each step held 2 minutes and
     stopped at the first unexpected error. That is about 10 minutes, and at most about 1,020 sign-ins
     in the busiest minute.
   - **Mixed step:** about 6 sign-ins per second for 15 minutes, while simulated readers use the
     application.
   - **Classroom check:** up to 300 sign-ins from one IP address within 30 seconds.

   Which of these steps are acceptable? What notice, plan tier and limits do you require, and is there
   a contact to inform beforehand? We will not exceed what you approve.

Thank you.

---

## Investigation: does the proxy use a server-side mechanism that bypasses Better Auth's limiter?

**Short answer:** very likely yes, but not through a special "server" path. The likeliest cause is that
our proxy gives Neon Auth **no usable client IP**, and open-source Better Auth **skips rate limiting
when it cannot determine an IP**. Only Neon can confirm that its managed service does the same (Q2).

| Evidence | Source | What it shows |
|---|---|---|
| Our proxy forwards only `user-agent`, `authorization`, `referer`, `content-type`, sets `origin`, Neon cookies, and `x-neon-auth-middleware: true`. It never forwards `x-forwarded-for`, `x-real-ip` or `cf-connecting-ip` (deliberate; test in `auth-proxy.test.js`). | `serverless/lib/auth-proxy.js` `REQUEST_HEADERS`, `forwardToNeonAuth()` | Upstream sees no client-IP header from us. |
| Better Auth's limiter: `const ip = getIp(req, options); if (!ip) return;`, meaning **no IP → no limit**. `getIp` reads only the configured `advanced.ipAddress.ipAddressHeaders` (default `x-forwarded-for`). | better-auth PR #1959 (rate-limiter/index.ts), issue #2633 "Rate limit does not work when IP is unknown", issue #8615 + PR #8617 ("missing client IP… ensured no 429 is returned"), PR #7939 ("skips when IP is missing") | In open-source Better Auth, a request without the configured IP header is not rate-limited. |
| Direct calls *were* limited at 5 per window. | T0 `probe.jsonl` | Presumably Neon's edge derives a client IP from the TCP peer for direct callers (inference, not documented). |
| Proxied calls from a Worker would, by the same logic, carry the **Worker's egress IP**, not "no IP". If Neon keyed on that, all our users would share one key and we would have hit 429 at request 6. We did not (8/8 → 401). | T0 | Either Neon ignores/overrides the IP for these requests, or egress addresses vary per subrequest. The observation alone cannot separate the two. |
| `x-neon-auth-middleware: true` is described by Neon's SDK docs as a signal *to the application's own downstream handlers* ("so downstream handlers know auth middleware already ran"). No Neon document says the managed service reads it. | `neon-js/packages/auth/BUILDING-AN-ADAPTER.md` | No evidence that this header is a rate-limit bypass. It is still asked in Q2 because we cannot see the managed code. |
| A third-party Neon Auth integration guide (Dyad) tells proxies to forward a **trusted** `x-forwarded-for` "so Better Auth can derive the real client IP for upstream rate limiting". Its code review warned that dropping it collapses limiting to the proxy IP. | dyad-sh/dyad `add-authentication.md`, PR #3474 | Community practice, **not** Neon policy; treat as unverified for our tenant. |

**Ranking of explanations** (for T0 §3.3):
1. **No usable IP → limiter skipped.** Consistent with Better Auth source and with 8/8 un-limited. *Most likely.*
2. **Worker egress rotation** spreads requests over several IP keys. Would give partial limiting at higher
   volume; cannot be excluded at 8 requests.
3. **`x-neon-auth-middleware` treated as trusted/server-side.** No documentary support; least likely.

**What we must not do before Neon answers:** start forwarding `x-forwarded-for`/`cf-connecting-ip`.
If Neon honours it, every coaching-centre student behind one IP would share a **5 per ~10 s** sign-in
budget (T0 direct figure), which blocks a class of 100 within seconds. That trade-off is exactly Q3/Q4,
and it belongs in D32 (per-account counters of our own), not in a header change.

**Two-network test (task 3):** deferred. It can only distinguish explanation 2 from 1/3 for *direct*
traffic; Neon's answer to Q2 may make it unnecessary.
