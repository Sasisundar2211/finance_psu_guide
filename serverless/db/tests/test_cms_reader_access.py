"""SQL tests for migration 0004 (hosted-run findings F1, F3): the library's
"which documents may I open" list, and remembering superseded session nonces so a
displaced browser is told `session_conflict` (D20) even after its cookie was revoked.

Same harness as test_owner_cms.py (local throwaway PG 18, functions called as psu_worker).
"""
import unittest
import uuid
from pathlib import Path

import psycopg

from test_owner_cms import CmsTestCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DOWN = Path(__file__).resolve().parent.parent / "rollback" / "0004_cms_reader_access.down.sql"
UP = Path(__file__).resolve().parent.parent / "migrations" / "0004_cms_reader_access.sql"


class ReadableListTests(CmsTestCase):
    def setUp(self):
        self.owner = self.login(owner=True)

    def readable(self, who):
        return {uuid.UUID(i) for i in self.worker("cms_student_readable", *who)}

    def key(self, who, asset_id):
        return self.worker("cms_student_asset_key", *who, asset_id)

    def grant(self, student, course):
        with self.connect() as c:
            c.execute("INSERT INTO cms.entitlements (user_id, course_id, source) VALUES (%s, %s, 'dev-grant')",
                      (student[0], course["id"]))

    def test_lists_free_and_entitled_documents_only_for_this_student(self):
        free = self.published(self.owner)
        paid = self.published(self.owner, access="entitled")
        _, chapter = self.tree(self.owner)
        draft = self.draft(self.owner, chapter["id"])
        course = self.worker("cms_create_course", *self.owner, "Finance PSU Complete", "", "generic", "")
        self.worker("cms_link", *self.owner, course["id"], paid["id"])
        student, other = self.login(), self.login()
        self.grant(student, course)

        mine = self.readable(student)
        self.assertIn(uuid.UUID(free["id"]), mine)
        self.assertIn(uuid.UUID(paid["id"]), mine)
        self.assertNotIn(uuid.UUID(draft["id"]), mine)
        self.assertNotIn(uuid.UUID(paid["id"]), self.readable(other), "another student's grant does not apply")

    def test_list_agrees_with_the_pdf_route_rule(self):
        """For every asset, 'listed' must equal 'the PDF route would serve it'."""
        paid = self.published(self.owner, access="entitled")
        course = self.worker("cms_create_course", *self.owner, "Course A", "", "generic", "")
        self.worker("cms_link", *self.owner, course["id"], paid["id"])
        self.published(self.owner)
        student = self.login()
        for granted in (False, True):
            if granted:
                self.grant(student, course)
            with self.connect() as c:
                ids = [r[0] for r in c.execute("SELECT id FROM cms.assets").fetchall()]
            listed = self.readable(student)
            for aid in ids:
                self.assertEqual(aid in listed, self.key(student, aid) is not None, f"asset {aid} granted={granted}")

    def test_empty_list_is_an_array(self):
        self.assertEqual(self.worker("cms_student_readable", *self.login()), [])

    def test_displaced_or_forged_session_is_refused(self):
        u, s1, n1 = self.login()
        self.assertRefused(lambda: self.worker("cms_student_readable", u, s1, uuid.uuid4()), "PSU01")
        self.claim(u, self.make_session(u))
        self.assertRefused(lambda: self.worker("cms_student_readable", u, s1, n1), "PSU01")

    def test_data_api_roles_cannot_call_it(self):
        u, _, n = self.login()
        for fn in ("app_private.cms_student_readable(%s, %s, %s)", "app_private.cms_nonce_superseded(%s)"):
            args = (u, uuid.uuid4(), n) if "readable" in fn else (n,)
            self.assertRefused(lambda: self.as_api(u, n, f"SELECT {fn}", args), "42501")


class SupersededNonceTests(CmsTestCase):
    def superseded(self, nonce):
        return self.worker("cms_nonce_superseded", nonce)

    def test_newer_login_supersedes_the_old_nonce(self):
        u, _, n1 = self.login()
        self.assertFalse(self.superseded(n1), "the current nonce is not superseded")
        status, n2 = self.claim(u, self.make_session(u))
        self.assertEqual(status, "ok")
        self.assertTrue(self.superseded(n1))
        self.assertFalse(self.superseded(n2))

    def test_same_session_reclaim_is_not_a_displacement(self):
        u, s, n = self.login()
        self.assertEqual(self.claim(u, s), ("ok", n))
        self.assertFalse(self.superseded(n))

    def test_unknown_or_missing_nonce_is_not_superseded(self):
        self.assertFalse(self.superseded(uuid.uuid4()))
        self.assertFalse(self.superseded(None))

    def test_retention_is_bounded_to_30_days(self):
        u, _, n1 = self.login()
        self.claim(u, self.make_session(u))
        with self.connect() as c:
            c.execute("UPDATE app_private.superseded_nonces SET superseded_at = now() - interval '31 days' "
                      "WHERE nonce = %s", (n1,))
        v, _, m1 = self.login()
        self.claim(v, self.make_session(v))  # any later displacement prunes old rows
        self.assertFalse(self.superseded(n1))
        self.assertTrue(self.superseded(m1))

    def test_table_stores_no_user_or_session(self):
        with self.connect() as c:
            cols = [r[0] for r in c.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = 'app_private' AND table_name = 'superseded_nonces' ORDER BY 1").fetchall()]
        self.assertEqual(cols, ["nonce", "superseded_at"])

    def test_worker_role_cannot_read_the_table(self):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(Exception):
                c.execute("SELECT * FROM app_private.superseded_nonces").fetchall()


class RollbackTests(CmsTestCase):
    """0004 → down → 0004 on a throwaway database (as the migration owner, like neon_dev)."""

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def objects(self):
        with self.connect() as c:
            return c.execute("""SELECT to_regclass('app_private.superseded_nonces') IS NOT NULL,
                to_regprocedure('app_private.cms_student_readable(uuid, uuid, uuid)') IS NOT NULL,
                to_regprocedure('app_private.cms_nonce_superseded(uuid)') IS NOT NULL,
                to_regprocedure('app_private.record_superseded_nonce()') IS NOT NULL,
                EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'profiles_record_superseded_nonce')""").fetchone()

    def test_down_removes_only_0004_and_everything_else_keeps_working(self):
        owner = self.login(owner=True)
        pub = self.published(owner)                       # 0003 data created before the rollback
        u, _, n1 = self.login()
        self.claim(u, self.make_session(u))               # one superseded nonce recorded
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:  # as neon_dev does
            c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta; CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations "
                      "(name text PRIMARY KEY, sha256 text); INSERT INTO psu_meta.applied_migrations VALUES "
                      "('0003_owner_cms.sql','x'), ('0004_cms_reader_access.sql','y') ON CONFLICT DO NOTHING")

        self.run_as_owner(DOWN)
        self.assertEqual(self.objects(), (False,) * 5)
        with self.connect() as c:
            ledger = [r[0] for r in c.execute("SELECT name FROM psu_meta.applied_migrations ORDER BY 1")]
        self.assertEqual(ledger, ["0003_owner_cms.sql"], "only 0004's ledger row is removed")

        # 0001–0003 unaffected: logins, displacement, owner writes, student reads, data kept.
        v, s1, m1 = self.login()
        status, m2 = self.claim(v, self.make_session(v))
        self.assertEqual(status, "ok")
        self.assertRefused(lambda: self.worker("cms_student_asset_key", v, s1, m1, pub["id"]), "PSU01")
        self.assertIsNotNone(self.worker("cms_student_asset_key", *self.login(), pub["id"]))
        self.worker("cms_create_subject", *owner, "After rollback", "")

        # A second run refuses (nothing to roll back); re-applying 0004 restores it.
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN)
        self.run_as_owner(UP)
        self.assertEqual(self.objects(), (True,) * 5)
        w, _, k1 = self.login()
        self.claim(w, self.make_session(w))
        self.assertTrue(self.worker("cms_nonce_superseded", k1))
        self.assertFalse(self.worker("cms_nonce_superseded", n1), "history before the rollback is not restored")


if __name__ == "__main__":
    unittest.main()
