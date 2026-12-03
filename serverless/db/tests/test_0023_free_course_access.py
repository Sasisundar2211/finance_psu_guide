"""SQL tests for migration 0023 — free AAI access for every signed-up user (DECISIONS.md D56).

Proves: a new verified account and an existing account hold a real permanent entitlement and read published PDFs, practice
and mocks; drafts, other courses, unverified signups, stale sessions and anonymous callers do not; a revoked row stays
revoked; paid and owner rows are untouched; a free course cannot have a live plan; the worker cannot call the grant; rollback.
"""
import unittest
from pathlib import Path

import psycopg

from test_0020_owner_full_access import Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0023_free_course_access.sql"
DOWN = DB / "rollback" / "0023_free_course_access.down.sql"
AAI = "AAI Finance Course Bundle"


class FreeCase(Case):
    def setUp(self):
        super().setUp()  # the database is shared across the class
        with self.connect() as c:
            c.execute("UPDATE cms.courses SET free_for_registered = false")
            c.execute("UPDATE cms.courses SET title = 'Earlier ' || left(id::text, 8) WHERE title = %s", (AAI,))

    def make_free(self, course):
        with self.connect() as c:
            c.execute("UPDATE cms.courses SET free_for_registered = true WHERE id = %s", (course["id"],))

    def held(self, who, course):
        return self.row("SELECT source, expires_at, revoked_at FROM cms.entitlements WHERE user_id = %s AND course_id = %s",
                        who[0], course["id"])

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))


class NewAccountTests(FreeCase):
    def test_a_new_verified_account_holds_a_permanent_free_entitlement_and_reads_published_pdfs(self):
        course, _, (a, b), draft, gone = self.library()
        self.make_free(course)
        student = self.login()
        self.assertEqual(self.held(student, course), ("free-registered", None, None))
        self.assertEqual(self.readable(student), {a["id"], b["id"]})
        self.assertTrue(self.key(student, a))
        self.assertIsNone(self.key(student, draft))
        self.assertIsNone(self.key(student, gone))
        self.assertEqual([c["id"] for c in self.mine(student)], [course["id"]])

    def test_an_unverified_signup_gets_nothing(self):
        course, *_ = self.library()
        self.make_free(course)
        before = self.counts()
        self.make_user(verified=False)
        self.assertEqual(self.counts(), before)

    def test_a_second_session_does_not_duplicate_or_change_the_row(self):
        course, *_ = self.library()
        self.make_free(course)
        student = self.login()
        with self.connect() as c:
            c.execute("INSERT INTO public.profiles (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING", (student[0],))
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id = %s", student[0])[0], 1)


class BoundaryTests(FreeCase):
    def test_another_course_stays_unentitled(self):
        free, _, (a, _), _, _ = self.library()
        self.make_free(free)
        paid = self.course("Other course", publish=True)
        subject = self.subject("Other subject")
        self.w("cms_link_subject", paid["id"], subject["id"])
        other = self.publish(self.resource("MCQ_PDF", chapter=self.chapter(subject), title="Other"))
        student = self.login()
        self.assertTrue(self.key(student, a))
        self.assertIsNone(self.key(student, other))
        self.assertIsNone(self.held(student, paid))

    def test_anonymous_and_a_stale_session_cannot_read(self):
        course, _, (a, _), _, _ = self.library()
        self.make_free(course)
        student = self.login()
        self.assertFalse(self.row("SELECT app_private.cms_can_read(NULL, %s)", a["id"])[0])
        with self.assertRaises(psycopg.Error) as ctx:
            self.key((student[0], student[1], "00000000-0000-4000-8000-000000000001"), a)
        self.assertEqual(ctx.exception.sqlstate, "PSU01")

    def test_a_mock_linked_to_the_free_course_is_open_and_an_unlinked_one_is_not(self):
        course, *_ = self.library()
        self.make_free(course)
        student = self.login()
        linked, alone = self.mock(courses=[course]), self.mock()
        self.assertTrue(self.api(student, "mock_test_detail", p_mock=linked["id"])["access"])
        self.assertFalse(self.api(student, "mock_test_detail", p_mock=alone["id"])["access"])

    def test_revoked_stays_revoked_until_the_owner_grants_again(self):
        course, _, (a, _), _, _ = self.library()
        self.make_free(course)
        student = self.login()
        self.w("cms_revoke_access", student[0], course["id"], "Abuse")
        self.assertIsNone(self.key(student, a))
        with self.connect() as c:
            c.execute("INSERT INTO public.profiles (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING", (student[0],))
        self.assertIsNone(self.key(student, a))
        self.w("cms_grant_access", student[0], course["id"], None, "Restored")
        self.assertTrue(self.key(student, a))

    def test_a_free_course_cannot_have_a_live_plan_and_an_ordinary_course_can(self):
        course, *_ = self.library()
        self.make_free(course)
        plan = '{"validityDays": 30, "pricePaise": 10000, "onSale": true}'
        self.assertEqual(self.err("cms_create_plan", course["id"], plan), ("PSU09", "FREE_COURSE_NO_PLAN"))
        other = self.course("Paid course", publish=True)
        self.assertTrue(self.w("cms_create_plan", other["id"], plan)["id"])

    def test_the_catalogue_says_which_course_is_free(self):
        course, *_ = self.library()
        other = self.course("Paid course", publish=True)
        self.make_free(course)
        flags = {c["id"]: c["freeForRegistered"] for c in self.worker("cms_public_catalog")["courses"]}
        self.assertTrue(flags[course["id"]])
        self.assertFalse(flags[other["id"]])

    def test_no_data_api_role_or_worker_can_call_the_trigger_functions(self):
        for role in ("anonymous", "authenticated", "psu_worker"):
            for fn in ("cms_grant_free_courses()", "cms_refuse_plan_on_free_course()"):
                self.assertFalse(self.row("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, f"app_private.{fn}")[0], (role, fn))


class MigrationTests(FreeCase):
    # 0032 (D80) reads 0023's free_for_registered column, so it is rolled back before 0023's down/up and re-applied after
    # (the rollback_support rule: a migration rolls back only after the newer ones that depend on it).
    LATER = (DB / "migrations" / "0032_admin_safe_delete_free_toggle.sql", DB / "rollback" / "0032_admin_safe_delete_free_toggle.down.sql")

    def setUp(self):
        super().setUp()
        self.run_as_owner(self.LATER[1])

    def tearDown(self):
        self.run_as_owner(self.LATER[0])
        super().tearDown()

    def test_backfill_keeps_paid_owner_and_revoked_rows_and_rollback_removes_only_free_rows(self):
        before_student = self.login()
        revoked, granted = self.login(), self.login()
        self.run_as_owner(DOWN)
        course = self.course(AAI, publish=True)
        self.w("cms_grant_access", revoked[0], course["id"], None, "Grant")
        self.w("cms_revoke_access", revoked[0], course["id"], "Abuse")
        self.w("cms_grant_access", granted[0], course["id"], "2099-01-01T00:00:00Z", "Scholarship")
        self.run_as_owner(UP)
        self.assertEqual(self.held(before_student, course), ("free-registered", None, None))
        self.assertIsNotNone(self.held(revoked, course)[2])
        self.assertEqual(self.held(granted, course)[0], "owner-grant")
        self.assertIsNotNone(self.held(granted, course)[1])
        self.assertGreaterEqual(self.row("SELECT (details->>'accounts')::int FROM cms.audit WHERE action = 'free-access-backfill' "
                                         "AND target_id = %s", course["id"])[0], 1)
        self.run_as_owner(DOWN)
        self.assertIsNone(self.held(before_student, course))
        self.assertEqual(self.held(granted, course)[0], "owner-grant")
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE action = 'free-access-backfill' AND target_id = %s", course["id"])[0], 1)
        self.run_as_owner(UP)
        self.assertEqual(self.held(before_student, course)[0], "free-registered")

    def test_up_refuses_a_live_plan_on_the_aai_course_and_two_courses_with_that_title(self):
        self.run_as_owner(DOWN)
        course = self.course(AAI, publish=True)
        plan = self.w("cms_create_plan", course["id"], '{"validityDays": 30, "pricePaise": 10000, "onSale": true}')
        with self.assertRaisesRegex(psycopg.errors.RaiseException, "live price plan"):
            self.run_as_owner(UP)
        with self.connect() as c:
            c.execute("UPDATE cms.price_plans SET archived_at = now() WHERE id = %s", (plan["id"],))
        self.course(AAI)
        with self.assertRaisesRegex(psycopg.errors.RaiseException, "more than one"):
            self.run_as_owner(UP)
        with self.connect() as c:
            c.execute("UPDATE cms.courses SET title = 'Renamed' WHERE title = %s AND status = 'draft'", (AAI,))
        self.run_as_owner(UP)


if __name__ == "__main__":
    unittest.main()
