# RC3 final release gate — 2026-10-07 — PASS

**Gated commit: `2255ae9ed373ccde023501e86d0c70ae0e5ffca2`** (`release/finance-psu-production-rc3`), one commit on top of
frozen RC2 `b4d169d`. Run from the clean worktree `D:/financepsuguide-rc2`. Logs: `logs/` (`summary.txt` = exit codes).

RC3 diff vs RC2 (tooling only; nothing under `serverless/public`, `functions` or `lib`):
- `serverless/scripts/neon_prod.py`: `ensure_ledger()` (the same `CREATE SCHEMA/REVOKE/CREATE TABLE IF NOT EXISTS` as
  `neon_dev.py:149-151`) after the typed confirmation and before the first migration; `pending()` refuses migration
  objects without a ledger (partial apply) for `plan` and `migrate`, writing nothing.
- `serverless/scripts/test_neon_prod.py`: FakeDb models a missing ledger; 5 new tests (pristine plan read-only;
  bootstrap before first migration + all applied + rerun 0 pending; wrong confirmation creates no ledger; existing
  ledger untouched; partial state refused).
- `serverless/db/tests/test_neon_prod_pristine.py`: real PostgreSQL 18, real `cmd_plan`/`cmd_migrate`: pristine DB →
  13 applied, ledger digests exact, `psu_meta` not usable by PUBLIC, rerun 0 pending; 0001-without-ledger → refused,
  no `psu_meta` created. Against the unfixed RC2 tool it reproduces the incident error
  (`psycopg.errors.UndefinedTable: relation "psu_meta.applied_migrations" does not exist`).

Cause (2026-10-07 production incident, project tiny-mode-61261264): autocommit connection + 0001's own BEGIN/COMMIT →
0001 committed; the ledger INSERT then failed because `neon_prod.py` never created the ledger. The offline FakeDb
always reported the ledger as existing, and the pre-migration rehearsal applied files with psql, not through the tool.

| Step | Result |
|---|---|
| vitest | 748/748 (unchanged) |
| script tests | 47/47 (RC2 42 + 5) |
| live branch guard / migration dry run | OK phase9-development / nothing pending |
| build + pages check + tree clean | OK |
| browser suites | 168 ok, 0 fail (blog 9, checkout 37, courses 12, import 9, mocks 16, papers 8, practice 10, resources 18, student 37, students 12) |
| SQL suite | 328/328 (RC2 326 + 2) |
| guarded cms-dev preview deploy | `2255ae9` → deployment `4269bc6d` |
| hosted D32 smoke / 12 public routes / anon 401 / WhatsApp+poster / phone UI hidden | PASS / all 200 / 401,401 / PASS / PASS |

No production resource was touched by the gate.
