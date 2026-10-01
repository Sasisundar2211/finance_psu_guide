# P1 — real cms-dev owner journey (2026-10-01) — PASS

Environment: CMS-DEV (Pages preview alias `cms-dev`, deployment `ef1989c7`, code `b88bf8f`; later commits
change no runtime file) + DEV Neon branch `phase9-development` (`br-wild-voice-b3s29q3b`, guard passed before
every database call) + private R2 bucket `finance-psu-content-dev` (prefix `dev/`). No production resource used.

Accounts (both permanent, created by normal signup + email verification; never deleted):
- owner `financepsuguide@gmail.com` — dev owner grant via `neon_dev.py grant-owner` (approved by the client);
- student `hardinmr96@gmail.com` — no owner role.
The client typed every password by hand in the headed browser; the automation never read one.

Script: `serverless/test/hosted/p1-owner.browse.sh` (exact text/xpath selectors; read-only SQL checks through
the guarded `q.py`). Run tag `10011228`. Logs: `logs/*.txt`.

| Section | Signed in as | Result |
|---|---|---|
| courses (create, edit, price/validity, double-submit, subject, chapters, reorder, publish, public catalogue) | owner | 10/10 (first run: 9/10 — the test called `/api/catalog` (resources) instead of `/api/courses`; test fixed, listing verified) |
| resources (non-PDF refused, Study Material / Summary / Mind Map uploads to R2, owner preview from R2, publish with rights, replace + re-confirm, v2 served, unpublish, archive, delete draft, republish) | owner | 18/18 (first run stopped on a test-helper promise bug; resumed with `RESUME=1`, no duplicate uploads) |
| papers (bad year, name-only paper, nothing invented, R2 preview, details + Public, publish, add to course, opens without login) | owner | 9/9 |
| students (search, access view, grant validation, grant, end date, revoke + reason, re-grant, audit trail) | owner | 10/10 after fix `b88bf8f` |
| student (My Courses lists the course; entitled notes readable + open from R2 as v2; Public paper opens; archived refused 404; 4 owner GET routes + owner POST refused 403; no tabs; nothing written) | student | 12/12 + My Courses check |
| owner_recheck (state unchanged after switching; unpublished Entitled draft uploaded) | owner | 6/6 |
| student_unpublished (draft refused 404, not listed, anonymous 404) | student | 3/3 |

## Release-blocking defect found and fixed
`lib/cms/http.mjs` read any array a handler returned as a `[body, status]` tuple, so owner student search answered
one match as a bare object, none as an empty body and 2+ as an invalid status (the mock UI server never used this
router). Fixed in `b88bf8f` (explicit `created(body)` for 201s), regression test in `test/cms-owner-api.test.js`,
deployed (`ef1989c7`) and verified live.

## Process defect found and fixed
The `ef1989c7` deploy ran although `npm run build` had failed (public Data API URL unset locally); functions are
bundled from source and the served `config.js` was confirmed unchanged (dev Data API). `scripts/deploy-cms-dev.sh`
(`749c712`) now enforces guard → clean tree → tests → build → deploy.

## Regression gate (each exit code captured separately, no pipelines)
vitest 402/402 (exit 0) · SQL 134/134 on local PG 18 (exit 0) · branch-guard offline 14/14 (exit 0) ·
live guard OK (exit 0) · build (exit 0).

## Non-blocking limitations
- Headed browse loads the gstack extension, whose content script triggers a CSP inline-style console error on
  every page; the app has no inline styles. The script ignores exactly that message.
- Course thumbnail upload and version restore were not exercised on cms-dev (covered by vitest/SQL tests).
- The "replacement fails mid-way" case is only tested against the mock and in vitest (cannot be forced on R2).
- P1 test content stays on dev (course, 4 resources, grant) for later phases; `dev_accounts.py cleanup`
  (session scratchpad) removes content/entitlements only and never deletes an account.
