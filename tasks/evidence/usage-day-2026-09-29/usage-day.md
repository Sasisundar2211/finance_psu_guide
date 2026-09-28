# N5 — Worker CPU and quota over a whole day (PDFs still streamed through the authenticated Worker)

Tool: `serverless/scripts/usage_day.py` (read-only Cloudflare GraphQL; wrangler login token, never printed).
Measured 2026-09-29 03:43 IST. Raw: `usage-24h.txt`, `usage-24h.json`, `usage-split.txt`.

## Last 24 h (2026-09-27 22:13Z → 2026-09-28 22:13Z, all account traffic = `cms-dev` preview)

| Metric | Value | Free limit | Use |
|---|---|---|---|
| Functions requests | 259 (6 active hours) | 100 000 / day | **0.26 %** |
| Functions errors | 0 | — | — |
| CPU per invocation | p50 3.77, p90 7.44, **p99 12.64**, p99.9 19.48 ms | 10 ms | p99 over the limit — pre-fix hours, see split |
| R2 Class A | 4 (≈ 120 / month) | 1 M / month | 0.012 % |
| R2 Class B | 22 (≈ 660 / month) — 15 GetObject = PDF opens through the Worker | 10 M / month | 0.007 % |
| R2 storage | max 2 objects / 70 786 B in the dev bucket during the S3 run (removed 22:59 IST); production + backup buckets 0 B | 10 GB | ≈ 0 % |

## Split at the S4 deploy (`bea875f9`, 2026-09-28 18:28Z)

| Window | Requests | Errors | CPU p50 | p90 | **p99** | p99.9 |
|---|---|---|---|---|---|---|
| before: 09-27 22:28Z → 09-28 18:28Z (Neon driver) | 110 | 0 | 4.67 | 8.91 | **18.61** | 19.48 |
| after: 09-28 18:40Z → 22:13Z (`lib/neon-http.js`; R1a + P5 from 20:37Z) | 80 | 0 | 2.67 | 4.55 | **8.37** | 8.37 |

Hour with the highest p99 before the fix: 13:00Z (19.48 ms) = the S3 hosted run, which included **multipart
PDF uploads through the Worker** (owner-only). After the fix no hour exceeded p99 8.37 ms.

## Reading — what this does and does not show

- Quotas: at dev volume every quota is well under 1 %. PDF streaming through the Worker costs one Functions
  request + one R2 Class B read per open, as modelled in `QUOTA.md` (U2).
- CPU: after the fix p50 fell ~43 % and p99 stayed under 10 ms across ~3.5 h and 80 requests; before it, p99
  breached 10 ms in 3 of 5 active hours.
- **Not a like-for-like "normal day":** all traffic is our own testing (E1–E9 runs, hosted checks); the pre-fix
  window also contains owner uploads, the post-fix window does not. There are no real students yet, so no
  development "normal day" exists to measure. To get one: run `usage_day.py --hours 24` after a day of
  ordinary use (e.g. the client clicking through the preview), and before launch after the first real day.
- Still open: owner uploads (multipart parsing in the Worker) were the heaviest CPU hour; measure an upload
  run after the fix before real content is loaded (needs an approved owner grant).
- Neon compute (CU-hours) is still not exposed by the Free-plan API (U3): console screenshot needed.
