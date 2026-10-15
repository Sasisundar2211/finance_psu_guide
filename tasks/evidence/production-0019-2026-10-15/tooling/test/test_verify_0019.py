"""LOCAL tests of verify_prod_post_migrate_0019.py. Never connects to Neon.

    python -m unittest test_verify_0019 -v                       (from this directory; needs the psu9b-pg container)
    PSU_RESTORED_BACKUP_MANIFEST=<manifest.json> python -m unittest test_verify_0019 -v
        additionally restores that encrypted production backup into a DISPOSABLE local container (decrypted with its
        owner-only passphrase file, never printed) and runs snap → real-tool 0019 apply → verify on the copy.

Each fixture is a local fake-production database at 0018 (make_fakeprod.py). The verifier's neon_prod calls are
stubbed exactly as in rehearse_0019.py: identify/load_env do not reach the Neon API, connect opens the local
database; 0019 is applied with the REAL release neon_prod.cmd_migrate (backup check and Data API refresh stubbed,
the typed confirmation answered).
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import psycopg

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import verify_prod_post_migrate_0019 as v  # noqa: E402

neon_prod = v.neon_prod
ADMIN = "postgresql://postgres:postgres@127.0.0.1:55432/"


def fixture(*args):
    out = subprocess.run([sys.executable, str(HERE / "make_fakeprod.py"), "create", *args],
                         capture_output=True, text=True, check=True).stdout
    return out.strip().splitlines()[-1]


def drop(db):
    subprocess.run([sys.executable, str(HERE / "make_fakeprod.py"), "drop", db], check=True, capture_output=True)


@contextlib.contextmanager
def target(dsn, identify=None):
    calls = []

    def connect(env):
        calls.append(1)
        return psycopg.connect(dsn, autocommit=True)

    with mock.patch.object(neon_prod, "load_env", lambda: {"PRODUCTION_PROJECT_ID": "fake-project"}), \
         mock.patch.object(neon_prod, "identify", identify or (lambda e: ("ep-fake", {"name": "production"}))), \
         mock.patch.object(neon_prod, "connect", connect), \
         mock.patch.object(neon_prod, "check_backup", lambda *a: None), \
         mock.patch.object(neon_prod, "refresh", lambda *a: None), \
         mock.patch("builtins.input", lambda prompt="": "APPLY 1 TO fake-project"):
        yield calls


def run(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        rc = fn(*a)
    return rc, out.getvalue()


def sql(dsn, statement):
    with psycopg.connect(dsn, autocommit=True) as c:
        c.execute(statement)


class VerifierTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = fixture()
        cls.dsn = ADMIN + cls.db
        cls.snapfile = Path(tempfile.mkdtemp()) / "before.json"
        with target(cls.dsn):
            assert run(v.snap, cls.snapfile)[0] == 0
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                neon_prod.cmd_migrate({"PRODUCTION_PROJECT_ID": "fake-project"}, "manifest.json")
            assert "ledger verified: 18/18" in out.getvalue(), out.getvalue()

    @classmethod
    def tearDownClass(cls):
        drop(cls.db)
        shutil.rmtree(cls.snapfile.parent, ignore_errors=True)

    def verify(self):
        with target(self.dsn):
            return run(v.verify, self.snapfile)

    def assertFails(self, label, setup, teardown):
        sql(self.dsn, setup)
        try:
            rc, out = self.verify()
        finally:
            sql(self.dsn, teardown)
        self.assertEqual(rc, 1, out)
        self.assertIn(f"FAIL {label}", out)
        self.assertIn("RESULT: FAIL", out)

    def test_01_pass_after_0019(self):
        rc, out = self.verify()
        self.assertEqual(rc, 0, out)
        self.assertNotIn("FAIL", out)
        for label in ("session is READ ONLY", "0019 recorded exactly once", "the 3 functions exist",
                      "psu_worker may execute list + detail, not the helper", "PUBLIC may execute none of the 3",
                      "cms.audit target CHECK admits exactly the 18 expected targets", "existing records unchanged", "ledger grew by exactly 1 row"):
            self.assertIn(f"PASS {label}", out)

    def test_wrong_checksum(self):
        self.assertFails("0019 recorded exactly once",
                         f"UPDATE psu_meta.applied_migrations SET sha256 = repeat('0', 64) WHERE name = '{v.NEW}'",
                         f"UPDATE psu_meta.applied_migrations SET sha256 = '{v.NEW_SHA256}' WHERE name = '{v.NEW}'")

    def test_missing_function(self):
        self.assertFails("the 3 functions exist",
                         "ALTER FUNCTION app_private.cms_student_detail(uuid,uuid,uuid,uuid) RENAME TO zz_detail",
                         "ALTER FUNCTION app_private.zz_detail(uuid,uuid,uuid,uuid) RENAME TO cms_student_detail")

    def test_worker_granted_the_helper(self):
        self.assertFails("psu_worker may execute list + detail, not the helper",
                         f"GRANT EXECUTE ON FUNCTION {v.HELPER} TO psu_worker",
                         f"REVOKE EXECUTE ON FUNCTION {v.HELPER} FROM psu_worker")

    def test_worker_gains_an_unrelated_function(self):
        sig = "app_private.cms_admin_catalog(uuid,uuid,uuid)"
        with psycopg.connect(self.dsn, autocommit=True) as c:
            if c.execute("SELECT to_regprocedure(%s)", (sig,)).fetchone()[0] is None:
                self.skipTest(f"{sig} not present")
            had = c.execute("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE')", (sig,)).fetchone()[0]
        if had:
            self.assertFails("psu_worker: executable functions", f"REVOKE EXECUTE ON FUNCTION {sig} FROM psu_worker",
                             f"GRANT EXECUTE ON FUNCTION {sig} TO psu_worker")
        else:
            self.assertFails("psu_worker: executable functions", f"GRANT EXECUTE ON FUNCTION {sig} TO psu_worker",
                             f"REVOKE EXECUTE ON FUNCTION {sig} FROM psu_worker")

    def test_authenticated_granted(self):
        self.assertFails("authenticated and anonymous may execute none of the 3",
                         f"GRANT EXECUTE ON FUNCTION {v.DETAIL} TO authenticated",
                         f"REVOKE EXECUTE ON FUNCTION {v.DETAIL} FROM authenticated")

    def test_anonymous_granted(self):
        self.assertFails("authenticated and anonymous may execute none of the 3",
                         f"GRANT EXECUTE ON FUNCTION {v.LIST} TO anonymous",
                         f"REVOKE EXECUTE ON FUNCTION {v.LIST} FROM anonymous")

    def test_public_granted(self):
        self.assertFails("PUBLIC may execute none of the 3",
                         f"GRANT EXECUTE ON FUNCTION {v.LIST} TO PUBLIC",
                         f"REVOKE EXECUTE ON FUNCTION {v.LIST} FROM PUBLIC")

    def test_old_audit_constraint(self):
        old = ", ".join(f"'{t}'" for t in sorted(v.TARGETS - {"student"}))
        new = ", ".join(f"'{t}'" for t in sorted(v.TARGETS))
        self.assertFails("cms.audit target CHECK admits exactly the 18 expected targets",
                         "ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check; "
                         f"ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN ({old}))",
                         "ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check; "
                         f"ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN ({new}))")

    def test_record_added(self):
        self.assertFails("existing records unchanged",
                         "INSERT INTO cms.audit (actor, action, target, target_id, details) "
                         "VALUES (gen_random_uuid(), 'zz-test', 'course', gen_random_uuid(), '{}')",
                         "DELETE FROM cms.audit WHERE action = 'zz-test'")

    def test_record_content_changed_same_count(self):
        self.assertFails("existing records unchanged",
                         "UPDATE cms.audit SET details = '{\"zz\": 1}' WHERE action = 'create'",
                         "UPDATE cms.audit SET details = '{}' WHERE action = 'create'")

    def test_signin_housekeeping_is_info_not_failure(self):
        sql(self.dsn, "INSERT INTO app_private.superseded_nonces (nonce) VALUES (gen_random_uuid())")
        try:
            rc, out = self.verify()
        finally:
            sql(self.dsn, "DELETE FROM app_private.superseded_nonces")
        self.assertEqual(rc, 0, out)
        self.assertIn("INFO app_private.superseded_nonces changed", out)


class NotMigratedAndIdentityTests(unittest.TestCase):
    def test_not_migrated_fails(self):
        db = fixture()
        snapfile = Path(tempfile.mkdtemp()) / "before.json"
        try:
            with target(ADMIN + db):
                run(v.snap, snapfile)
                rc, out = run(v.verify, snapfile)
        finally:
            drop(db)
            shutil.rmtree(snapfile.parent, ignore_errors=True)
        self.assertEqual(rc, 1, out)
        self.assertIn("FAIL 0019 recorded exactly once", out)
        self.assertIn("FAIL the 3 functions exist", out)

    def test_identity_refusal_stops_before_connecting(self):
        def refuse(env):
            raise neon_prod.Refused("this is the DEVELOPMENT target")
        snapfile = Path(tempfile.mkdtemp()) / "before.json"
        snapfile.write_text(json.dumps({"tables": {}, "executable": {r: [] for r in v.ROLES}}))
        try:
            with target("postgresql://unused", identify=refuse) as calls:
                for fn in (v.snap, v.verify):
                    with self.assertRaises(SystemExit) as e:
                        run(fn, snapfile)
                    self.assertIn("DEVELOPMENT target", str(e.exception))
                self.assertEqual(calls, [], "connect must not be called after a refused identity")
        finally:
            shutil.rmtree(snapfile.parent, ignore_errors=True)


@unittest.skipUnless(os.environ.get("PSU_RESTORED_BACKUP_MANIFEST"), "set PSU_RESTORED_BACKUP_MANIFEST to run")
class RestoredProductionBackupTest(unittest.TestCase):
    """snap → real-tool 0019 → verify on a disposable local restore of the real pre-0019 backup."""
    PORT = 55435

    def test_restored_copy(self):
        m = json.loads(Path(os.environ["PSU_RESTORED_BACKUP_MANIFEST"]).read_text())
        name = f"psu-verify-0019-{int(time.time())}"
        work = Path(tempfile.mkdtemp())
        try:
            env = dict(os.environ, BACKUP_AES_PASSPHRASE=Path(m["passphrase_file"]).read_text().strip())
            subprocess.run(["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-pass", "env:BACKUP_AES_PASSPHRASE",
                            "-in", m["file"], "-out", str(work / "prod.dump")], env=env, check=True)
            subprocess.run(["docker", "run", "-d", "--name", name, "-e", "POSTGRES_PASSWORD=rehearsal-local-only",
                            "-p", f"127.0.0.1:{self.PORT}:5432", "postgres:18-alpine"], check=True, capture_output=True)
            for _ in range(60):
                if subprocess.run(["docker", "exec", name, "pg_isready", "-U", "postgres", "-q"]).returncode == 0:
                    break
                time.sleep(1)
            # Same target preparation and TOC filter as 01_backup_0019.sh step 4 (read from that script, not copied).
            script = (HERE.parent / "01_backup_0019.sh").read_text()
            (work / "pre.sql").write_text(script.split("<<'SQL'\n", 1)[1].split("\nSQL\n", 1)[0] + "\n")
            subprocess.run(["docker", "cp", str(work / "prod.dump"), f"{name}:/tmp/prod.dump"], check=True, capture_output=True)
            subprocess.run(["docker", "cp", str(work / "pre.sql"), f"{name}:/tmp/pre.sql"], check=True, capture_output=True)
            (work / "prod.dump").unlink()
            ex = lambda *a: subprocess.run(["docker", "exec", name, *a], check=True, capture_output=True, text=True).stdout
            ex("createdb", "-U", "postgres", "restored")
            ex("psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "restored", "-f", "/tmp/pre.sql")
            toc = ex("pg_restore", "--list", "/tmp/prod.dump")
            keep = "\n".join(l for l in toc.splitlines() if "pg_session_jwt" not in l)
            (work / "toc").write_text(keep + "\n")
            subprocess.run(["docker", "cp", str(work / "toc"), f"{name}:/tmp/toc"], check=True, capture_output=True)
            ex("pg_restore", "-U", "postgres", "-d", "restored", "--no-owner", "--no-acl", "--single-transaction",
               "--exit-on-error", "-L", "/tmp/toc", "/tmp/prod.dump")
            ex("rm", "-f", "/tmp/prod.dump")
            dsn = f"postgresql://postgres:rehearsal-local-only@127.0.0.1:{self.PORT}/restored"
            snapfile = work / "before.json"
            with target(dsn):
                self.assertEqual(run(v.snap, snapfile)[0], 0)
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    neon_prod.cmd_migrate({"PRODUCTION_PROJECT_ID": "fake-project"}, "manifest.json")
                self.assertIn("ledger verified: 18/18", out.getvalue())
                rc, report = run(v.verify, snapfile)
            print("\n" + report)
            self.assertEqual(rc, 0, report)
        finally:
            subprocess.run(["docker", "rm", "-f", name], capture_output=True)
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
