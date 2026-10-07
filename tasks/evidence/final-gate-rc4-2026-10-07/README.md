# RC4 final release gate — 2026-10-07 — PASS (attempt 2)

**Gated commit: `f9be3151d9b0bf22b38d1cdc2665c2e9d2a796d1`** (`release/finance-psu-production-rc4`), one commit on top
of RC3 `2255ae9`. Tooling only: `serverless/scripts/import_aai_topics.py` + `test_import_aai_topics.py`; nothing under
`serverless/public`, `functions` or `lib` changed, so production keeps serving the RC3 build (`a485f61f`, not redeployed).

## Attempt 1 — stopped (environment, not code) — `attempt1-logs-docker-down/`
Stages 1–18 passed; the SQL stage (from 20:17:40) logged only `E` for 49 min: Docker Desktop had stopped, so the test
database `psu9b-pg` (127.0.0.1:55432) refused connections and every SQL test waited out its connect timeout. The gate
and its SQL runner were stopped at 21:07; logs preserved. Fix: started Docker Desktop and `psu9b-pg`; SQL stage alone on
`f9be315` → 328/328 (`attempt1-logs-docker-down/../logs` superseded; isolated rerun log kept in attempt 1 folder).

## Attempt 2 — full gate from the start — `logs/` — PASS (26/26)

| Step | Result |
|---|---|
| vitest | 748/748 (28 files) |
| script tests | 53/53 (RC3 47 + 6 RC4 importer tests) |
| live branch guard / migration dry run | OK phase9-development / nothing pending |
| build + pages check + tree clean | OK |
| browser suites | 168 ok, 0 fail (blog 9, checkout 37, courses 12, import 9, mocks 16, papers 8, practice 10, resources 18, student 37, students 12) |
| SQL suite | 328/328 |
| guarded cms-dev preview deploy | `f9be315` → deployment `b5231c0d` |
| hosted D32 smoke / 12 public routes / anon 401 / WhatsApp+poster / phone UI hidden | PASS / all 200 / 401,401 / PASS / PASS |

Tree clean before and after. Production untouched: production deployment still `a485f61f` (commit `2255ae9`).
