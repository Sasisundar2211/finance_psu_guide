# Performance baseline (release-critical, NOT the 4,000–5,000 scale test) — 2026-10-06

Target: cms-dev `https://cms-dev.finance-psu-guide.pages.dev` (deployment `5888e3ca`, commit `ce81c65`) +
Neon `phase9-development`. Production untouched.

## Harness fix
- `noCookiesReset: true` in `serverless/loadtest/main.js` (`4d1789e`): each VU keeps its cookie jar across
  iterations, so the Neon Auth session survives the claim (root cause of the 2026-09-30 401s on
  `/api/auth/token` and `/api/assets/readable`). Pinned by `test/loadtest-options.test.js`; `k6 inspect`
  (grafana/k6, readers) resolves `"noCookiesReset": true`.

## Load-test host guards (k6 init, no request sent) — PASS 8/8 refused, 2/2 accepted
| Case | Result |
|---|---|
| 1 production app host (financepsuguide.com) | REFUSED |
| 2 production name inside the Data API URL | REFUSED |
| 3 local app without LOCAL=1 | REFUSED |
| 4 LOCAL=1 with a remote app | REFUSED |
| 5 LOCAL=1, remote Data API, no LOCAL_APP_CONFIG | REFUSED |
| 6 LOCAL=1, Data API ≠ the local app's own config | REFUSED |
| 7 arbitrary host (example.com) | REFUSED |
| 8 mock scenario without a fixture | REFUSED |
| A staging cms-dev, readers | ACCEPTED |
| B LOCAL=1 with the app's own Data API, smoke | ACCEPTED |

## Hosted app guards on cms-dev (anonymous, port 443) — PASS
| Request | Status | Expected |
|---|---|---|
| GET /api/auth/token, no session | 401 | 401 |
| GET /api/assets/readable, no session | 401 | 401 |
| POST /api/session/claim, no session | 401 | 401 |
| GET /api/admin/catalog; POST /api/admin/courses, /reorder, /subjects | 401 ×4 | 401 |
| POST sign-in with foreign Origin / no Origin | 403 / 403 | 403 |
| GET /api/auth/admin/list-users (not on the proxy allow-list) | 404 | 404 |
| GET /, /dashboard/, /static/js/psu-auth.js | 200 | 200 |
Headers on `/`: CSP `default-src 'self'…`, `x-frame-options: DENY`, `x-content-type-options: nosniff`,
`referrer-policy: strict-origin-when-cross-origin`. (HSTS is set at the production zone, not on pages.dev.)

## Pending (needs port 5432 to create + mark-verify throwaway `psu9b-k6-*@example.com` users)
- L0 smoke (1 VU, every journey) and L1 (readers, small VUS) on cms-dev: session persistence across
  iterations, protected reader flow (readable list → PDF open), authenticated 401 count = 0; users deleted after.
