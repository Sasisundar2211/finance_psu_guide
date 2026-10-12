"""Rehearse the REAL RC3 `neon_prod.py` plan/migrate against a restored copy of production (disposable container).

    python rehearse_prod_tool.py <dsn of the restored copy> <project id>

Only what cannot run against a local copy is stubbed: the Neon API identity proof (the copy is not a Neon
endpoint), the backup-manifest precondition, the typed prompt (answered with the exact production line) and the
Data API cache refresh. Everything else — pending(), the partial-state refusal, ensure_ledger(), applying each file,
recording it, post-apply ledger verification — is the shipped code. Exit 0 only if: plan shows 0 applied / all
pending, migrate completes with the ledger verified, and a second plan shows 0 pending.
"""
import contextlib
import io
import sys
from pathlib import Path
from unittest import mock

import psycopg

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
answer = f"APPLY {len(files)} TO {project}"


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
    before = run(neon_prod.cmd_plan)
    assert f"applied: 0; pending: {len(files)}" in before, before
    print(f"   plan (tool): applied 0, pending {len(files)}")
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    for f in files:
        assert f"+ {f.name} applied" in out, out
        print(f"   ok  {f.name} (applied + recorded by neon_prod.py)")
    assert f"ledger verified: {len(files)}/{len(files)}" in out, out
    with psycopg.connect(dsn, autocommit=True) as c:
        ledger = dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())
    assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
    print(f"   ledger verified by the tool: {len(files)}/{len(files)} (typed line used: {answer})")
    after = run(neon_prod.cmd_plan)
    assert f"applied: {len(files)}; pending: 0" in after, after
    assert "nothing pending" in run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    print(f"   rerun (tool): applied {len(files)}, pending 0, migrate wrote nothing")
