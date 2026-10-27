"""Offline tests for the harness's safety logic. No network, no database.

Run: python -m unittest test_offline   (from this directory)
"""

import os
import unittest
from unittest import mock

import neon_check as nc

POOLED = "postgresql://neondb_owner:S3cretPassw0rd@ep-cool-test-123456-pooler.ap-southeast-1.aws.neon.tech/neondb"
DIRECT = "postgresql://neondb_owner:S3cretPassw0rd@ep-cool-test-123456.ap-southeast-1.aws.neon.tech/neondb"
ENV = {"NEON_API_KEY": "napi_testkey_abcdef123456", "NEON_DATABASE_URL": POOLED}
DEV = {"id": "br-dev", "name": "phase9-development", "default": False, "protected": False}


def fake_api(branch, endpoint_branch_id=None):
    def api(cfg, path):
        if "/endpoints/" in path:
            return {"endpoint": {"branch_id": endpoint_branch_id or branch["id"], "current_state": "active",
                                 "suspend_timeout_seconds": 300, "region_id": "aws-ap-southeast-1"}}
        return {"branch": branch}
    return api


class BranchIdentityTests(unittest.TestCase):
    def verify(self, branch=DEV, env=None):
        with mock.patch.dict(os.environ, {**ENV, **(env or {})}, clear=True), \
                mock.patch.object(nc, "neon_api", fake_api(branch)):
            return nc.verify_branch(nc.Config.from_env())

    def test_phase9_development_passes_with_defaults(self):
        self.assertEqual(self.verify().branch["name"], "phase9-development")

    def test_defaults_are_the_confirmed_project(self):
        with mock.patch.dict(os.environ, ENV, clear=True):
            cfg = nc.Config.from_env()
        self.assertEqual((cfg.project_id, cfg.expected_branch, cfg.production_branch),
                         ("wandering-pine-77607644", "phase9-development", "production"))

    def test_production_branch_refused(self):
        with self.assertRaisesRegex(nc.Unsafe, "not the expected"):
            self.verify({**DEV, "id": "br-prod", "name": "production", "default": True})

    def test_any_other_branch_refused_even_if_harmless(self):
        with self.assertRaisesRegex(nc.Unsafe, "not the expected"):
            self.verify({**DEV, "name": "someone-elses-branch"})

    def test_default_or_protected_refused_even_with_the_right_name(self):
        for flag in ("default", "protected"):
            with self.subTest(flag=flag), self.assertRaises(nc.Unsafe):
                self.verify({**DEV, flag: True})

    def test_database_name_alone_is_not_identity(self):
        # Same database name 'neondb', but the endpoint belongs to production.
        with mock.patch.dict(os.environ, ENV, clear=True), \
                mock.patch.object(nc, "neon_api", fake_api({"id": "br-prod", "name": "production", "default": True})):
            with self.assertRaises(nc.Unsafe):
                nc.verify_branch(nc.Config.from_env())

    def test_migration_url_on_another_endpoint_refused(self):
        other = "postgresql://o:p@ep-prod-999999.ap-southeast-1.aws.neon.tech/neondb"
        with self.assertRaisesRegex(nc.Unsafe, "different endpoint"):
            self.verify(env={"NEON_MIGRATION_DATABASE_URL": other})

    def test_non_neon_host_refused(self):
        with self.assertRaisesRegex(nc.Unsafe, "Neon host"):
            self.verify(env={"NEON_DATABASE_URL": "postgresql://u:p@db.example.com/x"})

    def test_missing_secrets_are_blocked_not_guessed(self):
        with self.assertRaisesRegex(nc.Blocked, "NEON_API_KEY"):
            self.verify(env={"NEON_API_KEY": ""})


class ServiceUrlTests(unittest.TestCase):
    AUTH = "https://ep-cool-test-123456.neonauth.ap-southeast-1.aws.neon.tech/neondb/auth"

    def test_data_api_url_derived_from_auth_url(self):
        self.assertEqual(nc.data_api_from_auth(self.AUTH),
                         "https://ep-cool-test-123456.apirest.ap-southeast-1.aws.neon.tech/neondb/rest/v1")

    def test_service_url_must_match_endpoint(self):
        nc.check_service_url(self.AUTH, "ep-cool-test-123456", "neonauth")
        with self.assertRaisesRegex(nc.Unsafe, "does not belong"):
            nc.check_service_url(self.AUTH.replace("cool-test-123456", "prod-999999"), "ep-cool-test-123456", "neonauth")


class ConnectionTests(unittest.TestCase):
    def test_hosts(self):
        self.assertEqual(nc.endpoint_id("ep-a-1-pooler.x.neon.tech"), "ep-a-1")
        self.assertEqual(nc.pooled_host("ep-a-1.x.neon.tech"), "ep-a-1-pooler.x.neon.tech")
        self.assertEqual(nc.direct_host("ep-a-1-pooler.x.neon.tech"), "ep-a-1.x.neon.tech")

    def test_runtime_is_pooled_migrations_direct_and_tls_forced(self):
        with mock.patch.dict(os.environ, {**ENV, "NEON_MIGRATION_DATABASE_URL": DIRECT}, clear=True):
            target = nc.NeonTarget(nc.Config.from_env())
            pooled, direct = target.conninfo(pooled=True), target.conninfo(pooled=False)
        self.assertIn("-pooler.", pooled)
        self.assertNotIn("-pooler.", direct)
        for info in (pooled, direct):
            for param in ("sslmode=verify-full", "channel_binding=require", "sslrootcert=system"):
                self.assertIn(param, info)


class RedactionTests(unittest.TestCase):
    def test_secrets_never_printed(self):
        with mock.patch.dict(os.environ, ENV, clear=True):
            nc.Config.from_env()
        out = nc.redact(f"failed {POOLED} password=S3cretPassw0rd key napi_testkey_abcdef123456 "
                        "token eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl")
        for secret in ("S3cretPassw0rd", "napi_testkey_abcdef123456", "eyJhbGciOiJFZERTQSJ9"):
            self.assertNotIn(secret, out)

    def test_report_rows_are_redacted(self):
        nc.remember_secret("cookie-value-123456")
        report = nc.Report()
        with mock.patch("builtins.print"):
            report.add("t", "c", "INFO", "Cookie: session=cookie-value-123456")
        self.assertNotIn("cookie-value-123456", report.rows[0]["detail"])


class LocalOnlySelftestTests(unittest.TestCase):
    def test_selftest_refuses_remote_hosts(self):
        with self.assertRaisesRegex(nc.Unsafe, "local Postgres"):
            nc.task_selftest_local("postgresql://u:p@ep-x.aws.neon.tech/db", nc.Report())


if __name__ == "__main__":
    unittest.main()
