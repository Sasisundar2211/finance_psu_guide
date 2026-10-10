"""Rehearse the safe-mode release on a restored copy of production (disposable container): the REAL neon_prod.py of the
release worktree applies 0017 + 0018 and nothing else.

    python rehearse_sm.py <dsn of the restored copy> <project id>

Stubs only what cannot run on a copy (Neon identity proof, backup precondition, Data API refresh; the typed prompt is
answered with the exact production line). Exit 0 only if: plan shows exactly two pending files (0017, 0018), the ledger
verifies N/N with every file digest, a second plan shows 0 pending, every pre-existing table keeps its row count
(only psu_meta.applied_migrations +2), the six new 0017 tables exist with RLS and 0 rows, the demographic columns are
nullable and empty, and `authenticated` can NOT execute the three D38 student collection RPCs (D38-13).
"""
import contextlib
import io
import sys
from unittest import mock

import psycopg

sys.path.insert(0, r"D:/financepsuguide-safe-mode-deploy/serverless/scripts")
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
NEW = ["0017_owner_analytics.sql", "0018_d38_collection_gate.sql"]
NEW_TABLES = {"cms.reviews", "cms.feedback", "cms.analytics_daily", "cms.analytics_sessions", "cms.analytics_active_users",
              "cms.analytics_budget"}
WRITES = ("public.set_my_demographics(text,text,text)", "public.submit_review(uuid,integer,text)",
          "public.submit_feedback(text,text)", "app_private.set_my_demographics(text,text,text)",
          "app_private.submit_review(uuid,integer,text)", "app_private.submit_feedback(text,text)")
COUNTS = """SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',
  n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','psu_meta','neon_auth') ORDER BY 1"""
assert [f.name for f in files][-2:] == NEW, [f.name for f in files][-3:]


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
     mock.patch("builtins.input", lambda prompt="": f"APPLY 2 TO {project}"):
    p = run(neon_prod.cmd_plan)
    assert f"applied: {len(files) - 2}; pending: 2" in p and all(f"+ {n}" in p for n in NEW), p
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    assert all(f"+ {n} applied" in out for n in NEW) and f"ledger verified: {len(files)}/{len(files)}" in out, out
    with psycopg.connect(dsn, autocommit=True) as c:
        ledger = dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())
    assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
    assert "pending: 0" in run(neon_prod.cmd_plan)
    print(f"   0017 + 0018 (tool): applied 2, ledger {len(files)}/{len(files)}, rerun pending 0")

with psycopg.connect(dsn, autocommit=True) as c:
    after = dict(c.execute(COUNTS).fetchall())
    rls = dict(c.execute("SELECT n.nspname||'.'||c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n "
                         "ON n.oid = c.relnamespace WHERE n.nspname = 'cms'").fetchall())
    demo = c.execute("SELECT count(*) FILTER (WHERE age_bracket IS NOT NULL OR employment_status IS NOT NULL "
                     "OR exam_interest IS NOT NULL) FROM public.profiles").fetchone()[0]
    nullable = c.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = "
                         "'profiles' AND column_name IN ('age_bracket','employment_status','exam_interest') "
                         "AND is_nullable = 'YES'").fetchone()[0]
    grants = {fn: c.execute("SELECT has_function_privilege('authenticated', %s, 'EXECUTE')", (fn,)).fetchone()[0]
              for fn in WRITES}
diff = {t: (before.get(t), after.get(t)) for t in set(before) | set(after) if before.get(t) != after.get(t)}
expected = {"psu_meta.applied_migrations": (before["psu_meta.applied_migrations"],
                                            str(int(before["psu_meta.applied_migrations"]) + 2)),
            **{t: (None, "0") for t in NEW_TABLES}}
assert diff == expected, diff
assert all(rls.get(t) is True for t in NEW_TABLES), {t: rls.get(t) for t in NEW_TABLES}
assert (demo, nullable) == (0, 3), (demo, nullable)
assert set(grants.values()) == {False}, grants
print(f"   row counts: {len(before)} pre-existing tables unchanged (ledger +2); 6 new tables, RLS on, 0 rows")
print("   demographic columns: 3 nullable, 0 answers; authenticated cannot execute the 3 collection RPCs (D38-13)")
