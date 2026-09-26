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


if __name__ == "__main__":
    unittest.main()
