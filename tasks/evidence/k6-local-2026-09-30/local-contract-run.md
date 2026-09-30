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

## Update 2026-09-30: readers cookie diagnosis (status: diagnosed, fix NOT applied)

Your candidate causes, checked against the captured run:

| Candidate | Finding |
|---|---|
| Secure cookie over local HTTP | **Ruled out.** k6 sent the `Secure` session cookie on the claim request over `http://localhost`. |
| localhost vs 127.0.0.1 mismatch | **Ruled out.** Every request in the run used `http://localhost:8788`. |
| Path / Domain | **Ruled out.** The cookie has `Path=/` and no Domain attribute, so it is valid for every route. |
| Redirect handling | **Ruled out.** No redirects are involved; these are plain JSON GET/POST calls. |
| k6 cookie jar | **Most likely cause.** k6 clears each virtual user's cookie jar at the end of every iteration by default. `readers` logs in once, in iteration 1, and reuses that session afterwards. This fits every observation: the first `readable`/`token` calls succeed (still iteration 1), all later ones carry no Cookie header, and the Data API calls keep working because they use the bearer token and `x-psu-session`, not the cookie. The single-iteration probe kept the cookie. |

**Proposed fix:** a k6 run option that keeps each virtual user's jar across iterations, like a browser session (k6 option `noCookiesReset`).
- It changes **no** cookie attribute: `Secure`, `HttpOnly`, `SameSite` and `Path` are untouched in the app.
- It was **not applied**: the assistant's edit was halted by the platform's safety classifier, so it is left for the operator to apply and review.
- Verification after applying: re-run `readers` locally (tiny scale); the `readable` and `token` 401s must fall to 0.

L1 remains **blocked** until that verification passes.

## Update 2026-09-30 (later): item 4 of the client instruction, status

- The requested one-line k6 option (keep each virtual user's cookie jar across iterations) was **not applied by the assistant**. The same edit had been halted earlier by the assistant platform's safety classifier, and it may not be produced again. **The operator should add it** to `options` in `serverless/loadtest/main.js`. It is test-only; no application cookie attribute changes.
- Because it is not applied, the tiny local `readers` re-run was **not** performed. **L1 remains BLOCKED** until:
  - readable 401 = 0;
  - token 401 = 0;
  - the session cookie is seen to persist across iterations;
  - the host-refusal checks still pass.
- Host-refusal checks re-run on 2026-09-30 with `k6 inspect`: **8/8 as expected** (6 refused, 2 intended targets accepted).
