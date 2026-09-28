# Cloudflare Workers Free quota: measured and modelled consumption

**Status (2026-09-26).** Auth numbers are **measured** by running the real browser client against the real Pages Function handlers (`scripts/measure-quota.mjs`, guarded by `test/quota.test.js`). Payment and PDF numbers are **modelled** from the approved API contract (API.md §10.2, §10.3, §10.5, §10.6), because those Workers are not built yet. Usage profiles below are **illustrative inputs, not forecasts**. Real usage must come from client data or analytics (D7, D27).

## The quota (Cloudflare docs, checked 2026-09-26)

- Pages Functions requests count against the **Workers Free quota: 100,000 requests/day per account**, shared with every Worker. It resets at **00:00 UTC (05:30 IST)**.
- Static asset requests are **free and unlimited** when they do not invoke a Function. `public/_routes.json` limits Functions to `/api/*`, so every page, JS, CSS and PDF-viewer asset is free.
- Per invocation: 10 ms CPU, 50 subrequests, 128 MB memory.
- On exhaustion, Cloudflare serves **Error 1027** ("fail closed"), or "fail open" serves static assets instead. Neither setting bypasses authorization here: all authorization lives in Neon (RLS and server-only functions), and `/api/*` has no static fallback.
- **Not counted:** Neon Data API calls (protected reads, mock checkpoint/submit, order status, listings), Neon Auth itself when reached through the proxy (the proxy invocation is what counts), and direct R2 GETs of presigned URLs.

## Update 2026-09-28: measured on the dev preview

Hosted analytics and the CMS as built: `tasks/evidence/usage-perf-2026-09-28/usage-and-performance.md`.
Two corrections to the model below: (1) the CMS **streams PDF bytes through the Worker**
(`/api/assets/<id>/pdf`), so each open costs 1 Worker request + 1 R2 read — not a free presigned R2 GET;
(2) measured Worker CPU p99 ≈ 10 ms, at the Free per-request limit.

## Measured: authentication (D31.1 proxy + D31.2 claim)

| Journey | Worker requests | Upstream subrequests | Data API |
|---|---|---|---|
| Sign up | 1 | 1 | 0 |
| Resend verification email | 1 | 1 | 0 |
| Log in, email + password (proxy + claim) | **2** | 3 | 0 |
| Protected page view while JWT valid (same tab) | **0** | 0 | 1 |
| Protected page view in a new tab | 1 | 1 | 1 |
| Protected page view after JWT expiry | 1 | 1 | 1 |
| Google sign-in, start + complete (incl. claim) | 1 + 2 | 1 + 3 | 0 |
| Password reset, request + set | 1 + 1 | 1 + 1 | 0 |
| Sign out | 1 | 1 | 0 |

**Change in this pass:** before it, **every protected page view cost 1 Worker request** (`/api/auth/token`). Now the claim returns Neon's `set-auth-jwt`, and the browser caches the JWT per tab, bound to the session nonce, until 30 s before `exp`. For 10 page views after login, the cost went from 10 Worker requests to 0 (the before/after run is reproducible with `--client`).

JWT lifetime is assumed to be 900 s. **Neon's real value must be measured live.** Refreshes scale as active minutes ÷ JWT minutes.

## Modelled: payment and PDF Workers (API.md §10; not yet built)

| Event | Worker requests | Notes |
|---|---|---|
| Checkout: create order | 1 per attempt | JWT verify, session check, Razorpay Orders API, and DB insert: about 3–4 subrequests. §10.2 already requires a per-user created-order limit. |
| Razorpay webhook | 1 per delivery | Subscribe **only** to `payment.captured` (§2 ignores everything else). Every Razorpay retry and every forged or invalid-signature request also counts. |
| Chapter PDF open (§10.3) | 1, or 2 with the single allowed retry | D24 signing moves to a Worker under D31, because Neon has no Vault. The PDF bytes come straight from R2 (free). |
| Previous paper open (§10.6) | 1–2 | Fails closed until D29's access tier is decided. The listing is on the Data API (0). |
| Practice chapter payload (§10.5) | 1 | |
| Mock start or resume (§10.4) | 1 | Payload reference. Checkpoints and submit are on the Data API (0). |

## Capacity formula (per active student per day)

```
W = 2·logins (+1 per Google login) + new_tabs + ⌈active_min / jwt_min⌉ + sign_outs
  + pdf_opens·(1 + retry_rate) + paper_opens + practice_opens + mock_starts
  + checkouts + payments·(1 + webhook_retries)
Students/day ≈ (100,000 − bot/junk − webhook overhead) / W
```

| Illustrative profile | W | Max active students/day (no bot traffic) |
|---|---|---|
| Light: 1 login, 30 min, 2 PDFs | 5 | ~20,000 |
| Moderate: 1 login, 2 tabs, 60 min, 5 PDFs, 1 practice, 1 mock, sign out | 15 | ~6,600 |
| Heavy: 2 logins, 4 tabs, 180 min, 15 PDFs, 3 practice, 2 mocks, sign out | 40 | ~2,500 |

Payments are small by comparison: 500 purchases/day costs about 1,000 requests.

**Reading against D27:** D27's target is 4,000–5,000 users **concurrently** online. Daily actives are normally larger than peak concurrency. At the moderate profile, 5,000 daily actives alone use about 75% of the quota before bots, retries and webhooks. **The free Workers quota is a binding constraint on the D27 target.** Under D27 the client chooses: reduce usage, change architecture, or pay. Nothing has been purchased or upgraded.

## Risks

1. **Quota exhaustion by anonymous traffic.** `/api/auth/*` and the webhook are reachable without login, and every request counts, even ones the code refuses in microseconds. On exhaustion, login, checkout and PDF opens stop until 05:30 IST. Payments are not lost: Razorpay retries webhooks (its retry window must be verified), and the grant stays webhook-only and idempotent (REQ-PAY-02).
2. **`*.pages.dev` is outside the zone WAF.** Rate-limiting rules attach to the `financepsuguide.com` zone, not to `finance-psu-guide.pages.dev`, so the pages.dev alias's `/api/*` is unprotected.
3. **The Free rate-limiting allowance is thin:** 1 rule, 10 s period, per-IP, path match only (Cloudflare WAF docs).
4. **CPU is not yet measured** on the real runtime. The handlers do no heavy compute; confirm with Workers metrics on the preview deployment.

## Options to reduce consumption (each needs approval where marked)

| Option | Saves | Needs |
|---|---|---|
| Merge sign-in and claim into one Worker call (`POST /api/session/login`) | 1 per login | Design change to D31.1 (no cost) |
| Longer Neon JWT lifetime, if configurable | Refreshes ∝ 1/lifetime | Live check; trades against D20 step 6's short-token intent |
| Presign PDFs and payloads in Postgres instead of a Worker | ~all PDF/payload requests | D24 spike and **client approval** (puts an R2 credential in the DB) |
| One zone rate-limit rule on `/api/auth/*` | Bot traffic | **Approval** (production zone setting) |
| Serve `/api/*` only on the custom domain; protect `*.pages.dev` with Cloudflare Access | Bot traffic on pages.dev | **Approval** (account setting) |
| Workers Paid (removes the daily limit) | — | **Client purchase decision (D27); not done** |
