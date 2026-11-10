"""SQL tests for migration 0027 — student payment history (C08.19), read-only.

Proves: a student sees only their OWN paid (verified) orders, newest first, with amount, item, validity and payment id but never
the Razorpay order id; unpaid, failed and abandoned orders are not listed; another student and a stale session get nothing;
reading grants nothing; a refund-revoked course still shows its payment (the financial record is kept); only signed-in students
can call it; rollback and re-apply.
"""
import unittest
from pathlib import Path

import psycopg

from test_0010_orders_payments import PayCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0027_my_payment_history.sql"
DOWN = DB / "rollback" / "0027_my_payment_history.down.sql"


class PaymentHistory(PayCase):
    def paid(self, student, price=49900, days=180, payment=None):
        course, plan = self.priced_course(price=price, days=days)
        o = self.order(student, "course", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], payment or self.rzp("pay"), price), "granted")
        return course, o

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_lists_only_own_paid_orders_newest_first(self):
        s, other = self.login(), self.login()
        c1, o1 = self.paid(s, price=49900, days=180, payment="pay_H0000000000001")
        c2, o2 = self.paid(s, price=19900, days=30, payment="pay_H0000000000002")
        self.paid(other)
        _, plan = self.priced_course()
        self.order(s, "course", plan)                                   # abandoned checkout: not a payment
        rows = self.api(s, "my_payments")
        self.assertEqual([r["orderId"] for r in rows], [o2["orderId"], o1["orderId"]])
        self.assertEqual({k: rows[1][k] for k in ("targetType", "targetId", "amountPaise", "currency", "validityDays", "paymentId")},
                         {"targetType": "course", "targetId": c1["id"], "amountPaise": 49900, "currency": "INR", "validityDays": 180,
                          "paymentId": "pay_H0000000000001"})
        self.assertTrue(rows[0]["paidAt"])
        for r in rows:
            self.assertNotIn("razorpayOrderId", r)
            self.assertNotIn(o1["razorpayOrderId"], str(r))
        self.assertEqual(len(self.api(other, "my_payments")), 1)

    def test_a_new_student_has_an_empty_history(self):
        self.assertEqual(self.api(self.login(), "my_payments"), [])

    def test_failed_and_unattached_orders_are_not_listed(self):
        s = self.login()
        _, plan = self.priced_course()
        o = self.order(s, "course", plan, attach=False)
        self.worker("cms_fail_order", *s, o["orderId"])
        _, plan2 = self.priced_course()
        self.order(s, "course", plan2, attach=False)
        self.assertEqual(self.api(s, "my_payments"), [])

    def test_reading_grants_nothing_and_a_revoked_course_keeps_its_payment(self):
        s = self.login()
        course, o = self.paid(s)
        before = self.row("SELECT count(*), count(revoked_at) FROM cms.entitlements")
        self.api(s, "my_payments")
        self.assertEqual(self.row("SELECT count(*), count(revoked_at) FROM cms.entitlements"), before)
        self.w("cms_revoke_access", s[0], course["id"], "Refund processed")
        self.assertEqual([r["orderId"] for r in self.api(s, "my_payments")], [o["orderId"]])

    def test_a_stale_session_is_refused(self):
        s = self.login()
        self.paid(s)
        with self.assertRaises(psycopg.Error) as ctx:
            self.api((s[0], s[1], "00000000-0000-4000-8000-000000000001"), "my_payments")
        self.assertEqual(ctx.exception.sqlstate, "PSU01")

    def test_only_signed_in_students_can_call_it(self):
        for fn in ("app_private.my_payments()", "public.my_payments()"):
            self.assertFalse(self.row("SELECT has_function_privilege('anonymous', %s, 'EXECUTE')", fn)[0], fn)
            self.assertFalse(self.row("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE')", fn)[0], fn)
            self.assertTrue(self.row("SELECT has_function_privilege('authenticated', %s, 'EXECUTE')", fn)[0], fn)
            self.assertIn("search_path=pg_catalog, pg_temp",
                          self.row("SELECT array_to_string(proconfig, ',') FROM pg_proc WHERE oid = %s::regprocedure", fn)[0], fn)

    def test_down_removes_both_and_up_reapplies(self):
        s = self.login()
        _, o = self.paid(s)
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('public.my_payments()')")[0])
        self.assertEqual(self.row("SELECT status FROM cms.orders WHERE id = %s", o["orderId"])[0], "verified")   # data untouched
        self.run_as_owner(UP)
        self.assertEqual([r["orderId"] for r in self.api(s, "my_payments")], [o["orderId"]])


if __name__ == "__main__":
    unittest.main()
