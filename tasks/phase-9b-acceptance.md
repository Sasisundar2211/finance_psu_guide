# Phase 9B acceptance record: Neon Auth slice (freeze)

Scope: REQ-ACC-01…04, DECISIONS.md D18, D19, D20, D31. Neon branch `phase9-development`
only, served locally by `wrangler pages dev` at `http://localhost:8788`. Not deployed to
Cloudflare; production branch and DNS untouched.

Frozen at commit: the commit that adds this file (parent `06602e7`), tag `phase-9b-freeze` (local only).

## Final regression (2026-09-27, 02:2x IST)

| Suite | Command | Result |
|---|---|---|
| Worker/page unit tests | `cd serverless && npx vitest run` | 38 / 38 pass |
| SQL tests (throwaway PG 18) | `python -m unittest discover -s serverless/db/tests` | 39 / 39 pass |
| Branch-guard offline tests | `python -m unittest discover -s serverless/scripts -p "test_*.py"` | 6 / 6 pass |
| Live E1–E9 on `phase9-development` | `python serverless/scripts/e2e_live.py` | 36 PASS, 3 MANUAL, 0 FAIL; test accounts deleted |

## Acceptance checklist (serverless/README.md E1–E9)

| # | Check | Automated (live) | Manual (real inbox / real Google) |
|---|---|---|---|
| E1 | Signup with username, email, password | PASS | – |
| E2 | Login before verification refused, no nonce | PASS | – |
| E3 | Verification link from a real inbox | simulated only | PASS (user, real Brevo email) |
| E4 | Login, claim nonce, dashboard shows username + email | PASS | PASS (real browser) |
| E5 | Second device displaces the first (`session_conflict`), no re-claim | PASS | PASS (two real browsers, after Fix 3) |
| E6 | Password reset: new works, old refused, token single-use | PASS | PASS (real email link, after Fix 1) |
| E7 | Google sign-in; links to the existing account, no duplicate | start/PKCE PASS | PASS (user at Google consent; one `neon_auth.user`, credential + Google linked) |
| E8 | Data API authorization: nonce, JWT binding, no table reads, CORS | PASS (13 checks) | – |
| E9 | Case-only duplicate username recovery | PASS | – |

Defects found in manual testing and fixed before freeze (commit `06602e7`):
reset page read the email after disabling the field (E6); signup claimed "Account
created" for an existing email; dashboard treated network errors as session loss (E5 UX).

## Known limits carried forward (not blockers for the slice)

- The slice is authentication only: no catalogue, library, PDF, practice, mock, payment
  or admin on the serverless stack yet (later 9x slices).
- Neon Auth rate-limits password-reset requests (HTTP 429 after rapid reruns); wait
  before re-running E6.
- `127.0.0.1` is not a trusted Neon Auth origin: always browse `http://localhost:8788`.
- Cloudflare preview deploy not yet performed (see serverless/README.md "One-time setup").
