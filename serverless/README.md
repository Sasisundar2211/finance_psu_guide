# Phase 9B serverless slice: Neon Auth on Cloudflare Pages

Covers REQ-ACC-01 to REQ-ACC-04 and DECISIONS.md D18, D19, D20 and D31. This is a development slice for Neon branch **`phase9-development` only**. It is deployed to a Cloudflare Pages **preview** alias. The production branch and DNS are out of scope.

## What it does

| Piece | Where | Purpose |
|---|---|---|
| Static pages | `public/` | Signup (with username), login, email verification landing, password reset request and confirm, Google sign-in, the D17 `session_conflict` route, and a protected dashboard. Vanilla JS and Bootstrap (REQ-WEB-06). |
| `/api/auth/*` | `functions/api/auth/[[path]].js` → `lib/auth-proxy.js` | Same-origin Neon Auth proxy (D31.1). It uses a path allow-list, rejects cross-origin writes and allows only Google as a social provider. Cookies are re-issued first-party. |
| `POST /api/session/claim` | `functions/api/session/claim.js` → `lib/session-claim.js` | Single active session (D31.2). Neon Auth validates the cookie, then `app_private.claim_session()` runs as `psu_worker`. |
| Schema | `db/migrations/0001_profiles_session.sql` | `profiles`, RLS, and `claim_session()`. Data API RPCs: `my_profile()` and `set_username()` (duplicate-username recovery). `SECURITY DEFINER` code lives only in the non-exposed `app_private` schema; `public` has thin `SECURITY INVOKER` wrappers. |
| Profile completion (D63) | `public/accounts/complete-profile/`, `db/migrations/0028_student_profile_completion.sql` | After sign-up (Google or email), students complete Full Name, Mobile No. (not OTP-verified), PIN Code (D67, `0029_student_pin_code.sql`), Qualification and How did you hear; the e-mail is read-only. RPCs `my_student_profile()` and `complete_my_profile()` (4-arg D63 / 5-arg with PIN); the owner directory shows the answers. |
| Operator tool | `scripts/neon_dev.py` | Branch-guarded `verify`, `migrate` and `worker-login`. |

Protected data is read by the browser through the **Neon Data API** with the Neon Auth JWT plus the `x-psu-session` header. RLS and `SECURITY DEFINER` functions enforce authorization; the browser is never trusted.

## Environment variables (exact names)

| Name | Secret? | Lives in | Used by |
|---|---|---|---|
| `NEON_AUTH_BASE_URL` | no (but not browser config) | Cloudflare Pages → Preview secrets/vars; `.dev.vars` locally | `/api/auth/*`, claim |
| `NEON_WORKER_DATABASE_URL` | **yes** (`psu_worker`, pooled) | Cloudflare Pages → **Preview** secret; `.dev.vars` locally | claim |
| `ALLOWED_ORIGINS` | no | `wrangler.toml` `[env.preview.vars]` (extra origins only) | `/api/*` write origin check |
| `PUBLIC_NEON_DATA_API_URL` | no (public) | GitHub `preview` environment **variable**; shell locally | `npm run build` → `public/static/js/config.js` |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | **yes** | GitHub `preview` environment **secrets** | deploy job only |
| `NEON_API_KEY`, `NEON_PROJECT_ID`, `NEON_MIGRATION_DATABASE_URL` (owner, direct) | **yes** | `serverless/.env.neon.development` on the operator machine only | `scripts/neon_dev.py` |
| Brevo SMTP, Google OAuth client secret | **yes** | **Neon Console only** | Neon Auth |

`.env.neon.development`, `.dev.vars` and the generated `config.js` and `_headers` are git-ignored. No database, SMTP or OAuth secret is ever in GitHub or the browser.

## Redirect and domain configuration (`phase9-development`)

- **Neon Console → Auth → Configuration → Domains:** add `https://phase9-dev.finance-psu-guide.pages.dev`, the exact preview alias with no wildcard. `http://localhost:<port>` is trusted automatically. `127.0.0.1` is **not**: Neon Auth answers `INVALID_ORIGIN`, so always browse `http://localhost:8788`.
- **Google Cloud Console → OAuth client → Authorized redirect URIs:** `<NEON_AUTH_BASE_URL>/callback/google`. Google redirects to Neon, and Neon redirects to our `/accounts/google/done/?neon_auth_session_verifier=…`.
- **App landing URLs (sent by the pages):**
  - `/accounts/verify-email/` (verification `callbackURL`)
  - `/accounts/password/reset/key/` (reset `redirectTo`)
  - `/accounts/google/done/` (Google `callbackURL`)
  - `/accounts/login/?error=google` (Google `errorCallbackURL`)

## One-time setup (in order)

1. Enable the **Neon Data API** on `phase9-development`: Neon Console → Data API, provider **Neon Auth**, with **"Grant public schema access" unchecked**. Copy its URL into `PUBLIC_NEON_DATA_API_URL`.
2. Put a Neon API key in `serverless/.env.neon.development` (`NEON_API_KEY=`). Then run:
   ```
   python serverless/scripts/neon_dev.py verify
   python serverless/scripts/neon_dev.py migrate --dry-run
   python serverless/scripts/neon_dev.py migrate
   python serverless/scripts/neon_dev.py worker-login
   ```
   The last command writes `.dev.vars` for local runs.
3. **Cloudflare:**
   - Create the Pages project `finance-psu-guide` with production branch `main`, which this slice never deploys.
   - Under Settings → Variables and Secrets → **Preview**, add `NEON_WORKER_DATABASE_URL` (secret) and `NEON_AUTH_BASE_URL`.
4. **GitHub:** create the environment `preview` with required reviewers. Add secrets `CLOUDFLARE_API_TOKEN` (Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID`, and the variable `PUBLIC_NEON_DATA_API_URL`.

## Tests

```
cd serverless && npm ci && npm test                            # Worker unit tests (vitest)
docker run -d --rm --name psu9b-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:18-alpine
python -m unittest discover -s serverless/db/tests -v           # SQL tests on a throwaway local PG 18
python -m unittest discover -s serverless/scripts -p "test_*.py" # branch-guard offline tests
```

Local run:
```
cd serverless
PUBLIC_NEON_DATA_API_URL=… npm run dev
```
Then open `http://localhost:8788`.

## Workers quota

Only `/api/*` invokes Functions (`public/_routes.json`); pages and assets are free static requests. Per-journey Worker cost is measured by `node scripts/measure-quota.mjs` and guarded by `test/quota.test.js`. Payment and PDF costs, the capacity formula and the risks are in [`QUOTA.md`](QUOTA.md).

## Live end-to-end checklist (`phase9-development`; none of this is claimed until run)

| # | Check | Pass criterion |
|---|---|---|
| E1 | Sign up with username, email and password | 200; `neon_auth.user` row exists with `emailVerified=false` |
| E2 | Log in before verifying | Refused with `EMAIL_NOT_VERIFIED`; no nonce issued |
| E3 | Open the Brevo verification link from a real inbox | Lands on `/accounts/verify-email/` with no error; `emailVerified=true` |
| E4 | Log in, then open the dashboard | Claim returns 200 with a nonce; `my_profile` shows the username and email |
| E5 | Log in as the same user in a second browser | Browser 1's next dashboard load goes to `/accounts/login/?error=session_conflict`; browser 1 cannot re-claim (409) |
| E6 | Password reset | Real email link → `/accounts/password/reset/key/`; new password works and the old one is refused |
| E7 | Google sign-in | Completes to the dashboard via `neon_auth_session_verifier`. **Needs a human** to click through Google's consent screen |
| E8 | Authorization, and **proof that the Data API forwards `x-psu-session` into `request.headers`** (also a CORS preflight check for that header) | Correct nonce returns the row; missing or wrong nonce gets `PSU01`; no JWT is refused; `psu_worker` cannot read tables. If the header is not forwarded, even the correct nonce gets `PSU01`, which fails closed. The contingency is then to pass the nonce as an RPC argument. |
| E9 | Duplicate username | A second account signing up with a name that differs only in case logs in normally, sees the prompt, gets `taken` for the clash and `ok` for a free name |
