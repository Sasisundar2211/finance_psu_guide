# D53 staged load test, 2026-11-01 and 02

**Not capacity evidence. It does not show the site can serve 4,000-5,000 users (D27).** One Mac on a home connection, against `cms-dev` and the development database, synthetic small PDFs, compressed think time. No pass mark is asserted, because no source document sets one (D7).

## Results

Each step held for 90 s. Figures are taken from the holds only, and exclude ramps.

| Ladder | Concurrent users | Requests/s | p95 latency | Error rate |
|---|---|---:|---:|---:|
| Static pages | 20 | 18.0 | 320 ms | 0% |
| Static pages | 50 | 38.9 | 840 ms | 0% |
| Static pages | 100 | 48.0 | 3,819 ms | 0% |
| Public API | 5 | 2.4 | 160 ms | 0% |
| Public API | 10 | 4.9 | 136 ms | 0% |
| Public API | 20 | 9.6 | 187 ms | 0% |
| Signed-in readers | 5 | 1.0 / 0.9 | 290 / 319 ms | 0% / 0% |
| Signed-in readers | 10 | 2.0 / 2.0 | 318 / 318 ms | 0% / 0% |
| Signed-in readers | 25 | 4.6 / 4.3 | 235 / 216 ms | **27.3% / 24.8%** |
| Signed-in readers | 50 | 7.8 / 7.3 | 303 / 800 ms | **31.2% / 28.1%** |

Readers: run 1 / run 2. Static at 100 users: throughput stalled at about 48 requests/s while VUs asked for 100, which points at this Mac's connection. I did not establish that Cloudflare had reached a limit.

## The limit found: Neon Auth session checks

The failures are `503 AUTH_UNAVAILABLE` on `/api/assets/*`. In a diagnostic run they were 94 `pdf` and 35 `readable` responses, while Data API calls and token refreshes stayed at 200. `neonAuthSession` (`lib/cms/neon-adapters.js:312`) throws that error when Neon Auth's `get-session` answers 5xx or 429, and it fails closed: nobody gains access. The exact upstream status was not captured.

The errors began at 240-258 s, during the ramp to 25 users, and stopped at 330 s while 25 users held steady. That suggests a sign-in burst temporarily affects everyone's protected reads, more than a steady-rate ceiling. **This is an inference from one run's timing, not proof.**

Sign-in itself returned 429 at about one attempt every 4 s (2-3 of about 25, 63-91 across the full ladder), and sign-up stopped after 3-8 accounts from one address.

D53 changes no server code, so **production has the same behaviour today**. In the capacity plan, 5,000 students need 15-31 Worker requests/s. This effect appeared at about 2-3 protected requests/s, so a public launch at scale is not supported until it is understood.

## Infrastructure limits

| Limit | Value | Source |
|---|---|---|
| Workers Free quota, shared with production | 100,000 requests/day | Plan. This session's peak was 5,657 on 2026-11-01 |
| Neon Auth rate limits | Undocumented; Neon's answer has not been obtained | `tasks/reviews/neon-support-question.md`, for the client to send |
| Site sign-in and sign-up limiters | Measured above from one address | Real students on many addresses behave differently |
| Brevo Free | 300 e-mails/day, which caps sign-up waves | Plan |
| Neon compute | Not measured | Dev project differs from production |

## Departures and limits

- The capacity plan says load tests must not run on the client's Cloudflare account. The owner asked for staged tests, so this ran under a hard budget (5,000 Worker requests per run), one ladder at a time. Plan §Neon also says not to load-test Neon Auth at scale without clearance, so testing stopped when its limit appeared. 50 users and 2-3 sign-ins per minute are small, but the run did reach that limit.
- Reader mix: 40% PDF open, 20% library, 20% dashboard, 20% token, every 4-8 s. That is far busier per user than a real student, so "25 users" here is not 25 real students.
- Many PDF opens were correct 404 refusals for documents outside the test course. PDFs were small synthetic files; real ones will be heavier.
- Mock-test submission and auth-rate ladders were not run.

## Needed for a real capacity result

1. The client sends the Neon question.
2. Separate Cloudflare account and Neon project (plan: about $5 for Workers Paid plus Neon Launch).
3. Runners on GitHub Actions rather than one Mac.
4. Client approval of pass marks.
5. If Neon confirms a low limit on session checks, a design decision such as a very short, reviewed session-check cache. That touches authentication and needs its own review, so it was not attempted here.
