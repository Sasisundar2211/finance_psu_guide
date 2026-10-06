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

## L0 / L1 on cms-dev (2026-10-06 ~20:05 IST, hotspot) — PASS
5 throwaway `psu9b-k6-*@example.com` accounts created through the real cms-dev sign-up, SIMULATED
verification (`loadtest_users.py --http`: same guarded SQL over Neon's HTTPS SQL endpoint, because this
hotspot also blocks 5432), **deleted afterwards (5 deleted)**; credentials file removed.

| Run | Result |
|---|---|
| L0 smoke (1 VU) | sign-in 200, claim 200, token 200, catalog 200 ×2, readable 200, rpc my_profile/my_courses 200, PDF 404 (not entitled = correct). **401 = 0** |
| L1 attempt 1 (10 VUs on 5 accounts) | Invalid setup: 2 VUs per account, so D20 single-active-session correctly displaced the older login (claim 401 ×4, PDF 409 ×2). Not an app defect; rerun with 1 VU per account |
| L1 attempt 2 (5 VUs) | Aborted by the proposed `http_req_failed` threshold counting expected PDF 404s; all statuses otherwise 200 |
| **L1 final (5 VUs, 3 min, heavy)** | **exit 0, checks 100 %**. 5 sign-ins for 5 VUs over 3 min (no re-login: **session cookies persisted**), claim 200 ×5, token 200, readable 200, rpc 200, PDF 404 ×5 (not entitled), **401 = 0, 409 = 0, 5xx = 0** |

Latency (ms, p50/p95, hotspot → Singapore): sign-in 756/942, claim 350/449, PDF open 347/523,
readable 299/346, catalog 155/267, token 306, rpc 140–321. (L0 `my_profile` single cold sample 625 ms
tripped the proposed 500 ms p95; thresholds are proposals, capacity plan §5.)

Harness fix during the run: `openPdf` marks 404 (not entitled) as an expected status, so only 401/409/5xx
count as failures (test pinned in `test/loadtest-options.test.js`).

Not run (by instruction): the 4,000–5,000-user scale test — post-handover public-scale gate.
