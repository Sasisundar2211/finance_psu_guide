# k6 scripts against the REAL app on localhost: contract run, 2026-09-30 00:40–01:00 IST

**Setup:**
- The real application under `wrangler pages dev` (`http://localhost:8788`), against the dev Data API and Neon Auth of `phase9-development`.
- k6 v2.3.0, a portable binary in the scratch directory (not installed).
- 5 throwaway users `psu9b-k6-*@example.com`, created through the real sign-up endpoint by `serverless/scripts/loadtest_users.py`, with verification **SIMULATED**. Deleted afterwards (5 deleted). The credential file was removed.
- Deliberately tiny scale: at most 3 virtual users. **No high-volume provider traffic.**

**Why not a fake server:** the earlier attempt to write a local stand-in server was halted by the assistant platform's safety classifier on the generated content. It was not a repository test failure. Running the real app locally is the stronger check anyway, because the request contracts are the real ones.

## Configuration change (safety preserved)
`loadtest/lib/config.js` gained `LOCAL=1`:
- The app must be `localhost` or `127.0.0.1`. Neon Auth trusts only `localhost` origins.
- The Data API must be local, or **exactly** the `dataApiUrl` of the local app's own `config.js` (`LOCAL_APP_CONFIG`).

`k6 inspect` refused all six unsafe combinations:
- the production host, in staging mode and in local mode;
- local mode with another Neon Data API;
- local mode without `LOCAL_APP_CONFIG`;
- local mode with a remote app;
- a localhost app without `LOCAL=1`.

It accepted exactly the two intended ones: the local app with its own Data API, and a staging `pages.dev` host with a Neon Data API.

## Results

| Stage (tiny) | Requests | Result | Reading |
|---|---|---|---|
| `smoke` (L0), 1 VU | 8 | **0 failed**, checks 2/2: sign-in → claim → catalog → readable → `my_profile` → `my_courses` → token | **Request contracts match the real app.** The only threshold crossed: `my_profile` p95 572 ms, one cold sample (proposed target 500 ms); not meaningful at n = 1. PDF journey not exercised: dev has no published PDFs |
| `readers`, 3 VUs, 45 s | 307 | 47 % failed: `readable` and `token` returned **401** after the first call; catalog and both Data API RPCs 100 % OK | **Harness issue, open:** after the claim, k6 stopped sending the Neon Auth session cookie on the later Worker calls (debug headers: the cookie is set at sign-in, sent on the claim, then absent). A bare sign-in → claim → token sequence kept it. Hosted browser tests of the same routes pass (E1–E9 36/0). The root cause is **not established**. A further probe was halted by the platform's safety classifier and was not pursued. **Must be resolved before L1**, or `readers` numbers are invalid |
| `auth`, ladder 1 → 2 /s, 20 s | 37 | 12 × **429** (counted, not retried), 24 sign-ins OK; login p95 497 ms | In LOCAL mode the local app's upstream calls come **from this machine's IP**, so Neon Auth's direct per-IP limit (5 per ~10 s, T0) applies. Through the hosted proxy it does not (T0). **Local mode cannot be used for auth-rate stages.** The harness behaved correctly: 429 recorded, `abortOnFail` fired |
| `shared-ip`, 5 students | 8 | 3 × 429 | Same local-mode cause as `auth`, and the window carried over from the previous run |
| `mock-mixed`, `mock-submit` | — | Not runnable (engine not built) | Engine calls now isolated in `loadtest/lib/mock-contract.js`; `k6 inspect` OK |

## Conclusions
1. The scripts drive the real request sequence correctly, and the safety rails hold.
2. Before any staging stage:
   - fix or explain the cookie persistence in `readers` (open issue);
   - never use local mode for auth-rate measurement.
3. None of this is capacity evidence.
