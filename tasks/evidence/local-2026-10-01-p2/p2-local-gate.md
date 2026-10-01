# P2 local gate (2026-10-01) — PASS, LOCAL ONLY

Nothing was applied to `phase9-development` and nothing was deployed to cms-dev (hard stop, step 8).
Environment: LOCAL — throwaway Postgres 18 (Docker, 127.0.0.1:55432), local UI mock (test/ui-mock),
headed gstack browser. Live branch guard was only *verified* (read-only), never written to.

| Check | Result | Log |
|---|---|---|
| vitest (full) | 533/533, exit 0 | logs/vitest.txt |
| SQL suite (full, local PG 18) | 174/174, exit 0 — incl. 40 for 0009: up/down/up, down refusal with data, parallel submit/start, deadline, visibility, leakage, privileges | logs/sql.txt |
| Branch guard, offline | 14/14, exit 0 | logs/guard-offline.txt |
| Branch guard, live (read-only) | OK `phase9-development` | logs/guard-live.txt |
| Build (`npm run build`, dev Data API URL) | exit 0 | logs/build.txt |
| Pages up to date (`build-pages --check`) | exit 0 | logs/pages-check.txt |
| Owner-tab browser scripts | 85/85 (courses 12, resources 18, papers 8, practice 10, mocks 16, blog 9, students 12) | logs/ui-*.txt |
| Student browser journey | 37/37 | logs/ui-student.txt |
| Mutation probes on 0009 (scratch copy) | 4/4 caught (key leak, unpublished take, solutions always on, late checkpoint saved) | commit 29ee29d |
| PENDING_0009 placeholders left | 0 | — |
| UI modules calling the network directly | 0 (owner UI → model.js only; learn.js → its `api` object only) | — |

## Defects found by the new tests (fixed before commit)
- An unticked correct answer defaulted to option A (`Number('') === 0`) in both question validators (8908bfa).
- Student library never listed Study Material (`STUDY_PDF`) — found in the inventory, fixed in 46dc22c.

## Limits of this gate
- The UI mock re-implements the 0009 shapes, not its rules; the rules are proven by the SQL suite.
  The hosted cms-dev journey (real Worker, Neon Data API, R2) is the remaining P2 gate.
- The 120-second periodic checkpoint was not waited for in the browser (the pagehide checkpoint was);
  the server side of every checkpoint path is covered in SQL.
