# k6 load tests (capacity-plan-5000.md): test tooling only

**Status (2026-09-29):**
- **Written and statically validated.**
- **Never executed against any environment.** Running them needs the client's approvals: the staging accounts, the budget, and Neon's clearance for the auth stages (`tasks/reviews/neon-support-question.md`).
- Thresholds are the **proposals** in capacity plan §5 and audit §3.4, not approved acceptance criteria.

## Stages → `SCENARIO`

| Plan stage | `SCENARIO` | Key variables |
|---|---|---|
| L0 full journey + instrumentation | `smoke` | — |
| L1 50 / L2 500–5,000 / L3 soak / 60-min 5,000 hold | `readers` | `VUS`, `DURATION`, `PROFILE=light\|heavy` |
| A1 sign-in ladder (within Neon's permitted rate) | `auth` | `RATES="1,3,6,12,17"`, `STEP=2m` |
| A2 readers + approved sign-in rate | `mixed-auth` | `VUS`, `AUTH_RATE`, `DURATION` |
| SH classroom on one IP (**one runner only**) | `shared-ip` | `STUDENTS`, `SCHEDULE_FILE` (offsets from `tasks/reviews/rate-limit-burst-model.py`) |
| M1 readers + timed mocks with checkpoints | `mock-mixed` | `VUS`, `MOCK_SHARE=0.2`, `CHECKPOINT_S=120`, `MOCK_FIXTURE` |
| M2 simultaneous final submissions | `mock-submit` | `STUDENTS`, `SUBMIT_LEAD_S`, `SUBMIT_WINDOW_S`, `MOCK_FIXTURE` |

Required everywhere:
- `APP_URL`: the staging `*.pages.dev` host.
- `DATA_API_URL`: the staging Neon Data API.
- `USERS_FILE`: synthetic, pre-verified users. **Never committed.** It lives only as a GitHub Actions secret or file at run time.

Pass variables with k6's own `-e NAME=value`. `k6 inspect` does not read container environment variables.

## Safety rails (tested, see below)
- The target must be a staging `*.pages.dev` host plus a Neon Data API URL, or `127.0.0.1` with `LOCAL_MOCK=1`. Anything containing `financepsuguide.com`, and any other host, is refused before the first request.
- Every request is made once. A 429 or 5xx is counted (`rate_limited_429`, `server_errors_5xx`) and never retried.
- `handleSummary` prints aggregates only: no URLs, tokens or e-mails, because the repository is public and so are the Actions logs.
- Stop conditions are k6 `thresholds` with `abortOnFail`.

## What is not covered, or pending
- **Practice MCQs:** the feature is not built, so no journey exists. Any capacity report must list it as **not covered**.
- **Mock tests (M1, M2):**
  - The RPC names and arguments (`start_attempt`, `checkpoint_attempt`, `submit_attempt`) follow API.md §10.4 and are **contract-pending** until the engine is implemented.
  - The scoring oracle's `MARKS_CORRECT` / `MARKS_WRONG` are placeholders until the marking scheme is decided (CL-06).
  - `MOCK_FIXTURE` is a **synthetic staging** test with its key held by the test harness only, as the oracle. Real answer keys never leave the server (D23).
- **Payments and sign-up:** correctness-only tests, deliberately not load tests (audit §3.3).
- **Worker-side metrics** (PDF time-to-first-byte at the Worker, CPU, 1027/1102) come from Cloudflare analytics, and Neon CU from its console. k6 measures from the runner side only.

## Validation done (2026-09-29)
`grafana/k6:latest inspect` for every `SCENARIO`, with placeholder fixtures in a scratch directory. Every stage parses and yields its scenarios:
- smoke: 1 scenario, 4 thresholds;
- readers: 1 scenario, 4 thresholds;
- auth: 1 scenario, 7 thresholds;
- mixed-auth: 2 scenarios, 7 thresholds;
- shared-ip: 1 scenario, 7 thresholds;
- mock-mixed: 2 scenarios, 9 thresholds;
- mock-submit: 1 scenario, 9 thresholds.

Refused as intended:
- a production hostname;
- a local URL without `LOCAL_MOCK`;
- an arbitrary host;
- a mock scenario without a fixture.

A staging-shaped host was accepted.

**Not yet validated:** running the journeys end to end. That needs a stand-in or the staging environment. It is the first step of stage L0, after approval.
