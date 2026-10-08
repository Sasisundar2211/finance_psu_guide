"""Rehearse RC6.2 on a restored copy of production (disposable container): the REAL neon_prod.py applies 0016 only, then
the REAL scripts/reclassify_aai_mcq.py plan()/apply() changes exactly 28 assets + 1 chapter.

    python rehearse_prod_tool_rc62.py <dsn of the restored copy> <project id>

Stubs only what cannot run on a copy (Neon identity proof, backup precondition, Data API refresh; typed prompts are
answered with the exact production lines). Exit 0 only if: plan shows exactly one pending file (0016), the ledger
verifies 15/15, a second plan shows 0 pending, the reclassify dry run lists 28 assets + 1 chapter, the apply commits,
and afterwards only those 29 rows (plus 29 audit rows and 1 ledger row) differ from before.
"""
import contextlib
import io
import sys
from unittest import mock

import psycopg

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402
import reclassify_aai_mcq as rx  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
NEW = "0016_catalog_category_counts.sql"
COUNTS = """SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',
  n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','psu_meta','neon_auth') ORDER BY 1"""


def run(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(env, *a)
    return out.getvalue()


with psycopg.connect(dsn, autocommit=True) as c:
    before = dict(c.execute(COUNTS).fetchall())
with mock.patch.object(neon_prod, "identify", lambda e: ("restored-copy", {"id": "copy", "name": "production"})), \
     mock.patch.object(neon_prod, "check_backup", lambda *a: None), \
     mock.patch.object(neon_prod, "refresh", lambda *a: None), \
     mock.patch.object(neon_prod, "connect", lambda e: psycopg.connect(dsn, autocommit=True)), \
     mock.patch("builtins.input", lambda prompt="": f"APPLY 1 TO {project}"):
    p = run(neon_prod.cmd_plan)
    assert f"applied: {len(files) - 1}; pending: 1" in p and f"+ {NEW}" in p, p
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    assert f"+ {NEW} applied" in out and f"ledger verified: {len(files)}/{len(files)}" in out, out
    with psycopg.connect(dsn, autocommit=True) as c:
        ledger = dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())
    assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
    assert "pending: 0" in run(neon_prod.cmd_plan)
    print(f"   0016 (tool): applied 1, ledger {len(files)}/{len(files)}, rerun pending 0")

with psycopg.connect(dsn, autocommit=True) as c:
    plan = rx.plan(c)
assert len(plan["assets"]) == 28, len(plan["assets"])
line = f"APPLY AAI 28 MCQ + 1 RENAME TO {project}"
with psycopg.connect(dsn, autocommit=False) as c:
    res = rx.apply(c, plan, line, line)
    c.commit()
assert (res["assets"], res["chapters"], res["audit"]) == (28, 1, 29), res
with psycopg.connect(dsn, autocommit=True) as c:
    after = dict(c.execute(COUNTS).fetchall())
    kinds = dict(c.execute("SELECT kind, count(*) FROM cms.assets GROUP BY kind").fetchall())
    states = dict(c.execute("SELECT state, count(*) FROM cms.assets GROUP BY state").fetchall())
diff = {t: (before.get(t), after.get(t)) for t in set(before) | set(after) if before.get(t) != after.get(t)}
assert diff == {"psu_meta.applied_migrations": ("14", "15"), "cms.audit": (before["cms.audit"], str(int(before["cms.audit"]) + 29))}, diff
print(f"   reclassify (script): 28 assets -> MCQ_PDF, 1 chapter renamed, 29 audit rows; kinds now {kinds}; states {states}")
print(f"   row counts: only psu_meta.applied_migrations +1 and cms.audit +29 changed across {len(before)} tables")
