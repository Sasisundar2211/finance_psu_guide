"""SQL tests for migration 0033 — owner full delete (DECISIONS.md D82).

Proves: a Free course held by every student, a course with paid students, orders and reviews is deleted in one call with
its entitlements, reviews, plans and links, while its subjects, mock tests, every order row (ids and snapshot unchanged) and
the audit history stay, and the audit row lists each removed paid entitlement and every kept order; a mock with attempts
(one still running), students and an order goes with its attempts, entitlements, questions, plans and links, and the
student's running attempt then answers cleanly (access_denied, not a crash); a checkout paid after its product was deleted
is recorded (verified) but grants nothing and logs one 'product_deleted' anomaly, and a retry is a duplicate; the owner
records carry deleteImpact counts; only the owner; rollback refuses while an order points at a deleted product, otherwise
restores the foreign keys and the 0032 refusals, then re-applies.
"""
import json
import unittest
from pathlib import Path

import psycopg

from test_0030_mock_import import ImportCase

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0033_owner_full_delete.sql"
DOWN = DB / "rollback" / "0033_owner_full_delete.down.sql"


class Case(ImportCase):
    def count(self, sql, *args):
        return self.row(sql, *args)[0]

    def fresh(self, course):
        return self.w("cms_admin_course", course["id"])

    def audit(self, target, id_):
        return self.row("SELECT details FROM cms.audit WHERE action = 'delete' AND target = %s AND target_id = %s", target, id_)[0]

    def paid(self, student, target, plan):
        o = self.order(student, target, plan)
        rzp = self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", o["orderId"])[0]
        self.assertEqual(self.captured(rzp, self.rzp("pay"), o["amountPaise"]), "granted")
        return o["orderId"]

    def order_snapshot(self, order_id):
        return self.row("SELECT status, course_id, course_plan_id, mock_id, mock_plan_id, product_title, amount_paise, "
                        "razorpay_payment_id FROM cms.orders WHERE id = %s", order_id)


class CourseDeleteTests(Case):
    def test_a_free_course_every_student_holds_is_deleted_and_its_content_stays(self):
        a, b = self.login(), self.login()
        course, subject, _ = self.outline()
        self.w("cms_set_course_free", course["id"], self.fresh(course)["version"], True)
        m = self.mock(courses=[course])
        impact = self.fresh(course)["deleteImpact"]
        self.assertGreaterEqual(impact["students"], 2)
        out = self.w("cms_delete_course", course["id"], self.fresh(course)["version"])
        self.assertTrue(out["deleted"])
        self.assertEqual(self.count("SELECT count(*) FROM cms.courses WHERE id = %s", course["id"]), 0)
        self.assertEqual(self.count("SELECT count(*) FROM cms.entitlements WHERE course_id = %s", course["id"]), 0)
        self.assertEqual(self.count("SELECT count(*) FROM cms.subjects WHERE id = %s", subject["id"]), 1)
        self.assertEqual(self.count("SELECT count(*) FROM cms.mock_tests WHERE id = %s", m["id"]), 1)
        self.assertTrue(self.audit("course", course["id"])["free"])

    def test_paid_students_orders_and_reviews_go_but_every_order_row_is_kept_and_recorded(self):
        course, plan = self.priced_course()
        buyer, reviewer = self.login(), self.login()
        order_id = self.paid(buyer, "course", plan)
        open_order = self.order(self.login(), "course", plan)["orderId"]
        self.grant(reviewer, course)
        with self.connect() as c:
            c.execute("INSERT INTO cms.reviews (course_id, user_id, rating) VALUES (%s, %s, 4)", (course["id"], reviewer[0]))
        impact = self.fresh(course)["deleteImpact"]
        self.assertEqual((impact["students"], impact["paidStudents"], impact["reviews"]), (2, 1, 1))
        before = {o: self.order_snapshot(o) for o in (order_id, open_order)}
        out = self.w("cms_delete_course", course["id"], self.fresh(course)["version"])
        self.assertEqual((out["entitlementsRemoved"], out["paidRemoved"], out["ordersKept"]), (2, 1, 2))
        for o, snap in before.items():
            self.assertEqual(self.order_snapshot(o), snap)                    # ids and snapshot untouched
        self.assertEqual(self.count("SELECT count(*) FROM cms.price_plans WHERE course_id = %s", course["id"]), 0)
        self.assertEqual(self.count("SELECT count(*) FROM cms.reviews WHERE course_id = %s", course["id"]), 0)
        rec = self.audit("course", course["id"])
        self.assertEqual([p["user"] for p in rec["paidEntitlements"]], [str(buyer[0])])
        self.assertEqual(rec["paidEntitlements"][0]["order"], str(order_id))
        self.assertEqual(sorted(rec["ordersKept"]), sorted([str(order_id), str(open_order)]))
        self.assertEqual(rec["reviewsRemoved"], 1)

    def test_a_late_payment_for_a_deleted_course_is_recorded_flagged_and_grants_nothing(self):
        course, plan = self.priced_course()
        s = self.login()
        o = self.order(s, "course", plan)
        rzp = self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", o["orderId"])[0]
        self.w("cms_delete_course", course["id"], self.fresh(course)["version"])
        pay = self.rzp("pay")
        self.assertEqual(self.captured(rzp, pay, o["amountPaise"]), "anomaly")
        self.assertEqual(self.order_snapshot(o["orderId"])[0], "verified")    # the money is on record
        self.assertEqual(self.count("SELECT count(*) FROM cms.entitlements WHERE user_id = %s", s[0]), 0)
        self.assertEqual(self.count("SELECT count(*) FROM cms.payment_anomalies WHERE order_id = %s AND kind = 'product_deleted'",
                                    o["orderId"]), 1)
        self.assertEqual(self.captured(rzp, pay, o["amountPaise"]), "duplicate")  # webhook retry: nothing new
        self.assertEqual(self.count("SELECT count(*) FROM cms.payment_anomalies WHERE order_id = %s", o["orderId"]), 1)

    def test_a_stale_version_is_a_conflict_and_changes_nothing(self):
        course = self.course("Stale")
        self.assertEqual(self.err("cms_delete_course", course["id"], course["version"] + 7), ("PSU09", "CONFLICT"))
        self.assertEqual(self.count("SELECT count(*) FROM cms.courses WHERE id = %s", course["id"]), 1)


class MockDeleteTests(Case):
    def test_a_mock_with_attempts_students_and_an_order_goes_completely(self):
        m, plan = self.priced_mock()
        course = self.course("Linked")
        with self.connect() as c:
            c.execute("INSERT INTO cms.course_mocks (course_id, mock_id) VALUES (%s, %s)", (course["id"], m["id"]))
        buyer, taker = self.login(), self.login()
        order_id = self.paid(buyer, "mock_test", plan)
        self.grant_mock(taker, m)
        done = self.api(taker, "mock_start", p_mock=m["id"])
        self.api(taker, "mock_submit", p_attempt=done["attemptId"], p_seq=1, p_answers=json.dumps({}))
        running = self.api(buyer, "mock_start", p_mock=m["id"])
        adm = self.w("cms_admin_mock", m["id"])
        self.assertEqual((adm["deleteImpact"]["attempts"], adm["deleteImpact"]["inProgress"], adm["deleteImpact"]["paidStudents"]), (2, 1, 1))
        snap = self.order_snapshot(order_id)
        out = self.w("cms_delete_mock", m["id"], adm["version"])
        self.assertEqual((out["attemptsRemoved"], out["entitlementsRemoved"], out["paidRemoved"], out["ordersKept"]), (2, 2, 1, 1))
        for table in ("mock_tests WHERE id", "mock_attempts WHERE mock_id", "mock_entitlements WHERE mock_id",
                      "mock_questions WHERE mock_id", "mock_price_plans WHERE mock_id", "course_mocks WHERE mock_id"):
            self.assertEqual(self.count(f"SELECT count(*) FROM cms.{table} = %s", m["id"]), 0, table)
        self.assertEqual(self.count("SELECT count(*) FROM cms.courses WHERE id = %s", course["id"]), 1)
        self.assertEqual(self.order_snapshot(order_id), snap)
        rec = self.audit("mock", m["id"])
        self.assertEqual((rec["attemptsRemoved"], rec["attemptStudents"], rec["attemptsInProgress"]), (2, 2, 1))
        self.assertEqual(rec["ordersKept"], [str(order_id)])
        self.assertEqual(self.api_err(buyer, "mock_attempt", p_attempt=running["attemptId"])[0], "42501")   # clean refusal

    def test_a_late_payment_for_a_deleted_mock_is_flagged_not_granted(self):
        m, plan = self.priced_mock()
        s = self.login()
        o = self.order(s, "mock_test", plan)
        rzp = self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", o["orderId"])[0]
        self.w("cms_delete_mock", m["id"], self.w("cms_admin_mock", m["id"])["version"])
        self.assertEqual(self.captured(rzp, self.rzp("pay"), o["amountPaise"]), "anomaly")
        self.assertEqual(self.count("SELECT count(*) FROM cms.mock_entitlements WHERE user_id = %s", s[0]), 0)


class GateAndRollbackRefusalTests(Case):
    def test_only_the_owner(self):
        course, student = self.course("Gate"), self.login()
        self.assertEqual(self.err("cms_delete_course", course["id"], 1, who=student)[0], "42501")
        self.assertEqual(self.err("cms_delete_mock", course["id"], 1, who=student)[0], "42501")

    def test_down_refuses_over_a_kept_order_for_a_deleted_product(self):
        course, plan = self.priced_course()
        self.order(self.login(), "course", plan)
        self.w("cms_delete_course", course["id"], self.fresh(course)["version"])
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("0033 rollback refused", str(ctx.exception))
        self.assertIn("product_deleted", self.row("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                                                  "WHERE conname = 'payment_anomalies_kind_check'")[0])

class RollbackTests(Case):                                                    # own database: no order for a deleted product
    def test_down_restores_foreign_keys_and_0032_refusals_then_up_reapplies(self):
        self.run_as_owner(DOWN)
        self.assertEqual(self.count("SELECT count(*) FROM pg_constraint WHERE conrelid = 'cms.orders'::regclass AND contype = 'f' "
                                    "AND conname IN ('orders_course_id_fkey', 'orders_course_plan_id_fkey', 'orders_mock_id_fkey', "
                                    "'orders_mock_plan_id_fkey')"), 4)
        course = self.free_course()
        self.assertEqual(self.err("cms_delete_course", course["id"], self.fresh(course)["version"]), ("PSU09", "FREE_COURSE"))
        self.assertNotIn("deleteImpact", self.fresh(course))
        self.run_as_owner(UP)
        self.assertIn("deleteImpact", self.fresh(course))
        self.assertTrue(self.w("cms_delete_course", course["id"], self.fresh(course)["version"])["deleted"])


if __name__ == "__main__":
    unittest.main()
