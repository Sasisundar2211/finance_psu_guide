"""Real-PostgreSQL regression for the 2026-10-07 production incident: `neon_prod.py migrate` on a brand-new database
committed 0001 and then failed because the ledger did not exist. Drives the REAL cmd_plan/cmd_migrate over psycopg
(autocommit, migrations wrapping themselves in BEGIN/COMMIT) on a throwaway PG 18 with the local Neon stubs; only the
Neon API identity check, the backup precondition, the typed prompt and the Data API refresh are stubbed.
"""
import contextlib
import io
import sys
import unittest
from pathlib import Path
from unittest import mock

import psycopg

from test_profiles_session import MIGRATIONS, OWNER, OWNER_PW, _apply_migration, _create_db, _drop_db, _dsn

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

PROJ = "proj-pristine"
ENV = {"PRODUCTION_PROJECT_ID": PROJ}


class PristineProductionMigrate(unittest.TestCase):
    def setUp(self):
        self.name = _create_db()
        self.addCleanup(_drop_db, self.name)
        owner = _dsn(self.name, OWNER, OWNER_PW)
        for p in (mock.patch.object(neon_prod, "identify", lambda env: ("ep-pristine", {"id": "br", "name": "production"})),
                  mock.patch.object(neon_prod, "check_backup", lambda *a: None),
                  mock.patch.object(neon_prod, "refresh", lambda *a: None),
                  mock.patch.object(neon_prod, "connect", lambda env: psycopg.connect(owner, autocommit=True)),
                  mock.patch("builtins.input", lambda prompt="": f"APPLY {len(MIGRATIONS)} TO {PROJ}")):
            p.start()
            self.addCleanup(p.stop)
        self.owner = owner

    def run_cmd(self, fn, *a):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            fn(ENV, *a)
        return out.getvalue()

    def ledger(self):
        with psycopg.connect(self.owner, autocommit=True) as c:
            return dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())

    def test_pristine_database_migrates_fully_and_rerun_is_a_no_op(self):
        with psycopg.connect(self.owner, autocommit=True) as c:
            self.assertIsNone(c.execute("SELECT to_regnamespace('psu_meta')").fetchone()[0])
        self.assertIn(f"applied: 0; pending: {len(MIGRATIONS)}", self.run_cmd(neon_prod.cmd_plan))
        out = self.run_cmd(neon_prod.cmd_migrate, "manifest.json")
        self.assertIn(f"+ {MIGRATIONS[0].name} applied", out)
        self.assertIn(f"ledger verified: {len(MIGRATIONS)}/{len(MIGRATIONS)}", out)
        self.assertEqual(self.ledger(), {f.name: neon_dev.migration_digest(f) for f in MIGRATIONS})
        with psycopg.connect(self.owner, autocommit=True) as c:
            self.assertTrue(c.execute("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker')").fetchone()[0])
            self.assertIsNotNone(c.execute("SELECT to_regclass('public.profiles')").fetchone()[0])
            self.assertFalse(c.execute("SELECT has_schema_privilege('public', 'psu_meta', 'USAGE')").fetchone()[0])
        self.assertIn(f"applied: {len(MIGRATIONS)}; pending: 0", self.run_cmd(neon_prod.cmd_plan))
        self.assertIn("nothing pending", self.run_cmd(neon_prod.cmd_migrate, "manifest.json"))
        self.assertEqual(len(self.ledger()), len(MIGRATIONS))

    def test_objects_without_ledger_are_refused_and_nothing_is_written(self):
        _apply_migration(self.name)  # 0001 committed, no ledger: the incident's end state
        for fn, a in ((neon_prod.cmd_plan, ()), (neon_prod.cmd_migrate, ("manifest.json",))):
            with self.subTest(fn=fn.__name__), self.assertRaisesRegex(SystemExit, "no migration ledger"):
                self.run_cmd(fn, *a)
        with psycopg.connect(self.owner, autocommit=True) as c:
            self.assertIsNone(c.execute("SELECT to_regnamespace('psu_meta')").fetchone()[0])


if __name__ == "__main__":
    unittest.main()
