"""SQL tests for migration 0007 (REQ-DASH-02 "My Courses"), same harness as test_owner_cms.py:
throwaway PG 18, every migrations/*.sql applied, called through the Data API path (as_api).
"""
import unittest
import uuid
from pathlib import Path

import psycopg

from test_owner_cms import CmsTestCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0007_my_courses.sql"
DOWN = DB / "rollback" / "0007_my_courses.down.sql"


class MyCoursesTests(CmsTestCase):
    def setUp(self):
        self.owner = self.login(owner=True)

    def mine(self, who):
        u, _, n = who
        return self.as_api(u, n, "SELECT public.my_courses()")[0][0]

    def grant(self, who, course, revoked=False):
        with self.connect() as c:
            c.execute("INSERT INTO cms.entitlements (user_id, course_id, source, revoked_at) "
                      "VALUES (%s, %s, 'dev-grant', CASE WHEN %s THEN now() END)", (who[0], course["id"], revoked))

    def course(self, title):
        return self.worker("cms_create_course", *self.owner, title, "", "generic", "")

    def test_lists_only_this_students_active_entitlements(self):
        a, b, gone = self.course("Course A"), self.course("Course B"), self.course("Revoked")
        student, other = self.login(), self.login()
        self.grant(student, a)
        self.grant(student, gone, revoked=True)
        self.grant(other, b)
        titles = [c["title"] for c in self.mine(student)]
        self.assertEqual(titles, ["Course A"])
        self.assertEqual([c["title"] for c in self.mine(other)], ["Course B"])

    def test_asset_ids_are_only_visible_material_of_that_course(self):
        course = self.course("Course A")
        pub = self.published(self.owner, access="entitled")
        _, chapter = self.tree(self.owner)
        draft = self.draft(self.owner, chapter["id"])
        # Cleared + approved + access policy set, but never published: only `state` keeps it out.
        cleared = self.draft(self.owner, chapter["id"])
        cleared = self.worker("cms_clear_draft", *self.owner, cleared["id"], cleared["version"], "owned",
                              "Written by our faculty, file ref F-002", "entitled")
        withdrawn = self.published(self.owner, access="entitled")
        self.worker("cms_unpublish", *self.owner, withdrawn["id"], withdrawn["version"])
        unlinked = self.published(self.owner)
        for asset in (pub, draft, cleared, withdrawn):
            self.worker("cms_link", *self.owner, course["id"], asset["id"])
        student = self.login()
        self.grant(student, course)
        (entry,) = self.mine(student)
        self.assertEqual(entry["assetIds"], [pub["id"]])
        self.assertNotIn(unlinked["id"], entry["assetIds"])
        self.assertEqual(set(entry), {"id", "title", "offeringKind", "examTag", "grantedAt", "expiresAt", "ownerAccess", "assetIds"})  # expiresAt: 0011 (D33); ownerAccess: 0020 (D46)

    def test_listed_material_agrees_with_the_pdf_route(self):
        course = self.course("Course A")
        pub = self.published(self.owner, access="entitled")
        self.worker("cms_link", *self.owner, course["id"], pub["id"])
        student = self.login()
        self.grant(student, course)
        for aid in self.mine(student)[0]["assetIds"]:
            self.assertIsNotNone(self.worker("cms_student_asset_key", *student, aid))

    def test_no_courses_is_an_empty_array(self):
        self.assertEqual(self.mine(self.login()), [])

    def test_displaced_or_missing_session_is_refused(self):
        u, s1, n1 = self.login()
        self.claim(u, self.make_session(u))  # a newer login displaces n1
        self.assertRefused(lambda: self.as_api(u, n1, "SELECT public.my_courses()"), "PSU01")
        self.assertRefused(lambda: self.as_api(u, None, "SELECT public.my_courses()"), "PSU01")

    def test_only_authenticated_may_execute_and_definer_is_pinned(self):
        u, _, n = self.login()
        for role in ("anonymous", "psu_worker"):
            with self.connect() as c, c.transaction():
                c.execute(f"SET LOCAL ROLE {role}")
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    c.execute("SELECT public.my_courses()")
        with self.connect() as c:
            rows = c.execute("""SELECT n.nspname, p.prosecdef, p.proconfig FROM pg_proc p
                                JOIN pg_namespace n ON n.oid = p.pronamespace
                                WHERE p.proname = 'my_courses' ORDER BY 1""").fetchall()
        self.assertEqual([(r[0], r[1]) for r in rows], [("app_private", True), ("public", False)])
        for r in rows:
            self.assertIn("search_path=pg_catalog, pg_temp", r[2])


class Rollback0007Tests(CmsTestCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def present(self):
        with self.connect() as c:
            return c.execute("SELECT to_regprocedure('app_private.my_courses()') IS NOT NULL, "
                             "to_regprocedure('public.my_courses()') IS NOT NULL").fetchone()

    def test_down_then_up(self):
        self.run_as_owner(DOWN)
        self.assertEqual(self.present(), (False, False))
        u, _, n = self.login()  # 0001-0005 unaffected: login/claim and the profile call still work
        self.assertEqual(len(self.as_api(u, n, "SELECT * FROM public.my_profile()")), 1)
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN)  # nothing to roll back
        self.run_as_owner(UP)
        self.assertEqual(self.present(), (True, True))
        self.assertEqual(self.as_api(u, n, "SELECT public.my_courses()")[0][0], [])


if __name__ == "__main__":
    unittest.main()
