"""Offline tests for neon_dev.py's branch guard (no network: the Neon API is faked)."""
import unittest
from unittest import mock

import neon_dev

DIRECT = "postgresql://neondb_owner:x@ep-cool-dev-123.c-4.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"
AUTH = "https://ep-cool-dev-123.neonauth.c-4.ap-southeast-1.aws.neon.tech/neondb/auth"
ENV = {"NEON_API_KEY": "k", "NEON_PROJECT_ID": "p", "NEON_MIGRATION_DATABASE_URL": DIRECT, "NEON_AUTH_BASE_URL": AUTH}


def fake_api(branch):
    def api(env, path):
        if "/endpoints/" in path:
            assert path.endswith("/endpoints/ep-cool-dev-123"), path
            return {"endpoint": {"branch_id": "br-1"}}
        return {"branch": {"id": "br-1", **branch}}
    return api


class GuardTests(unittest.TestCase):
    def check(self, branch, env=ENV):
        with mock.patch.object(neon_dev, "neon_api", fake_api(branch)):
            return neon_dev.verify_branch(env)

    def test_accepts_only_the_dev_branch(self):
        ep, branch = self.check({"name": "phase9-development"})
        self.assertEqual((ep, branch["name"]), ("ep-cool-dev-123", "phase9-development"))

    def test_refuses_production_other_default_or_protected(self):
        for branch in ({"name": "production"}, {"name": "phase9-other"},
                       {"name": "phase9-development", "default": True},
                       {"name": "phase9-development", "protected": True}):
            with self.subTest(branch=branch), self.assertRaises(neon_dev.Unsafe):
                self.check(branch)

    def test_refuses_pooler_migration_url_and_foreign_auth_url(self):
        pooled = dict(ENV, NEON_MIGRATION_DATABASE_URL=DIRECT.replace("ep-cool-dev-123.", "ep-cool-dev-123-pooler."))
        foreign = dict(ENV, NEON_AUTH_BASE_URL=AUTH.replace("ep-cool-dev-123", "ep-prod-999"))
        not_neon = dict(ENV, NEON_MIGRATION_DATABASE_URL="postgresql://u:p@db.example.com/x")
        for env in (pooled, foreign, not_neon):
            with self.subTest(env=env["NEON_MIGRATION_DATABASE_URL"][-40:]), self.assertRaises(neon_dev.Unsafe):
                self.check({"name": "phase9-development"}, env)


class FakeConn:
    """Records every statement; answers the ledger lookup as 'not created yet'."""
    def __init__(self):
        self.sql = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, q, params=None):
        self.sql.append(q)

        class Result:
            def fetchone(self):
                return (None,)

            def fetchall(self):
                return []
        return Result()


class DigestTests(unittest.TestCase):
    def test_line_endings_do_not_change_the_digest(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as d:
            lf, crlf = Path(d, "lf.sql"), Path(d, "crlf.sql")
            lf.write_bytes(b"BEGIN;\nSELECT 1;\nCOMMIT;\n")
            crlf.write_bytes(b"BEGIN;\r\nSELECT 1;\r\nCOMMIT;\r\n")
            self.assertEqual(neon_dev.migration_digest(lf), neon_dev.migration_digest(crlf))
            crlf.write_bytes(b"BEGIN;\r\nSELECT 2;\r\nCOMMIT;\r\n")
            self.assertNotEqual(neon_dev.migration_digest(lf), neon_dev.migration_digest(crlf))


class DryRunTests(unittest.TestCase):
    def test_dry_run_issues_no_writes(self):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "verify_branch", lambda env: None),              mock.patch.object(neon_dev, "connect", lambda env: fake):
            neon_dev.cmd_migrate(ENV, dry_run=True)
        self.assertEqual(fake.sql[0], "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        writes = [q for q in fake.sql if q.lstrip().split()[0].upper() in
                  ("CREATE", "INSERT", "REVOKE", "GRANT", "ALTER", "DROP", "UPDATE", "DELETE", "BEGIN")]
        self.assertEqual(writes, [], "dry run must not write")

    def test_dry_run_never_executes_a_migration_file(self):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "verify_branch", lambda env: None),              mock.patch.object(neon_dev, "connect", lambda env: fake):
            neon_dev.cmd_migrate(ENV, dry_run=True)
        self.assertFalse(any("app_private" in q for q in fake.sql))


class UptoTests(unittest.TestCase):
    """--upto NNNN applies pending migrations only through NNNN: an approved apply (with its own backup and
    rehearsal) can never carry a later, unrehearsed migration along with it."""

    def run_migrate(self, upto):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "verify_branch", lambda env: None),              mock.patch.object(neon_dev, "connect", lambda env: fake), mock.patch("builtins.print"):
            neon_dev.cmd_migrate(ENV, dry_run=False, upto=upto)
        return chr(10).join(fake.sql)

    def test_stops_after_the_named_migration(self):
        ran = self.run_migrate("0002")
        self.assertIn("0001", ran)
        self.assertIn("0002", ran)
        self.assertNotIn("-- 0012", ran)
        self.assertNotIn("migration 0003", ran.lower().replace("0003_owner_cms", ""))

    def test_unknown_upto_is_refused_before_any_write(self):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "verify_branch", lambda env: None),              mock.patch.object(neon_dev, "connect", lambda env: fake):
            with self.assertRaises(SystemExit):
                neon_dev.cmd_migrate(ENV, dry_run=False, upto="0099")
        self.assertEqual(fake.sql, [])



class D38CollectionTests(unittest.TestCase):
    def run_cmd(self, on):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "verify_branch", lambda env: None),              mock.patch.object(neon_dev, "connect", lambda env: fake):
            neon_dev.cmd_d38_collection(ENV, on)
        return fake.sql

    def test_on_grants_and_off_revokes_the_three_write_rpcs_only(self):
        for on, verb in ((True, "GRANT EXECUTE"), (False, "REVOKE EXECUTE")):
            with self.subTest(on=on):
                (q,) = self.run_cmd(on)
                self.assertIn(verb, q)
                self.assertIn("authenticated", q)
                for fn in ("set_my_demographics", "submit_review", "submit_feedback"):
                    self.assertEqual(q.count(f".{fn}("), 2, fn)  # public wrapper + app_private function
                self.assertNotIn("my_review", q)
                self.assertNotIn("my_demographics()", q)

    def test_refused_off_the_dev_branch_before_any_query(self):
        fake = FakeConn()
        with mock.patch.object(neon_dev, "neon_api", fake_api({"name": "production", "default": True})),              mock.patch.object(neon_dev, "connect", lambda env: fake):
            with self.assertRaises(SystemExit):
                neon_dev.cmd_d38_collection(ENV, True)
        self.assertEqual(fake.sql, [])


if __name__ == "__main__":
    unittest.main()
