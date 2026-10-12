"""Rehearse the REAL RC6 `neon_prod.py` plan/migrate against a restored copy of production (disposable container).

    python rehearse_prod_tool_rc6.py <dsn of the restored copy> <project id>

Same stubs as the RC3 rehearsal (Neon API identity proof, backup-manifest precondition, Data API refresh; the typed
prompt is answered with the exact production line). Production already carries 13 migrations, so this expects:
plan shows exactly ONE pending file, 0015_announcements_public_metadata.sql; migrate applies and records it with the
ledger verified; a second plan shows 0 pending; the 0015 objects exist; and every pre-existing table keeps its rows.
"""
import contextlib
import io
import sys
from unittest import mock

import psycopg

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
NEW = "0015_announcements_public_metadata.sql"
answer = f"APPLY 1 TO {project}"
COUNTS = """SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',
  n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','psu_meta','neon_auth') ORDER BY 1"""


def run(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(env, *a)
    return out.getvalue()


with mock.patch.object(neon_prod, "identify", lambda e: ("restored-copy", {"id": "copy", "name": "production"})), \
     mock.patch.object(neon_prod, "check_backup", lambda *a: None), \
     mock.patch.object(neon_prod, "refresh", lambda *a: None), \
     mock.patch.object(neon_prod, "connect", lambda e: psycopg.connect(dsn, autocommit=True)), \
     mock.patch("builtins.input", lambda prompt="": answer):
    with psycopg.connect(dsn, autocommit=True) as c:
        before_counts = dict(c.execute(COUNTS).fetchall())
    before = run(neon_prod.cmd_plan)
    assert f"applied: {len(files) - 1}; pending: 1" in before and f"+ {NEW}" in before, before
    print(f"   plan (tool): applied {len(files) - 1}, pending 1 ({NEW})")
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    assert f"+ {NEW} applied" in out and out.count(" applied") == 1, out
    assert f"ledger verified: {len(files)}/{len(files)}" in out, out
    with psycopg.connect(dsn, autocommit=True) as c:
        ledger = dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())
        assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
        assert c.execute("SELECT relrowsecurity FROM pg_class WHERE oid = 'cms.announcements'::regclass").fetchone()[0]
        after_counts = dict(c.execute(COUNTS).fetchall())
    changed = {k: (before_counts[k], after_counts.get(k)) for k in before_counts
               if k != "psu_meta.applied_migrations" and before_counts[k] != after_counts.get(k)}
    assert not changed, f"row counts changed: {changed}"
    print(f"   ledger verified by the tool: {len(files)}/{len(files)} (typed line used: {answer}); "
          f"cms.announcements RLS on; {len(before_counts)} pre-existing tables keep their row counts")
    after = run(neon_prod.cmd_plan)
    assert f"applied: {len(files)}; pending: 0" in after, after
    assert "nothing pending" in run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    print(f"   rerun (tool): applied {len(files)}, pending 0, migrate wrote nothing")
