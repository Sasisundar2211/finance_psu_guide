# N1 — R1a applied in development (cookie-gated superseded-nonce lookup)

- Review: `tasks/reviews/R1-worker-nonce-lookup.patch` applied unchanged (`git apply`), commit `4310128`.
  Scope check: the change is inside `verify()` of `lib/cms/neon-adapters.js` (CMS routes `/api/admin/*`,
  `/api/assets/*`, `/api/catalog`) and only in the branch where Neon Auth reports no live login.
  `/api/auth/*` (email/password, Google, password reset, get-session) and `/api/session/claim` do not run it.
- Unit: vitest 194/194 at `4310128` (new test: no cookie / unrelated cookie / look-alike cookie name → 401, 0 SQL).
- Deployed: **`aa760ab2`** (commit `66304a2`, R1a + P5) to the `cms-dev` alias, 2026-09-29 02:07:11–02:07:40 IST.
  Previous `bea875f9` and known-good `94334018` kept; `phase9-dev` untouched.

## Hosted regression (2026-09-29 02:08–02:17 IST)

| Check | Result | Evidence |
|---|---|---|
| E1–E9 (signup, verify, login, session validation, claim, single session PSU01, reset, username) | **36 PASS / 0 FAIL**, 3 MANUAL (owner-confirmed earlier), 1 INFO; 3 throwaway accounts deleted by the script | `e2e-E1-E9-hosted.txt` |
| Password recovery (E6) | reset request 200, token found, new password set, old refused 401, new works, token single-use | same |
| Google login start (E7, automated part) | init 200 + challenge cookie; redirect to accounts.google.com with client_id, Neon callback, `email profile openid`, PKCE S256 (consent itself stays MANUAL) | same |
| **Displaced browser on a CMS route** (the case R1a could break) | disposable account `z668ve`; A signed in, B signed in 02:12:56; A's next `/library/` load → `/accounts/login/?error=session_conflict`, "signed in on another device"; B stays on `/library/` | `screenshots/R1-browserA-displaced.png`, `R1-browserB-current.png` |
| Legitimate anonymous requests | `/` 200, `/library/` 200, `/api/catalog` 200, `/api/auth/get-session` 200 | `http-anonymous.txt` |
| Cookie-less random nonce / no nonce / forged cookie + random nonce on `/api/assets/readable` | 401 / 401 / 401 | same |

Cleanup: account `z668ve` deleted (dry-run first); DB back to baseline (owners 0, users 3, sessions 2).
Not observable from outside: whether the cookie-less 401 skipped the database (the unit test asserts 0 SQL calls).
