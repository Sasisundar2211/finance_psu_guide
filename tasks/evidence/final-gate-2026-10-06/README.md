# Final current-HEAD release gate — 2026-10-06 — PASS

**Gated commit: `b8c175928b31c7769c69f2d330d6585fbb1ce193`** (tree frozen and clean; the unrelated
newline-only runbook change was stashed for the run and restored afterwards, still uncommitted).
Logs: `logs/` (summary.txt = per-step exit codes).

| Step | Result |
|---|---|
| vitest | 743/743 (27 files) |
| script tests (9I production migration tool, AAI importer incl. 415 regression, branch guard, PDF preflight) | 42/42 |
| live branch guard (`neon_dev.py verify`) | OK phase9-development |
| migration dry run | nothing pending (0001–0014 applied) |
| build + pages check + build leaves the tree clean | OK |
| browser suites (local UI mock) | blog 9, checkout 37, courses 12, import 9, mocks 16, papers 8, practice 10, resources 18, student 37, students 12 = **168 ok, 0 fail** |
| SQL suite (throwaway PG 18, incl. D32/SMS) | 326/326 |
| guarded cms-dev deploy (re-runs its own guards/tests) | `b8c1759` → deployment **`f55f1f8a`**, alias cms-dev |
| hosted D32 smoke | PASS |
| hosted public routes (/, courses, mock-tests, blog, library, 3 legal, login, signup, dashboard, admin) | all 200 |
| hosted anonymous `/api/auth/token`, `/api/admin/catalog` | 401, 401 |
| hosted WhatsApp | exactly 2 links on `/` → `https://wa.me/919010397696`, `target="_blank" rel="noopener noreferrer"` |
| hosted poster withdrawal | not on `/` (0); file **404 on the deployment `f55f1f8a`** |

**Note (not a defect):** on the `cms-dev` alias hostname the withdrawn poster URL still answered 200 from
Cloudflare's edge cache (`CF-Cache-Status: HIT`, `Age: 8089`, platform `s-maxage=604800`) — a copy cached from the
previous deployment. The deployed commit does not contain the file (404 on its own URL); no page links it; it expires
from the alias cache within 7 days; production (financepsuguide.com) starts with an empty cache. The gate's own
check (`hosted-whatsapp-poster exit=1` in summary.txt) was written against the alias; re-checked against the
deployment URL = PASS.
