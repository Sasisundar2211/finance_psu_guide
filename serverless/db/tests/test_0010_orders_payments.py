"""SQL tests for migration 0010 — Razorpay test-mode orders and the verified-webhook grant (P3).

REQ-PAY-01..03, REQ-CMS-07; docs/API.md §2 + §10.2; DECISIONS.md D10, D11.1, D12, D18.4.
Same harness as test_0009: throwaway local PG 18, migrations applied by a non-superuser owner;
create/attach/fail are called as `psu_worker` WITH the student's (user, session, nonce) proof (the
create-order Worker); cms_payment_captured as `psu_worker` WITHOUT a proof (the webhook Worker,
after HMAC + event + status checks); my_order through the Data API emulation.
"""
import json
import threading
import unittest
from pathlib import Path

import psycopg

from test_0009_practice_mocks_blog import LearnCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0010_orders_payments.sql"
DOWN = DB / "rollback" / "0010_orders_payments.down.sql"


class PayCase(LearnCase):
    _n = 0

    def rzp(self, prefix="order"):
        PayCase._n += 1
        return f"{prefix}_T{PayCase._n:06d}"

    def priced_course(self, price=49900, days=180, publish=True):
        c = self.course(f"Paid course {self.rzp('c')}", publish=publish)
        plan = self.w("cms_create_plan", c["id"], json.dumps({"validityDays": days, "pricePaise": price, "onSale": True}))
        return c, plan

    def priced_mock(self, price=9900, days=30, publish=True):
        m = self.mock(publish=publish)
        plan = self.w("cms_create_mock_plan", m["id"], json.dumps({"validityDays": days, "pricePaise": price, "onSale": True}))
        return m, plan

    def order(self, student, target, plan, attach=True):
        o = self.worker("cms_create_order", *student, target, plan["id"])
        if attach:
            o = self.worker("cms_attach_razorpay_order", *student, o["orderId"], self.rzp())
        return o

    def captured(self, rzp_order, payment, amount, currency="INR"):
        return self.worker("cms_payment_captured", rzp_order, payment, amount, currency)

    def order_row(self, order_id):
        return self.row("SELECT status, razorpay_order_id, razorpay_payment_id, amount_paise, currency, verified_at IS NOT NULL "
                        "FROM cms.orders WHERE id=%s", order_id)

    def pay_err(self, fn, *args, who):
        with self.assertRaises(psycopg.Error) as ctx:
            self.worker(fn, *who, *args)
        return ctx.exception.sqlstate, ctx.exception.diag.message_primary


# =============================================================================================
# A. Order creation
# =============================================================================================
class CreateOrderTests(PayCase):
    def test_course_order_snapshots_the_authoritative_price(self):
        c, plan = self.priced_course(price=49900, days=180)
        s = self.login()
        o = self.worker("cms_create_order", *s, "course", plan["id"])
        self.assertEqual((o["targetType"], o["targetId"], o["amountPaise"], o["currency"], o["validityDays"], o["status"]),
                         ("course", c["id"], 49900, "INR", 180, "pending"))
        self.assertEqual(self.order_row(o["orderId"])[:5], ("pending", None, None, 49900, "INR"))
        o = self.worker("cms_attach_razorpay_order", *s, o["orderId"], "order_AAA1")
        self.assertEqual((o["status"], o["razorpayOrderId"]), ("created", "order_AAA1"))

    def test_standalone_mock_order(self):
        m, plan = self.priced_mock(price=9900, days=30)
        s = self.login()
        o = self.worker("cms_create_order", *s, "mock_test", plan["id"])
        self.assertEqual((o["targetType"], o["targetId"], o["amountPaise"], o["validityDays"]), ("mock_test", m["id"], 9900, 30))

    def test_product_must_exist_be_published_and_on_sale(self):
        s = self.login()
        self.assertEqual(self.pay_err("cms_create_order", "course", "00000000-0000-4000-8000-000000000000", who=s)[0], "PSU04")
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", "00000000-0000-4000-8000-000000000000", who=s)[0], "PSU04")
        _, draft_plan = self.priced_course(publish=False)
        self.assertEqual(self.pay_err("cms_create_order", "course", draft_plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))
        _, mock_draft_plan = self.priced_mock(publish=False)
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", mock_draft_plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))
        _, plan = self.priced_course()
        plan = self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"onSale": False}))
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))
        plan = self.w("cms_set_plan_archived", plan["id"], plan["version"], True)
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))
        # A plan id of the other product type is not found (no cross-type confusion).
        _, cplan = self.priced_course()
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", cplan["id"], who=s)[0], "PSU04")
        self.assertEqual(self.pay_err("cms_create_order", "bundle", cplan["id"], who=s)[0], "PSU09")

    def test_active_entitlement_refuses_a_second_purchase(self):
        c, plan = self.priced_course()
        s = self.login()
        self.grant(s, c)
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))
        m, mplan = self.priced_mock()
        t = self.login()
        self.grant_mock(t, m)
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", mplan["id"], who=t), ("PSU09", "ALREADY_ENTITLED"))

    def test_session_required_and_owner_proof_not_needed_but_current_session_is(self):
        _, plan = self.priced_course()
        s = self.login()
        u, s2 = s[0], self.make_session(s[0])
        self.assertEqual(self.claim(u, s2)[0], "ok")
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s)[0], "PSU01")
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=(None, None, None))[0], "28000")

    def test_order_snapshot_is_immutable_and_price_change_does_not_touch_it(self):
        c, plan = self.priced_course(price=49900)
        s = self.login()
        o = self.order(s, "course", plan)
        self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"pricePaise": 99900}))
        self.assertEqual(self.order_row(o["orderId"])[3], 49900)
        with self.connect() as conn:
            for change in ("amount_paise = 1", "currency = 'USD'", "user_id = gen_random_uuid()",
                           "course_id = NULL", "razorpay_order_id = 'order_other'", "validity_days = 9999"):
                with self.assertRaises(psycopg.Error, msg=change):
                    conn.execute(f"UPDATE cms.orders SET {change} WHERE id = %s", (o["orderId"],))

    def test_attach_once_by_the_owner_of_the_order_and_unique(self):
        _, plan = self.priced_course()
        s, t = self.login(), self.login()
        o = self.worker("cms_create_order", *s, "course", plan["id"])
        self.assertEqual(self.pay_err("cms_attach_razorpay_order", o["orderId"], "order_X1", who=t)[0], "42501")
        self.worker("cms_attach_razorpay_order", *s, o["orderId"], "order_X1")
        self.assertEqual(self.pay_err("cms_attach_razorpay_order", o["orderId"], "order_X2", who=s), ("PSU09", "CONFLICT"))
        o2 = self.worker("cms_create_order", *s, "course", plan["id"])
        self.assertEqual(self.pay_err("cms_attach_razorpay_order", o2["orderId"], "order_X1", who=s)[0], "23505")
        self.assertEqual(self.pay_err("cms_attach_razorpay_order", o2["orderId"], "bad id with spaces", who=s)[0], "23514")

    def test_razorpay_failure_marks_the_order_failed_and_it_can_never_be_paid(self):
        _, plan = self.priced_course()
        s = self.login()
        o = self.worker("cms_create_order", *s, "course", plan["id"])
        self.worker("cms_fail_order", *s, o["orderId"])
        self.assertEqual(self.order_row(o["orderId"])[0], "failed")
        self.assertEqual(self.pay_err("cms_attach_razorpay_order", o["orderId"], "order_late", who=s), ("PSU09", "CONFLICT"))

    def test_order_rate_limit_per_student(self):
        _, plan = self.priced_course()
        s = self.login()
        for _ in range(10):
            self.worker("cms_create_order", *s, "course", plan["id"])
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "TOO_MANY_ORDERS"))


# =============================================================================================
# B–E. Captured payment: validation, idempotency, access
# =============================================================================================
class CaptureTests(PayCase):
    def test_valid_course_payment_grants_one_course_entitlement(self):
        c, plan = self.priced_course(price=49900, days=180)
        s = self.login()
        self.assertEqual(self.api(s, "my_courses"), [], "no access before payment")
        o = self.order(s, "course", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_V1", 49900), "granted")
        self.assertEqual(self.order_row(o["orderId"]), ("verified", o["razorpayOrderId"], "pay_V1", 49900, "INR", True))
        e = self.row("SELECT source, order_id::text, expires_at > now() + interval '179 days', expires_at < now() + interval '181 days', "
                     "revoked_at IS NULL FROM cms.entitlements WHERE user_id=%s AND course_id=%s", s[0], c["id"])
        self.assertEqual(e, ("payment", o["orderId"], True, True, True))
        self.assertEqual([x["id"] for x in self.api(s, "my_courses")], [c["id"]], "visible to the student at once")
        self.assertEqual(self.api(s, "my_order", p_order=o["orderId"])["status"], "verified")

    def test_valid_mock_payment_grants_one_mock_entitlement(self):
        m, plan = self.priced_mock(price=9900, days=30)
        s = self.login()
        self.assertEqual(self.api_err(s, "mock_start", p_mock=m["id"])[0], "42501")
        o = self.order(s, "mock_test", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_M1", 9900), "granted")
        e = self.row("SELECT source, order_id::text FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s", s[0], m["id"])
        self.assertEqual(e, ("payment", o["orderId"]))
        self.assertEqual([x["id"] for x in self.api(s, "my_mock_tests")], [m["id"]])
        self.assertEqual(self.api(s, "mock_start", p_mock=m["id"])["status"], "running")

    def test_amount_and_currency_must_match_the_stored_order(self):
        c, plan = self.priced_course(price=49900)
        s = self.login()
        o = self.order(s, "course", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_W1", 49800), "mismatch")
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_W1", 49900, "USD"), "mismatch")
        self.assertEqual(self.order_row(o["orderId"])[0], "created")
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id=%s", s[0])[0], 0)

    def test_price_change_after_order_creation_does_not_change_the_expected_amount(self):
        c, plan = self.priced_course(price=49900)
        s = self.login()
        o = self.order(s, "course", plan)
        self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"pricePaise": 19900}))
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_P1", 19900), "mismatch")
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_P1", 49900), "granted")

    def test_unknown_pending_or_failed_order_grants_nothing(self):
        _, plan = self.priced_course()
        s = self.login()
        self.assertEqual(self.captured("order_NOPE", "pay_N1", 49900), "unknown_order")
        pending = self.worker("cms_create_order", *s, "course", plan["id"])
        self.assertEqual(self.captured(pending["orderId"], "pay_N2", 49900), "unknown_order", "an internal id is not a Razorpay id")
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id=%s", s[0])[0], 0)

    def test_duplicate_delivery_is_idempotent_and_writes_nothing(self):
        c, plan = self.priced_course()
        s = self.login()
        o = self.order(s, "course", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_D1", 49900), "granted")
        before = self.row("SELECT row_to_json(e)::text FROM cms.entitlements e WHERE user_id=%s", s[0])
        audits = self.row("SELECT count(*) FROM cms.audit")[0]
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_D1", 49900), "duplicate")
        self.assertEqual(self.row("SELECT row_to_json(e)::text FROM cms.entitlements e WHERE user_id=%s", s[0]), before)
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit")[0], audits)

    def test_conflicting_payment_id_is_recorded_and_grants_nothing_more(self):
        c, plan = self.priced_course()
        s = self.login()
        o = self.order(s, "course", plan)
        self.captured(o["razorpayOrderId"], "pay_C1", 49900)
        before = self.row("SELECT row_to_json(e)::text FROM cms.entitlements e WHERE user_id=%s", s[0])
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_C2", 49900), "anomaly")
        self.assertEqual(self.order_row(o["orderId"])[2], "pay_C1", "the settled payment is kept")
        self.assertEqual(self.row("SELECT row_to_json(e)::text FROM cms.entitlements e WHERE user_id=%s", s[0]), before)
        self.assertEqual(self.row("SELECT kind, payment_id, existing_payment_id FROM cms.payment_anomalies WHERE order_id=%s", o["orderId"]),
                         ("conflicting_payment", "pay_C2", "pay_C1"))

    def test_a_payment_id_already_used_on_another_order_grants_nothing(self):
        _, plan = self.priced_course()
        _, plan2 = self.priced_course()
        s = self.login()
        a, b = self.order(s, "course", plan), self.order(s, "course", plan2)
        self.assertEqual(self.captured(a["razorpayOrderId"], "pay_R1", 49900), "granted")
        self.assertEqual(self.captured(b["razorpayOrderId"], "pay_R1", 49900), "anomaly")
        self.assertEqual(self.order_row(b["orderId"])[0], "created")
        self.assertEqual(self.row("SELECT kind FROM cms.payment_anomalies WHERE order_id=%s", b["orderId"])[0], "payment_reused")

    def test_parallel_deliveries_grant_exactly_once(self):
        c, plan = self.priced_course()
        s = self.login()
        o = self.order(s, "course", plan)
        results, barrier = [], threading.Barrier(5)

        def go():
            barrier.wait()
            results.append(self.captured(o["razorpayOrderId"], "pay_PAR", 49900))
        threads = [threading.Thread(target=go) for _ in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results), ["duplicate"] * 4 + ["granted"])
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id=%s AND order_id=%s", s[0], o["orderId"])[0], 1)

    def test_capture_waits_for_the_order_lock_then_sees_the_settled_order(self):
        """Deterministic interleaving: another transaction holds the order row and verifies it while
        this delivery is waiting. The delivery must re-read the settled row: duplicate, one grant."""
        c, plan = self.priced_course()
        s = self.login()
        o = self.order(s, "course", plan)
        result = []
        with self.connect() as a:
            a.autocommit = False
            a.execute("SELECT 1 FROM cms.orders WHERE id = %s FOR UPDATE", (o["orderId"],))
            t = threading.Thread(target=lambda: result.append(self.captured(o["razorpayOrderId"], "pay_LCK", 49900)))
            t.start()
            for _ in range(100):  # wait until the delivery is blocked on the row lock
                waiting = self.row("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
                                   "AND query LIKE %s", "%cms_payment_captured%")[0]
                if waiting:
                    break
                threading.Event().wait(0.05)
            self.assertEqual(waiting, 1, "the delivery must block on the order row before deciding anything")
            a.execute("UPDATE cms.orders SET status='verified', razorpay_payment_id='pay_LCK', verified_at=now() WHERE id=%s",
                      (o["orderId"],))
            a.execute("SELECT app_private.cms_grant_payment(o) FROM cms.orders o WHERE id = %s", (o["orderId"],))
            a.commit()
        t.join()
        self.assertEqual(result, ["duplicate"])
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target='order' AND target_id=%s", o["orderId"])[0], 0,
                         "the waiting delivery wrote nothing")

    def test_repurchase_after_revocation_reactivates_with_a_fresh_validity(self):
        c, plan = self.priced_course(days=90)
        s = self.login()
        self.grant(s, c)
        self.w("cms_revoke_access", s[0], c["id"], "Refund processed")
        o = self.order(s, "course", plan)
        self.assertEqual(self.captured(o["razorpayOrderId"], "pay_RE1", 49900), "granted")
        self.assertEqual(self.row("SELECT source, revoked_at IS NULL, expires_at > now() + interval '89 days' FROM cms.entitlements "
                                  "WHERE user_id=%s AND course_id=%s", s[0], c["id"]), ("payment", True, True))

    def test_my_order_is_own_only(self):
        _, plan = self.priced_course()
        s, t = self.login(), self.login()
        o = self.order(s, "course", plan)
        self.assertEqual(self.api(s, "my_order", p_order=o["orderId"])["status"], "created")
        self.assertEqual(self.api_err(t, "my_order", p_order=o["orderId"])[0], "42501")


class PaymentPrivilegeTests(PayCase):
    def test_tables_and_functions_are_closed(self):
        owner = self.owner
        for t in ("orders", "payment_anomalies"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                self.as_api(owner[0], owner[2], f"SELECT * FROM cms.{t}")
            with self.connect() as c, c.transaction():
                c.execute("SET LOCAL ROLE psu_worker")
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    c.execute(f"SELECT * FROM cms.{t}")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):  # the grant is never reachable from a browser
            self.as_api(owner[0], owner[2], "SELECT app_private.cms_payment_captured('o', 'p', 1, 'INR')")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(owner[0], owner[2], "SELECT app_private.cms_create_order(NULL, NULL, NULL, 'course', NULL)")
        with self.connect() as c:
            rows = c.execute("""SELECT p.oid::regprocedure::text, p.proconfig, has_function_privilege('public', p.oid, 'EXECUTE')
                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE (n.nspname = 'app_private' AND p.proname ~ '^cms_(create_order|attach_razorpay_order|fail_order|payment_captured|order_json|orders_immutable|grant_payment)')
                   OR (n.nspname IN ('app_private','public') AND p.proname = 'my_order')""").fetchall()
        self.assertGreaterEqual(len(rows), 8)
        for name, config, public in rows:
            self.assertIn("search_path=pg_catalog, pg_temp", config or [], name)
            self.assertFalse(public, name)


class Rollback0010Tests(PayCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def present(self):
        with self.connect() as c:
            return c.execute("SELECT to_regclass('cms.orders') IS NOT NULL, to_regprocedure('public.my_order(uuid)') IS NOT NULL").fetchone()

    def test_down_then_up_on_a_fresh_apply(self):
        self.run_as_owner(DOWN)
        self.assertEqual(self.present(), (False, False))
        self.priced_course()   # 0008/0009 keep working
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN)
        self.run_as_owner(UP)
        self.assertEqual(self.present(), (True, True))


class Rollback0010RefusalTests(Rollback0010Tests):
    test_down_then_up_on_a_fresh_apply = None

    def test_down_refuses_once_an_order_exists(self):
        _, plan = self.priced_course()
        self.worker("cms_create_order", *self.login(), "course", plan["id"])
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("0010 data exists", str(ctx.exception))
        self.assertEqual(self.present(), (True, True))


if __name__ == "__main__":
    unittest.main()
