"""SQL tests for the PROPOSED migration 0006 (N6: temporary owner grants expire by themselves).

0006 lives in db/proposed/ and is applied here explicitly on a throwaway PG 18, never by neon_dev.py.
One database per class: setUp brings it to "0006 applied, no owner rows".
"""
import unittest
from pathlib import Path

import psycopg

from test_owner_cms import CmsTestCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP6 = DB / "proposed" / "0006_owner_grant_expiry.sql"
DOWN6 = DB / "proposed" / "0006_owner_grant_expiry.down.sql"


class Proposed0006Tests(CmsTestCase):
    def setUp(self):
        super().setUp()
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute("DELETE FROM cms.owners")
            if c.execute("SELECT to_regprocedure('app_private.cms_prune_expired_owners()') IS NULL").fetchone()[0]:
                c.execute(UP6.read_text(encoding="utf-8"))

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def grant(self, user, expires_sql):
        with self.connect() as c:
            c.execute(f"INSERT INTO cms.owners (user_id, granted_by, expires_at) VALUES (%s, 'test', {expires_sql})", (user,))

    def owner_can_write(self, who):
        return self.published_subject(self.worker("cms_create_subject", *who, "Subject", ""))

    def test_unexpired_temporary_grant_works(self):
        who = self.login()
        self.grant(who[0], "now() + interval '1 hour'")
        self.assertIsNotNone(self.owner_can_write(who))

    def test_expired_grant_is_refused_without_any_cleanup(self):
        who = self.login()
        self.grant(who[0], "now() + interval '1 hour'")
        with self.connect() as c:  # simulate the passage of time: move the expiry into the past
            c.execute("UPDATE cms.owners SET granted_at = now() - interval '2 hours', "
                      "expires_at = now() - interval '1 second' WHERE user_id = %s", (who[0],))
        self.assertRefused(lambda: self.owner_can_write(who), "42501")
        self.assertRefused(lambda: self.worker("cms_admin_catalog", *who), "42501")
        with self.connect() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM cms.owners").fetchone()[0], 1, "row still there")

    def test_standing_grant_without_expiry_keeps_working(self):
        who = self.login()
        self.grant(who[0], "NULL")
        self.assertIsNotNone(self.owner_can_write(who))

    def test_expiry_must_be_after_the_grant(self):
        who = self.login()
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.grant(who[0], "now() - interval '1 minute'")

    def test_prune_removes_only_expired_rows_and_audits_them(self):
        live, gone, standing = self.login(), self.login(), self.login()
        self.grant(live[0], "now() + interval '1 hour'")
        self.grant(gone[0], "now() + interval '1 hour'")
        self.grant(standing[0], "NULL")
        with self.connect() as c:
            c.execute("UPDATE cms.owners SET granted_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' "
                      "WHERE user_id = %s", (gone[0],))
            self.assertEqual(c.execute("SELECT app_private.cms_prune_expired_owners()").fetchone()[0], 1)
            left = {r[0] for r in c.execute("SELECT user_id FROM cms.owners")}
            audit = c.execute("SELECT action, target, target_id, details ? 'granted_by' FROM cms.audit "
                              "WHERE target = 'owner'").fetchall()
        self.assertEqual(left, {live[0], standing[0]})
        self.assertEqual(audit, [("owner_grant_expired", "owner", gone[0], True)])
        self.assertIsNotNone(self.owner_can_write(live))

    def test_prune_is_not_callable_by_api_or_worker_roles(self):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT app_private.cms_prune_expired_owners()")

    def test_student_path_unchanged(self):
        owner = self.login()
        self.grant(owner[0], "now() + interval '1 hour'")
        pub = self.published(owner)
        self.assertIsNotNone(self.worker("cms_student_asset_key", *self.login(), pub["id"]))

    def test_rollback_refuses_with_temporary_grants_then_restores_0003(self):
        who = self.login()
        self.grant(who[0], "now() + interval '1 hour'")
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN6)  # would turn a temporary grant into a permanent one
        with self.connect() as c:
            c.execute("DELETE FROM cms.owners")
        self.run_as_owner(DOWN6)
        with self.connect() as c:
            cols = [r[0] for r in c.execute("SELECT column_name FROM information_schema.columns "
                                            "WHERE table_schema='cms' AND table_name='owners' ORDER BY 1")]
            self.assertEqual(cols, ["granted_at", "granted_by", "user_id"])
            c.execute("INSERT INTO cms.owners (user_id, granted_by) VALUES (%s, 'test')", (who[0],))
        self.assertIsNotNone(self.owner_can_write(who))  # 0003 behaviour back, grants on cms_actor intact
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN6)  # nothing to roll back


if __name__ == "__main__":
    unittest.main()
