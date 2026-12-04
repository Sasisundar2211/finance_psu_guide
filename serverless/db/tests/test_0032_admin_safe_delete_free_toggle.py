"""SQL tests for migration 0032 — owner safe delete and the Free / Paid switch (DECISIONS.md D80).

Proves: a mistake course (no order, entitlement, review, not Free) is deleted with its plans and links while its subjects
and mock tests stay; any order, entitlement (revoked included), review or the Free flag refuses and leaves everything; a
plan with an order and a mock with an attempt (D28), entitlement or order are refused; the Free switch archives live plans
and grants every registered student in one transaction (revoked rows untouched), new signups follow the flag, and Paid
keeps existing free entitlements; a chapter with practice MCQs is refused as IN_USE (not a raw FK error); only the owner;
grants; rollback restores the 0008 bodies and re-applies.
"""
import json
import unittest
from pathlib import Path

from rollback_support import rewind, unwind
from test_0030_mock_import import ImportCase

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0032_admin_safe_delete_free_toggle.sql"
DOWN = DB / "rollback" / "0032_admin_safe_delete_free_toggle.down.sql"


class Case(ImportCase):
    def plan(self, course, days=180, paise=49900):
        return self.w("cms_create_plan", course["id"], json.dumps({"validityDays": days, "pricePaise": paise, "onSale": True}))

    def order(self, student, course, plan):
        with self.connect() as c:
            c.execute("INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, product_title, validity_days, "
                      "amount_paise, currency, status, razorpay_order_id) VALUES (%s, 'course', %s, %s, 'Bundle', 180, 49900, "
                      "'INR', 'created', 'order_TEST0032' || left(gen_random_uuid()::text, 8))", (student[0], course["id"], plan["id"]))

    def fresh(self, course):
        return self.w("cms_admin_course", course["id"])

    def exists(self, table, id_):
        return self.row(f"SELECT count(*) FROM cms.{table} WHERE id = %s", id_)[0] == 1

    def as_0032(self, body):
        """0033 (D82) lifts these refusals; prove the 0032 rules themselves on a database unwound to 0032."""
        later = unwind(self.run_as_owner, "0032")
        try:
            body()
        finally:
            rewind(self.run_as_owner, later)


class CourseDeleteTests(Case):
    def test_a_mistake_course_goes_with_its_plans_and_links_but_its_content_stays(self):
        course, subject, _ = self.outline()
        self.plan(course)
        m = self.mock(courses=[course])
        out = self.w("cms_delete_course", course["id"], self.fresh(course)["version"])
        self.assertEqual((out["deleted"], out["storageKeys"]), (True, []))
        self.assertFalse(self.exists("courses", course["id"]))
        self.assertEqual(self.row("SELECT count(*) FROM cms.price_plans WHERE course_id = %s", course["id"])[0], 0)
        self.assertTrue(self.exists("subjects", subject["id"]))
        self.assertTrue(self.exists("mock_tests", m["id"]))
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE action = 'delete' AND target = 'course' AND target_id = %s",
                                  course["id"])[0], 1)

    def test_orders_students_reviews_or_free_refuse_and_change_nothing(self):
        self.as_0032(self._test_orders_students_reviews_or_free_refuse_and_change_nothing)

    def _test_orders_students_reviews_or_free_refuse_and_change_nothing(self):
        s = self.login()
        cases = []
        c1 = self.course("Ordered")
        self.order(s, c1, self.plan(c1))
        cases.append((c1, "HAS_ORDERS"))
        c2 = self.course("Granted")
        self.grant(s, c2)
        cases.append((c2, "HAS_STUDENTS"))
        c3 = self.course("Revoked")
        self.grant(s, c3)
        with self.connect() as c:
            c.execute("UPDATE cms.entitlements SET revoked_at = now() WHERE course_id = %s", (c3["id"],))
        cases.append((c3, "HAS_STUDENTS"))
        c4 = self.course("Reviewed")
        with self.connect() as c:
            c.execute("INSERT INTO cms.reviews (course_id, user_id, rating) VALUES (%s, %s, 5)", (c4["id"], s[0]))
        cases.append((c4, "HAS_REVIEWS"))
        c5 = self.free_course()
        cases.append((c5, "FREE_COURSE"))
        for course, code in cases:
            before = self.row("SELECT count(*) FROM cms.audit")
            self.assertEqual(self.err("cms_delete_course", course["id"], self.fresh(course)["version"]), ("PSU09", code))
            self.assertTrue(self.exists("courses", course["id"]), code)
            self.assertEqual(self.row("SELECT count(*) FROM cms.audit"), before)

    def test_a_stale_version_is_a_conflict(self):
        course = self.course("Stale")
        self.assertEqual(self.err("cms_delete_course", course["id"], course["version"] + 7), ("PSU09", "CONFLICT"))
        self.assertTrue(self.exists("courses", course["id"]))


class PlanAndMockDeleteTests(Case):
    def test_a_plan_without_orders_goes_and_one_with_an_order_is_refused(self):
        course = self.course("Plans")
        unused, used = self.plan(course, 180), self.plan(course, 365, 499900)
        self.order(self.login(), course, used)
        self.assertTrue(self.w("cms_delete_plan", unused["id"], unused["version"])["deleted"])
        self.assertFalse(self.exists("price_plans", unused["id"]))
        self.assertEqual(self.err("cms_delete_plan", used["id"], used["version"]), ("PSU09", "HAS_ORDERS"))
        self.assertTrue(self.exists("price_plans", used["id"]))

    def test_an_unused_mock_goes_with_its_questions_and_links(self):
        course = self.course("Mocks")
        m = self.mock(n_questions=3, publish=False, courses=[course])
        self.assertTrue(self.w("cms_delete_mock", m["id"], m["version"])["deleted"])
        self.assertEqual(self.row("SELECT (SELECT count(*) FROM cms.mock_tests WHERE id = %s), (SELECT count(*) FROM cms.mock_questions "
                                  "WHERE mock_id = %s), (SELECT count(*) FROM cms.course_mocks WHERE mock_id = %s)", m["id"], m["id"], m["id"]),
                         (0, 0, 0))
        self.assertTrue(self.exists("courses", course["id"]))

    def test_a_mock_a_student_took_or_holds_is_refused_and_attempts_are_kept(self):
        self.as_0032(self._test_a_mock_a_student_took_or_holds_is_refused_and_attempts_are_kept)

    def _test_a_mock_a_student_took_or_holds_is_refused_and_attempts_are_kept(self):
        taken = self.mock()
        s = self.login()
        self.grant_mock(s, taken)
        self.api(s, "mock_start", p_mock=taken["id"])
        taken = self.w("cms_admin_mock", taken["id"])
        self.assertEqual(self.err("cms_delete_mock", taken["id"], taken["version"]), ("PSU09", "HAS_ATTEMPTS"))
        self.assertEqual(self.row("SELECT count(*) FROM cms.mock_attempts WHERE mock_id = %s", taken["id"])[0], 1)
        held = self.mock()
        self.grant_mock(self.login(), held)
        held = self.w("cms_admin_mock", held["id"])
        self.assertEqual(self.err("cms_delete_mock", held["id"], held["version"]), ("PSU09", "HAS_STUDENTS"))
        self.assertTrue(self.exists("mock_tests", held["id"]))


class FreeSwitchTests(Case):
    def test_free_archives_live_plans_and_grants_every_registered_student_once(self):
        a, b, gone = self.login(), self.login(), self.login()
        course = self.course("Switch", publish=True)
        p = self.plan(course)
        self.grant(gone, course)
        with self.connect() as c:
            c.execute("UPDATE cms.entitlements SET revoked_at = now() WHERE user_id = %s AND course_id = %s", (gone[0], course["id"]))
        out = self.w("cms_set_course_free", course["id"], self.fresh(course)["version"], True)
        self.assertEqual((out["free"], out["plansArchived"]), (True, 1))
        self.assertGreaterEqual(out["granted"], 2)
        self.assertEqual(self.held(a, course), ("free-registered", None, None))
        self.assertEqual(self.held(b, course)[0], "free-registered")
        self.assertIsNotNone(self.held(gone, course)[2])                                   # a revoked row is never re-granted
        self.assertIsNotNone(self.row("SELECT archived_at FROM cms.price_plans WHERE id = %s", p["id"])[0])
        self.assertTrue(self.fresh(course)["freeForRegistered"])
        self.assertEqual(self.held(self.login(), course)[0], "free-registered")           # new signups follow the flag
        self.assertEqual(self.err("cms_create_plan", course["id"], json.dumps({"validityDays": 30, "pricePaise": 100, "onSale": True}))[1],
                         "FREE_COURSE_NO_PLAN")

    def test_paid_keeps_existing_free_access_and_stops_new_grants(self):
        early = self.login()
        course = self.course("Back to paid", publish=True)
        self.w("cms_set_course_free", course["id"], self.fresh(course)["version"], True)
        out = self.w("cms_set_course_free", course["id"], self.fresh(course)["version"], False)
        self.assertEqual(out["free"], False)
        self.assertFalse(self.fresh(course)["freeForRegistered"])
        self.assertEqual(self.held(early, course)[0], "free-registered")
        self.assertIsNone(self.held(self.login(), course))
        self.assertTrue(self.plan(course)["id"])                                           # Paid: plans can be added again

    def test_invalid_or_stale_input_changes_nothing(self):
        course = self.course("Invalid")
        self.assertEqual(self.err("cms_set_course_free", course["id"], self.fresh(course)["version"], None), ("PSU09", "INVALID_FREE"))
        self.assertEqual(self.err("cms_set_course_free", course["id"], 999, True), ("PSU09", "CONFLICT"))
        self.assertFalse(self.fresh(course)["freeForRegistered"])


class NodeAndPrivilegeTests(Case):
    def test_a_chapter_with_practice_mcqs_is_in_use_not_a_raw_fk_error(self):
        _, subject, chapter = self.outline()
        self.practice(chapter)
        self.assertEqual(self.err("cms_delete_node", "chapter", chapter["id"]), ("PSU09", "IN_USE"))
        empty = self.chapter(subject, "Empty")
        self.assertTrue(self.w("cms_delete_node", "chapter", empty["id"])["deleted"])

    def test_only_the_owner_and_only_through_psu_worker(self):
        course, student = self.course("Gate"), self.login()
        for fn, args in [("cms_delete_course", (course["id"], 1)), ("cms_delete_plan", (course["id"], 1)),
                         ("cms_delete_mock", (course["id"], 1)), ("cms_set_course_free", (course["id"], 1, True))]:
            self.assertEqual(self.err(fn, *args, who=student)[0], "42501", fn)
        for sig in ["cms_delete_course(uuid, uuid, uuid, uuid, bigint)", "cms_delete_plan(uuid, uuid, uuid, uuid, bigint)",
                    "cms_delete_mock(uuid, uuid, uuid, uuid, bigint)", "cms_set_course_free(uuid, uuid, uuid, uuid, bigint, boolean)"]:
            fn = f"app_private.{sig}"
            self.assertEqual(self.row("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE'), has_function_privilege('authenticated', %s, "
                                      "'EXECUTE'), has_function_privilege('anonymous', %s, 'EXECUTE')", fn, fn, fn), (True, False, False), sig)


class RollbackTests(Case):
    def test_down_restores_the_0008_bodies_then_up_reapplies(self):
        _, _, chapter = self.outline()
        self.practice(chapter)
        course = self.course("Rollback")
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_delete_course(uuid, uuid, uuid, uuid, bigint)')")[0])
        self.assertNotIn("freeForRegistered", self.fresh(course))
        self.assertEqual(self.err("cms_delete_node", "chapter", chapter["id"])[0], "23001")   # the pre-0032 raw FK error (ON DELETE RESTRICT)
        self.run_as_owner(UP)
        self.assertFalse(self.fresh(course)["freeForRegistered"])
        self.assertEqual(self.err("cms_delete_node", "chapter", chapter["id"]), ("PSU09", "IN_USE"))
        self.assertTrue(self.w("cms_delete_course", course["id"], self.fresh(course)["version"])["deleted"])


if __name__ == "__main__":
    unittest.main()
