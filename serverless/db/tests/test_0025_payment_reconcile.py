"""SQL tests for migration 0025 — reconciliation lookups for captured payments no webhook delivered (DECISIONS.md D59).

Proves: a student sees only their OWN order, only while it awaits payment, 15 s to 7 days old, at most once per 30 s; another
student, a settled, failed or unattached order, and a stale session get nothing; the sweep lists only orders awaiting payment for 10
minutes to 7 days, least recently checked first, capped at 50, so old abandoned orders cannot starve a newer one; neither lookup grants; a reconciled grant goes through the unchanged cms_payment_captured exactly once; only the
Worker role can call them; rollback.
"""
import threading
import unittest
from pathlib import Path

import psycopg

from test_0010_orders_payments import PayCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0025_payment_reconcile.sql"
DOWN = DB / "rollback" / "0025_payment_reconcile.down.sql"


class Reconcile(PayCase):
    def backdate(self, where, interval, *params):
        # Test harness only: cms.orders is immutable by trigger (0010), so the clock is moved with triggers skipped for this
        # one statement. Production has no such path.
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL session_replication_role = replica")
            c.execute(f"UPDATE cms.orders SET created_at = now() - interval '{interval}' WHERE {where}", params)

    def age(self, order_id, interval):
        self.backdate("id = %s", interval, order_id)

    def own(self, who, order_id):
        return self.worker("cms_own_order_for_reconcile", *who, order_id)

    def sweep(self, n=50):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            return [r[0] for r in c.execute("SELECT app_private.cms_orders_to_reconcile(%s)", (n,)).fetchall()]

    def rzp_of(self, order_id):
        return self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", order_id)[0]

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def setUp(self):
        super().setUp()
        self.backdate("status = 'created'", "30 days")   # earlier tests share this database: keep their orders out of the sweep
        with self.connect() as c:
            c.execute("DELETE FROM cms.order_reconcile_checks")

    def test_the_student_sees_only_their_own_order_awaiting_payment_after_15_seconds(self):
        s, other = self.login(), self.login()
        _, plan = self.priced_course()
        o = self.order(s, "course", plan)
        self.assertIsNone(self.own(s, o["orderId"]))                      # too new
        self.age(o["orderId"], "20 seconds")
        self.assertEqual(self.own(s, o["orderId"]), self.rzp_of(o["orderId"]))
        self.assertIsNone(self.own(other, o["orderId"]))                  # another student's order
        self.assertIsNone(self.own(s, "00000000-0000-4000-8000-000000000009"))

    def test_a_student_can_check_an_order_at_most_once_per_30_seconds(self):
        s = self.login()
        _, plan = self.priced_course()
        o = self.order(s, "course", plan)
        self.age(o["orderId"], "1 minute")
        self.assertEqual(self.own(s, o["orderId"]), self.rzp_of(o["orderId"]))
        self.assertIsNone(self.own(s, o["orderId"]))                      # looping is refused
        with self.connect() as c:
            c.execute("UPDATE cms.order_reconcile_checks SET checked_at = now() - interval '31 seconds' WHERE order_id = %s", (o["orderId"],))
        self.assertEqual(self.own(s, o["orderId"]), self.rzp_of(o["orderId"]))
        self.age(o["orderId"], "8 days")
        with self.connect() as c:
            c.execute("DELETE FROM cms.order_reconcile_checks WHERE order_id = %s", (o["orderId"],))
        self.assertIsNone(self.own(s, o["orderId"]))                      # older than 7 days

    def test_abandoned_orders_cannot_starve_a_newer_one(self):
        s = self.login()
        ids = []
        for i in range(4):
            _, plan = self.priced_course()
            o = self.order(s, "course", plan)
            self.age(o["orderId"], f"{5 - i} hours")
            ids.append(self.rzp_of(o["orderId"]))
        self.assertEqual(self.sweep(2), ids[:2])
        self.assertEqual(self.sweep(2), ids[2:])                          # the next run reaches the newer ones
        self.assertEqual(self.sweep(2), ids[:2])                          # then rotates back

    def test_concurrent_student_checks_claim_the_order_only_once(self):
        s = self.login()
        _, plan = self.priced_course()
        o = self.order(s, "course", plan)
        self.age(o["orderId"], "1 minute")
        results, errors = [], []

        def check():
            try:
                results.append(self.own(s, o["orderId"]))
            except Exception as err:
                errors.append(err)

        with self.connect() as a:
            a.autocommit = False
            a.execute("SET LOCAL ROLE psu_worker")
            first = a.execute("SELECT app_private.cms_own_order_for_reconcile(%s, %s, %s, %s)",
                              (*s, o["orderId"])).fetchone()[0]
            a.execute("RESET ROLE")
            t = threading.Thread(target=check)
            t.start()
            try:
                for _ in range(100):
                    a.execute("SELECT pg_stat_clear_snapshot()")
                    waiting = a.execute("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
                                        "AND query LIKE %s", ("%cms_own_order_for_reconcile%",)).fetchone()[0]
                    if waiting:
                        break
                    threading.Event().wait(0.05)
            finally:
                a.commit()
                t.join(timeout=10)
        self.assertFalse(t.is_alive(), "the second check must finish after the first commits")
        self.assertEqual(errors, [])
        self.assertEqual(waiting, 1, "the second connection must contend for the same claim")
        self.assertEqual(first, self.rzp_of(o["orderId"]))
        self.assertEqual(results, [None])

    def test_settled_failed_and_unattached_orders_answer_nothing(self):
        s = self.login()
        _, plan = self.priced_course()
        unattached = self.order(s, "course", plan, attach=False)
        self.age(unattached["orderId"], "1 minute")
        self.assertIsNone(self.own(s, unattached["orderId"]))
        paid = self.order(s, "course", plan)
        self.age(paid["orderId"], "1 minute")
        self.assertEqual(self.captured(self.rzp_of(paid["orderId"]), "pay_R0000000000001", 49900), "granted")
        self.assertIsNone(self.own(s, paid["orderId"]))
        _, plan2 = self.priced_course()
        failed = self.worker("cms_create_order", *s, "course", plan2["id"])
        self.worker("cms_fail_order", *s, failed["orderId"])
        self.age(failed["orderId"], "1 minute")
        self.assertIsNone(self.own(s, failed["orderId"]))

    def test_a_stale_session_is_refused(self):
        s = self.login()
        _, plan = self.priced_course()
        o = self.order(s, "course", plan)
        self.age(o["orderId"], "1 minute")
        with self.assertRaises(psycopg.Error) as ctx:
            self.own((s[0], s[1], "00000000-0000-4000-8000-000000000001"), o["orderId"])
        self.assertEqual(ctx.exception.sqlstate, "PSU01")

    def test_the_sweep_window_is_10_minutes_to_7_days_oldest_first_and_capped(self):
        s = self.login()
        ids = {}
        for name, interval in [("new", "5 minutes"), ("a", "2 hours"), ("b", "1 hour"), ("old", "8 days")]:
            _, plan = self.priced_course()
            o = self.order(s, "course", plan)
            self.age(o["orderId"], interval)
            ids[name] = self.rzp_of(o["orderId"])
        self.assertEqual(self.sweep(), [ids["a"], ids["b"]])
        self.assertEqual(self.sweep(1), [ids["a"]])                       # both just checked: the older one again

    def test_the_sweep_caps_more_than_50_eligible_orders(self):
        s = self.login()
        ids = set()
        for _ in range(51):
            _, plan = self.priced_course()
            o = self.order(s, "course", plan)
            self.age(o["orderId"], "1 hour")
            ids.add(self.rzp_of(o["orderId"]))
        picked = self.sweep(10_000)
        self.assertEqual(len(picked), 50)
        self.assertEqual(len(set(picked)), 50)
        self.assertTrue(set(picked) < ids)

    def test_lookups_grant_nothing_and_the_reconciled_grant_is_exactly_once(self):
        s = self.login()
        course, plan = self.priced_course()
        o = self.order(s, "course", plan)
        self.age(o["orderId"], "1 hour")
        before = self.row("SELECT count(*) FROM cms.entitlements")[0]
        self.own(s, o["orderId"]); self.sweep()
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements")[0], before)
        rid = self.rzp_of(o["orderId"])
        self.assertEqual(self.captured(rid, "pay_R0000000000002", 49900), "granted")   # reconciler, then a late webhook:
        self.assertEqual(self.captured(rid, "pay_R0000000000002", 49900), "duplicate")
        self.assertEqual(self.captured(rid, "pay_R0000000000003", 49900), "anomaly")     # a second payment is never a second grant
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id = %s AND course_id = %s", s[0], course["id"])[0], 1)
        self.assertNotIn(rid, self.sweep())

    def test_only_the_worker_can_call_them(self):
        for role in ("anonymous", "authenticated"):
            for fn in ("cms_own_order_for_reconcile(uuid, uuid, uuid, uuid)", "cms_orders_to_reconcile(integer)"):
                self.assertFalse(self.row("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, f"app_private.{fn}")[0], (role, fn))

    def test_down_removes_both_and_up_reapplies(self):
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_orders_to_reconcile(integer)')")[0])
        self.assertIsNone(self.row("SELECT to_regclass('cms.order_reconcile_checks')")[0])
        self.run_as_owner(UP)
        self.assertEqual(self.sweep(), [])


if __name__ == "__main__":
    unittest.main()
