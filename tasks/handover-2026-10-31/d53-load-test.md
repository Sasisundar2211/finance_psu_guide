# D53 load test and Neon Auth investigation, updated 2026-11-02

**Not capacity evidence.** One Mac, `cms-dev`, the development database, small synthetic PDFs, compressed think time. It does not show the site can serve 4,000-5,000 users. **Production-scale launch stays blocked** until the targets below are met on a production-like setup.

## Results on D53 (no fix)

| Ladder | Users | Requests/s | p95 | Errors |
|---|---|---:|---:|---:|
| Static pages | 20 / 50 / 100 | 18 / 39 / 48 | 320 / 840 / 3,819 ms | 0% |
| Public API | 5 / 10 / 20 | 2.4 / 4.9 / 9.6 | 160 / 136 / 187 ms | 0% |
| Signed-in readers | 5 / 10 | 1 / 2 | about 300 ms | 0% |
| Signed-in readers | 25 | 4.3-4.6 | 216-235 ms | **25-27%** |
| Signed-in readers | 50 | 7.3-7.8 | 303-800 ms | **28-31%** |

Throughput at 100 static users stalled at about 48 requests/s, which points at this Mac's connection. A Cloudflare limit was not established.

## Root cause: Neon Auth limits `get-session`

**Correction:** an earlier version of this report said errors looked like a sign-in burst and cleared under steady load. That was wrong. The fixed window simply reset, and the limit can trip again.

| Finding | Evidence |
|---|---|
| Every protected Worker request calls `get-session` once | `lib/cms/neon-adapters.js:81` |
| The call answers 429 `"Too many requests"`, with `x-retry-after` near 60 s | 119 of 132 follow-ups in `neon-429-capture.txt`; the other 13 had recovered by then |
| The Worker turns that into `503 AUTH_UNAVAILABLE` and fails closed | `lib/cms/neon-adapters.js:312` |
| The countdown is shared across different users | Falling hints from different VUs in one window |
| One session at 1 call/s for 74 s: clean | `neon-probe.txt` |
| One session at about 3 calls/s: 429 after 197, then 78, then 37 calls, with cool-downs | `neon-probe.txt`. So it behaves like a refilling bucket, not a fixed count |
| Under the ladder, about 100 session calls in 60 s came before the first 429 | Point data, one run |
| **Second limit:** `/api/auth/token` also returns 429 | 29 in a 6-minute hold at 25 users |
| Sustained safe rate for `get-session` | Between 1 and about 1.7 calls/s, on the dev project |

The capacity plan needs 15-31 Worker requests/s at 5,000 students. **Not determined:** what the limit is keyed on, whether the production project differs, and any limit Neon has not published. Neon documents no number.

**Security finding, in production today:** anyone can spend this limit without an account, because a request with any well-formed nonce and no cookie still calls upstream. A simple anonymous loop could keep sessions in 429, so real users would see 503. It fails closed, so this is availability, not access. The fix branch closes the no-cookie path. A garbage cookie still costs a call, so a Cloudflare rate-limit rule is also recommended.

## Proposed fix: D54, separate branch, NOT in D53

Branch `feat/auth-session-mapping-cache`, draft PR. Remembers, per isolate for 10 minutes, SHA-256 of a session cookie mapped to its user and session ids. `app_private.cms_actor` still checks on every request that the session row exists, is unexpired, is active and matches the nonce. Upstream failures still answer 503. Checkout still asks Neon Auth directly.

| Test on `8fb57ce`, `cms-dev` | Result |
|---|---|
| After sign-out, with a warm cache | Refused every time, 401 |
| After a newer login | Refused every time, 409 (a first version gave 401 too; found by this test and fixed) |
| Wrong nonce / expired row / forged cookie | Refused every time |
| Same ladder to 25 readers | **0 `pdf` or `readable` errors**, against 132 without the fix |
| Hold 25 readers, 6 min | 4.9 requests/s, p95 428 ms, 1.66% errors, **all `/api/auth/token` 429** |
| Independent security review | No Critical or High; 73 owner routes tested against each database refusal |

**Later commit:** `2097c3c` adds the review's fixes (no upstream call without a cookie; no mapping when another credential is present; wiring and eviction tests). Its unit tests pass, but it has **not yet been run on the hosted stack**.

**Before D54 can be released:**
- Rerun revocation and ladder tests on the final commit.
- Solve or size the `/api/auth/token` limit, and sign-in bursts, which D54 does not change.
- Measure real cache hit rates: k6 from one machine probably hits fewer isolates than real students. Real students also make far fewer requests each, so the 10-minute window may help less.
- The owner decides whether it ships, since it touches authentication.

**Limit of the fix:** rotating Neon Auth's signing secret would take up to 10 minutes per isolate to reach a remembered cookie. Revocation must delete `neon_auth.session` rows.

## Proposed launch targets (bind once the client approves them, D7)

From capacity plan §5, restated. A stage passes only if every row holds, at each step up to the 4,000-5,000 target, held for at least 60 minutes.

| Measure | Proposed target |
|---|---|
| Signed-in reader, Worker and auth errors | Below 0.1% of requests; zero sustained `AUTH_UNAVAILABLE` |
| 429 for legitimate users | Zero, of any origin, including `get-session` and `token` |
| Authorized PDF open, Worker time to first byte | p95 below 1 s |
| PDF open to first page, 5 MB, India browser | p95 below 4 s on broadband |
| Data API reads | p95 below 500 ms |
| Sign-in + claim | p95 below 2.5 s; p99 below 5 s |
| Quota | Zero Cloudflare 1027 errors; Neon compute below 80% |
| Single-session rule | Holds for every test user after the run |

## Requirements for a real result

1. The client sends the prepared Neon question, including the `get-session` and `token` limits.
2. Separate Cloudflare account and Neon project, so production's quota is untouched.
3. Runners on GitHub Actions, not one Mac.
4. Client approval of the targets above.

## Departures and limits

- The capacity plan says load tests must not run on the client's Cloudflare account and asks for Neon's clearance. The owner asked for staged tests, so each run was capped: peak 5,657 of 100,000 daily requests. I did not raise rates past the point where 429s appeared, and the probe stopped at the first 429 of each series.
- Reader mix: 40% PDF open, 20% library, 20% dashboard, 20% token, every 4-8 s. That is far busier per user than a real student.
- Mock-test submission and auth-rate ladders were not run.
