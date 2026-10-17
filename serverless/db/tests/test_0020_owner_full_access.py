"""SQL tests for migration 0020 — the verified owner reads, practises and takes every published item without
payment (DECISIONS.md D46); students and anonymous visitors are unchanged.

Same harness as 0013: throwaway local PG 18, every migration applied as the non-superuser owner; reader calls run
as psu_worker with the (user, session, nonce) proof, student RPCs through the Data API emulation.
"""
import unittest
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0011_renewal import RenewalCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0020_owner_full_access.sql"
DOWN = DB / "rollback" / "0020_owner_full_access.down.sql"
CHANGED = ("app_private.cms_can_read(uuid,uuid)", "app_private.cms_can_practice(uuid,uuid)",
           "app_private.cms_can_take_mock(uuid,uuid)", "app_private.my_courses()", "app_private.mock_test_detail(uuid)")


class Case(RenewalCase):
    def library(self):
        """A published course whose subject holds two published 'entitled' PDFs, plus a draft and an
        archived-chapter PDF that nobody may read through the student path."""
        course, subject, chapter = self.outline()
        a = self.publish(self.resource("MCQ_PDF", chapter=chapter, title="Topic 1"))
        b = self.publish(self.resource("MCQ_PDF", chapter=chapter, title="Topic 2"))
        draft = self.resource("MCQ_PDF", chapter=chapter, title="Topic 29")
        gone_ch = self.chapter(subject, "Archived topic")
        gone = self.publish(self.resource("MCQ_PDF", chapter=gone_ch, title="Archived"))
        self.w("cms_set_node_archived", "chapter", gone_ch["id"], True)
        return course, chapter, (a, b), draft, gone

    def readable(self, who):
        return set(self.worker("cms_student_readable", *who))

    def counts(self):
        return self.row("SELECT (SELECT count(*) FROM cms.entitlements), (SELECT count(*) FROM cms.mock_entitlements), "
                        "(SELECT count(*) FROM cms.orders)")

    def mine(self, who):
        return self.api(who, "my_courses")


class OwnerReadTests(Case):
    def test_owner_reads_every_published_pdf_without_any_grant_or_order(self):
        _, _, pub, draft, gone = self.library()
        before = self.counts()
        self.assertTrue(all(self.key(self.owner, a) for a in pub))
        self.assertTrue({a["id"] for a in pub} <= self.readable(self.owner))
        self.assertEqual(self.counts(), before)   # no fake entitlement, mock grant or order is written

    def test_owner_student_path_never_reaches_drafts_or_archived_material(self):
        _, _, _, draft, gone = self.library()
        self.assertIsNone(self.key(self.owner, draft))
        self.assertIsNone(self.key(self.owner, gone))
        self.assertFalse({draft["id"], gone["id"]} & self.readable(self.owner))

    def test_owner_bypass_needs_the_current_claimed_session(self):
        _, _, (a, _), _, _ = self.library()
        stale = (self.owner[0], self.owner[1], "00000000-0000-4000-8000-000000000001")
        with self.assertRaises(psycopg.Error) as ctx:
            self.key(stale, a)
        self.assertEqual(ctx.exception.sqlstate, "PSU01")

    def test_access_follows_owner_membership_not_identity_details(self):
        _, _, (a, _), _, _ = self.library()
        with self.connect() as c:
            c.execute("DELETE FROM cms.owners WHERE user_id = %s", (self.owner[0],))
        try:
            self.assertIsNone(self.key(self.owner, a))
        finally:
            with self.connect() as c:
                c.execute("INSERT INTO cms.owners (user_id, granted_by) VALUES (%s, 'test')", (self.owner[0],))
        self.assertIsNotNone(self.key(self.owner, a))


class StudentUnchangedTests(Case):
    def test_unpaid_paid_expired_revoked_and_anonymous(self):
        course, _, (a, _), _, _ = self.library()
        unpaid, paid, expired, revoked = self.login(), self.login(), self.login(), self.login()
        self.assertIsNone(self.key(unpaid, a))
        self.grant(paid, course)
        self.assertIsNotNone(self.key(paid, a))
        self.grant(expired, course)
        self.set_course_exp(expired, course, "now() - interval '1 day'")
        self.assertIsNone(self.key(expired, a))
        self.grant(revoked, course)
        with self.connect() as c:
            c.execute("UPDATE cms.entitlements SET revoked_at = now() WHERE user_id = %s", (revoked[0],))
        self.assertIsNone(self.key(revoked, a))
        self.assertEqual(self.worker("cms_public_asset_key", a["id"]), {"storageKey": None, "visible": True})
        self.assertEqual(self.readable(unpaid) & {a["id"]}, set())

    def test_student_my_courses_has_no_owner_rows(self):
        course, _, pub, _, _ = self.library()
        self.course("Another published", publish=True)
        s = self.login()
        self.assertEqual(self.mine(s), [])
        self.grant(s, course)
        (entry,) = self.mine(s)
        self.assertEqual((entry["id"], entry["ownerAccess"]), (course["id"], False))
        self.assertEqual(set(entry["assetIds"]), {x["id"] for x in pub})


class OwnerMyCoursesTests(Case):
    def test_owner_sees_every_published_course_with_its_material_and_no_dates(self):
        course, _, pub, _, _ = self.library()
        other = self.course("Second published", publish=True)
        hidden = self.course("Unpublished draft")
        rows = {r["id"]: r for r in self.mine(self.owner)}
        with self.connect() as c:   # the class database is shared: compare with every published course in it
            published = {str(r[0]) for r in c.execute("SELECT id FROM cms.courses WHERE status = 'published'")}
        self.assertEqual(set(rows), published)
        self.assertTrue({course["id"], other["id"]} <= set(rows))
        self.assertNotIn(hidden["id"], rows)
        self.assertTrue(all(r["ownerAccess"] and r["expiresAt"] is None and r["grantedAt"] is None for r in rows.values()))
        self.assertEqual(set(rows[course["id"]]["assetIds"]), {x["id"] for x in pub})

    def test_a_real_owner_grant_is_reported_once_as_a_grant(self):
        course, _, _, _, _ = self.library()
        self.grant(self.owner, course)
        rows = [r for r in self.mine(self.owner) if r["id"] == course["id"]]
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0]["ownerAccess"])


class OwnerMockAndPracticeTests(Case):
    def test_owner_takes_every_published_mock_without_a_grant(self):
        m, _ = self.priced_mock()
        draft = self.mock(publish=False)
        listed = [x["id"] for x in self.api(self.owner, "my_mock_tests")]
        self.assertEqual(listed, [m["id"]])
        d = self.api(self.owner, "mock_test_detail", p_mock=m["id"])
        self.assertEqual((d["access"], d["accessSource"], d["accessExpiresAt"]), (True, "owner", None))
        a = self.api(self.owner, "mock_start", p_mock=m["id"])
        self.assertEqual(a["status"], "running")
        self.assertEqual(self.api_err(self.owner, "mock_test_detail", p_mock=draft["id"]), ("PSU04", "NOT_FOUND"))
        self.assertEqual(self.row("SELECT count(*) FROM cms.mock_entitlements")[0], 0)

    def test_student_without_a_mock_grant_is_still_refused(self):
        m, _ = self.priced_mock()
        s = self.login()
        d = self.api(s, "mock_test_detail", p_mock=m["id"])
        self.assertEqual((d["access"], d["accessSource"]), (False, "none"))
        self.assertEqual(self.api_err(s, "mock_start", p_mock=m["id"])[0], "42501")
        self.assertEqual(self.api(s, "my_mock_tests"), [])

    def test_owner_practises_any_live_chapter_and_students_still_need_a_grant(self):
        _, _, ch = self.outline()
        self.practice(ch, "Owner Q")
        out = self.api(self.owner, "practice_questions", p_chapter=ch["id"])
        self.assertEqual([x["stem"] for x in out["questions"]], ["Owner Q"])
        self.assertEqual(self.api_err(self.login(), "practice_questions", p_chapter=ch["id"])[0], "42501")


class Contract0020Tests(Case):
    def contracts(self):
        with self.connect() as c:
            return c.execute("""
                SELECT p.oid::regprocedure::text, pg_get_function_result(p.oid), p.prosecdef, p.provolatile::text,
                       p.proconfig, has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                       has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                       has_function_privilege('psu_worker', p.oid, 'EXECUTE')
                FROM pg_proc p WHERE p.oid = ANY(%s::regprocedure[]) ORDER BY 1""", (list(CHANGED),)).fetchall()

    def test_helpers_stay_private_and_nothing_becomes_browser_callable(self):
        for name, _, definer, _, config, anon, auth, _ in self.contracts():
            self.assertEqual(config, ["search_path=pg_catalog, pg_temp"], name)
            if name.startswith("app_private.cms_can_"):   # predicates: invoker helpers, never callable directly
                self.assertFalse(definer or anon or auth, name)
            else:                                        # student RPC bodies: definer, never anonymous
                self.assertTrue(definer, name)
                self.assertFalse(anon, name)

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_restores_paid_only_access_with_the_same_contract_then_up_again(self):
        _, _, (a, _), _, _ = self.library()
        before = self.contracts()
        later = unwind(self.run_as_owner, "0020")
        self.run_as_owner(DOWN)
        self.assertIsNone(self.key(self.owner, a))
        self.assertEqual(self.mine(self.owner), [])
        self.assertEqual(self.contracts(), before)
        self.run_as_owner(UP)
        rewind(self.run_as_owner, later)
        self.assertIsNotNone(self.key(self.owner, a))
        self.assertEqual(self.contracts(), before)


if __name__ == "__main__":
    unittest.main()
