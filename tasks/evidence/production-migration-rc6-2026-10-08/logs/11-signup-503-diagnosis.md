# Signed-in smoke: sign-up 503 — read-only diagnosis (2026-10-08)

Production stayed on RC6 `1cc0a3f4` throughout. No configuration, auth setting or data was changed.

## Attempts

| # | Time (IST) | Who | Request | Result |
|---|---|---|---|---|
| 1 | ~13:17:45 | operator smoke `prod_rc6_signed_in.py` (first request of the run) | `POST /api/auth/sign-up/email`, new address | **HTTP 503** |
| 2 | 13:21:56 | engineering, one controlled retry, address `financepsuguide+rc6diag1@gmail.com` (owner's mailbox alias), random password never printed | same | **HTTP 200**, CF-RAY `a473902e2d22ff72-BOM`, user `a8a8e6b7-a161-471a-8578-99d529d6ef47` created **unverified**, `token: null` (verification still required) |

The live log tail for attempt 2 did not attach (wrangler needs an explicit deployment id non-interactively); Pages
Functions keep no log history, so no Worker log line exists for attempt 1.

## Evidence (read-only)

- `app_private.auth_email_budget` had **no row for 2026-10-08 after attempt 1**; after attempt 2 it has
  `(2026-10-08, 1)`. A sign-up that passes the D32 limiter writes that row in the same transaction, so attempt 1
  failed **at the D32 limiter step — before Neon Auth and before any verification e-mail**.
- `neon_auth.user`: 3 users (all verified, newest 2026-10-07 20:17) after attempt 1 → **no partial account from the
  503**; 4 users (1 unverified = the attempt-2 diagnostic account) after attempt 2. Not deleted.
- Neon operations, endpoint `ep-odd-hill-azmr9yq0`: `suspend_compute` **13:00:47**, `start_compute` **13:17:45
  (1085 ms)**; `suspend_timeout_seconds = 0` (Neon default idle suspend, ~5 min).
- `lib/d32.js:18` `D32_DB_TIMEOUT_MS = 1500`; `lib/auth-proxy.js` `emailThroughD32`: limiter error/timeout →
  `503 {"error":"limiter_unavailable"}` (fail closed, D32 rev 1 §8). Sign-in uses the same limiter and timeout.
- Unaffected and verified: email/password sign-up enabled (attempt 2 = 200), e-mail verification required
  (`emailVerified:false`, `token:null`), Neon Auth base URL and the 4 core production secrets present (deploy guard,
  `06-deploy.txt`), `psu_worker` may execute `d32_email_hit`, sign-in/claim/admin all PASS in the same run.

## Classification

**D (transient: database cold start) surfaced by A (our D32 limiter's 1.5 s fail-closed timeout).** Not B (Neon Auth
was never called), not C (no e-mail dispatched), not E (the script sent a correct request; attempt 2 with the same
shape succeeded). It is a latent RC1+ behaviour, not introduced by RC6 (`lib/d32.js` and `lib/auth-proxy.js` are
unchanged RC5 → RC6).
