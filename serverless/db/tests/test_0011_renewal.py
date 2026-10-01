"""SQL tests for migration 0011 — automatic entitlement renewal after a NEW verified purchase (P3-B).

REQ-PAY-01..03; client renewal requirement 2026-10-02 (DECISIONS.md D33). A renewal is an ordinary
order paid through the same verified webhook (D11.1) — never a recurring debit. New expiry =
max(current expiry, verification time) + purchased validity; a permanent entitlement is never
shortened (and is not sold again); a duplicate delivery extends exactly once; the audit row keeps
previous state, old expiry and new expiry next to the order and payment.
"""
import threading
import unittest
from pathlib import Path

import psycopg

from test_0010_orders_payments import PayCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0011_renewal.sql"
DOWN = DB / "rollback" / "0011_renewal.down.sql"


class RenewalCase(PayCase):
    def course_exp(self, s, c):
        """(expires_at, revoked) of the student's course entitlement."""
        return self.row("SELECT expires_at, revoked_at IS NOT NULL FROM cms.entitlements WHERE user_id=%s AND course_id=%s",
                        s[0], c["id"])

    def set_course_exp(self, s, c, sql_expr):
        with self.connect() as conn:
            conn.execute(f"UPDATE cms.entitlements SET expires_at = {sql_expr} WHERE user_id=%s AND course_id=%s", (s[0], c["id"]))

    def secs(self, sql_expr, *params):
        return float(self.row(f"SELECT extract(epoch FROM ({sql_expr}))", *params)[0])

    def buy(self, s, target, plan, payment, amount):
        o = self.order(s, target, plan)
        return o, self.captured(o["razorpayOrderId"], payment, amount)

    def last_order_audit(self, order_id):
        return self.row("SELECT details FROM cms.audit WHERE target='order' AND target_id=%s", order_id)[0]


class CourseRenewalTests(RenewalCase):
    def test_active_course_renewal_extends_from_the_current_expiry(self):
        c, plan = self.priced_course(price=49900, days=180)
        s = self.login()
        self.assertEqual(self.buy(s, "course", plan, "pay_A1", 49900)[1], "granted")
        old = self.course_exp(s, c)[0]
        o, out = self.buy(s, "course", plan, "pay_A2", 49900)   # renewal while still active is allowed
        self.assertEqual(out, "granted")
        new, revoked = self.course_exp(s, c)
        self.assertFalse(revoked)
        self.assertAlmostEqual(self.secs("%s::timestamptz - %s::timestamptz", new, old), 180 * 86400, delta=5,
                               msg="new expiry = old expiry + validity (never from 'now' while active)")
        self.assertEqual(self.row("SELECT order_id::text, source FROM cms.entitlements WHERE user_id=%s", s[0]),
                         (o["orderId"], "payment"))

    def test_expired_course_renewal_reactivates_from_verification_time(self):
        c, plan = self.priced_course(days=90)
        s = self.login()
        self.buy(s, "course", plan, "pay_E1", 49900)
        self.set_course_exp(s, c, "now() - interval '10 days'")
        self.assertEqual(self.api(s, "my_courses"), [], "expired: no access")
        self.assertEqual(self.buy(s, "course", plan, "pay_E2", 49900)[1], "granted")
        self.assertAlmostEqual(self.secs("%s::timestamptz - now()", self.course_exp(s, c)[0]), 90 * 86400, delta=5)
        self.assertEqual([x["id"] for x in self.api(s, "my_courses")], [c["id"]], "access returns automatically")

    def test_permanent_entitlement_is_not_sold_again_and_never_shortened(self):
        c, plan = self.priced_course(days=30)
        s = self.login()
        self.grant(s, c)   # owner grant, no end date
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))
        # An order already in flight when the permanent grant appeared: payment never shortens it.
        t = self.login()
        o = self.order(t, "course", plan)
        self.grant(t, c)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_PERM", 49900), "granted")
        self.assertEqual(self.course_exp(t, c), (None, False))
        d = self.last_order_audit(o["orderId"])
        self.assertEqual((d["previousState"], d["oldExpiresAt"], d["newExpiresAt"]), ("permanent", None, None))

    def test_duplicate_renewal_delivery_extends_exactly_once(self):
        c, plan = self.priced_course(days=60)
        s = self.login()
        self.buy(s, "course", plan, "pay_D1", 49900)
        o, out = self.buy(s, "course", plan, "pay_D2", 49900)
        self.assertEqual(out, "granted")
        after = self.course_exp(s, c)
        for _ in range(3):
            self.assertEqual(self.captured(o["razorpayOrderId"], "pay_D2", 49900), "duplicate")
        self.assertEqual(self.course_exp(s, c), after)

    def test_unverified_or_mismatched_renewal_does_not_extend(self):
        c, plan = self.priced_course(days=60)
        s = self.login()
        self.buy(s, "course", plan, "pay_U1", 49900)
        before = self.course_exp(s, c)
        o = self.order(s, "course", plan)   # created, never captured (= authorized/abandoned)
        self.assertEqual(self.course_exp(s, c), before)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_U2", 100), "mismatch")
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_U2", 49900, "USD"), "mismatch")
        self.assertEqual(self.captured("order_UNKNOWN_R", "pay_U3", 49900), "unknown_order")
        self.assertEqual(self.course_exp(s, c), before)

    def test_renewal_order_uses_the_current_owner_price(self):
        c, plan = self.priced_course(price=49900, days=30)
        s = self.login()
        self.buy(s, "course", plan, "pay_PR1", 49900)
        plan = self.w("cms_update_plan", plan["id"], plan["version"], '{"pricePaise": 59900}')
        o = self.order(s, "course", plan)
        self.assertEqual(o["amountPaise"], 59900)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_PR2", 49900), "mismatch", "old price is not accepted")
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_PR2", 59900), "granted")

    def test_audit_records_previous_state_and_old_and_new_expiry(self):
        c, plan = self.priced_course(days=30)
        s = self.login()
        o1, _ = self.buy(s, "course", plan, "pay_H1", 49900)
        d1 = self.last_order_audit(o1["orderId"])
        self.assertEqual((d1["previousState"], d1["oldExpiresAt"]), ("none", None))
        self.assertIsNotNone(d1["newExpiresAt"])
        o2, _ = self.buy(s, "course", plan, "pay_H2", 49900)
        d2 = self.last_order_audit(o2["orderId"])
        self.assertEqual(d2["previousState"], "active")
        self.assertEqual(self.secs("%s::timestamptz - %s::timestamptz", d2["oldExpiresAt"], d1["newExpiresAt"]), 0)
        self.assertAlmostEqual(self.secs("%s::timestamptz - %s::timestamptz", d2["newExpiresAt"], d2["oldExpiresAt"]),
                               30 * 86400, delta=1)
        self.assertEqual((d2["razorpayOrder"], d2["payment"]), (o2["razorpayOrderId"], "pay_H2"))
        self.set_course_exp(s, c, "now() - interval '1 day'")
        o3, _ = self.buy(s, "course", plan, "pay_H3", 49900)
        self.assertEqual(self.last_order_audit(o3["orderId"])["previousState"], "expired")
        self.w("cms_revoke_access", s[0], c["id"], "Chargeback")
        o4, _ = self.buy(s, "course", plan, "pay_H4", 49900)
        self.assertEqual(self.last_order_audit(o4["orderId"])["previousState"], "revoked")

    def test_parallel_renewals_each_extend_once_without_a_lost_update(self):
        c, plan = self.priced_course(days=10)
        s = self.login()
        self.buy(s, "course", plan, "pay_P0", 49900)
        start = self.course_exp(s, c)[0]
        orders = [self.order(s, "course", plan) for _ in range(3)]
        results, barrier = [], threading.Barrier(3)

        def go(o, i):
            barrier.wait()
            results.append(self.captured(o["razorpayOrderId"], f"pay_PX{i}", 49900))
        threads = [threading.Thread(target=go, args=(o, i)) for i, o in enumerate(orders)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(results, ["granted"] * 3)
        self.assertAlmostEqual(self.secs("%s::timestamptz - %s::timestamptz", self.course_exp(s, c)[0], start),
                               30 * 86400, delta=5)
        chain = sorted((self.last_order_audit(o["orderId"]) for o in orders), key=lambda d: d["oldExpiresAt"])
        for a, b in zip(chain, chain[1:]):
            self.assertEqual(self.secs("%s::timestamptz - %s::timestamptz", b["oldExpiresAt"], a["newExpiresAt"]), 0,
                             "each renewal starts exactly where the previous one ended")


class MyCoursesExpiryTests(RenewalCase):
    def test_my_courses_shows_the_renewed_expiry_and_null_for_permanent(self):
        c, plan = self.priced_course(days=30)
        p = self.course("Permanent course", publish=True)
        s = self.login()
        self.buy(s, "course", plan, "pay_MC1", 49900)
        self.grant(s, p)
        self.buy(s, "course", plan, "pay_MC2", 49900)
        mine = {x["id"]: x for x in self.api(s, "my_courses")}
        self.assertAlmostEqual(self.secs("%s::timestamptz - now()", mine[c["id"]]["expiresAt"]), 60 * 86400, delta=10)
        self.assertIsNone(mine[p["id"]]["expiresAt"])


class MockRenewalTests(RenewalCase):
    def test_finite_standalone_mock_can_be_repurchased_and_extends(self):
        m, plan = self.priced_mock(price=9900, days=30)
        s = self.login()
        self.assertEqual(self.buy(s, "mock_test", plan, "pay_MR1", 9900)[1], "granted")
        old = self.row("SELECT expires_at FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s", s[0], m["id"])[0]
        o, out = self.buy(s, "mock_test", plan, "pay_MR2", 9900)
        self.assertEqual(out, "granted")
        new = self.row("SELECT expires_at FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s", s[0], m["id"])[0]
        self.assertAlmostEqual(self.secs("%s::timestamptz - %s::timestamptz", new, old), 30 * 86400, delta=5)
        self.assertEqual(self.last_order_audit(o["orderId"])["previousState"], "active")

    def test_permanent_or_course_included_mock_is_not_sold_again(self):
        m, plan = self.priced_mock()
        s = self.login()
        self.grant_mock(s, m)   # no end date
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))
        c = self.course("Course with mock", publish=True)
        m = self.mock(courses=[c])
        plan = self.w("cms_create_mock_plan", m["id"], '{"validityDays": 30, "pricePaise": 9900, "onSale": true}')
        t = self.login()
        self.grant(t, c)
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=t), ("PSU09", "ALREADY_ENTITLED"))


class Rollback0011Tests(RenewalCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_restores_0010_behaviour_and_keeps_renewed_dates_then_up_again(self):
        c, plan = self.priced_course(days=30)
        s = self.login()
        self.buy(s, "course", plan, "pay_RB1", 49900)
        self.buy(s, "course", plan, "pay_RB2", 49900)
        kept = self.course_exp(s, c)
        self.run_as_owner(DOWN)
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))
        self.assertEqual(self.course_exp(s, c), kept)
        self.assertNotIn("expiresAt", self.api(s, "my_courses")[0])
        self.run_as_owner(UP)
        self.assertIn("expiresAt", self.api(s, "my_courses")[0])
        self.assertEqual(self.buy(s, "course", plan, "pay_RB3", 49900)[1], "granted")
        with self.connect() as conn:
            acl = conn.execute("SELECT has_function_privilege('psu_worker', %s::regprocedure, 'EXECUTE'), "
                               "has_function_privilege('authenticated', %s::regprocedure, 'EXECUTE')",
                               ("app_private.cms_payment_captured(text, text, bigint, text)",) * 2).fetchone()
        self.assertEqual(acl, (True, False), "grants survive CREATE OR REPLACE")


if __name__ == "__main__":
    unittest.main()
