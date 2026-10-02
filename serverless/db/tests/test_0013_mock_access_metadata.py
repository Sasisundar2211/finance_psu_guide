"""SQL tests for migration 0013 — mock_test_detail exposes the student's own access source and end date (P3-B).

REQ-PAY-01..03, DECISIONS.md D33 (D33-9). The standalone-mock page needs to know, from the server, whether
the student's access is a FINITE standalone entitlement (renewable), a permanent one (never sold again),
course-derived (never sold standalone) or absent. Two keys are added and nothing else changes:
  accessSource    'course' | 'standalone' | 'none'  ('course' wins: create_order refuses those)
  accessExpiresAt the end date of THIS student's OWN entitlement to THIS mock — null when permanent,
                  course-derived, revoked or absent; the past end date when it has expired.
No ids (entitlement, order, payment), no other student's or other mock's data.
"""
import unittest
from pathlib import Path

import psycopg

from test_0011_renewal import RenewalCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0013_mock_access_metadata.sql"
DOWN = DB / "rollback" / "0013_mock_access_metadata.down.sql"
OLD_KEYS = {"id", "title", "description", "classification", "durationMinutes", "marksCorrect", "negativeMarks",
            "unansweredMarks", "maxAttempts", "resultVisibility", "solutionVisibility", "closeAt", "questionCount",
            "access", "attemptsUsed", "attempts"}


class MockAccessCase(RenewalCase):
    def detail(self, s, m):
        return self.api(s, "mock_test_detail", p_mock=m["id"])

    def meta(self, s, m):
        d = self.detail(s, m)
        return d["access"], d["accessSource"], d["accessExpiresAt"]

    def mock_exp(self, s, m):
        return self.row("SELECT expires_at FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s", s[0], m["id"])[0]

    def set_mock_exp(self, s, m, sql_expr):
        with self.connect() as conn:
            conn.execute(f"UPDATE cms.mock_entitlements SET expires_at = {sql_expr} WHERE user_id=%s AND mock_id=%s",
                         (s[0], m["id"]))


class AccessSourceTests(MockAccessCase):
    def test_no_entitlement_is_none_without_a_date(self):
        m, _ = self.priced_mock()
        s = self.login()
        self.assertEqual(self.meta(s, m), (False, "none", None))

    def test_finite_standalone_purchase_reports_its_own_end_date(self):
        m, plan = self.priced_mock(days=30)
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_MA1", 9900)
        access, source, exp = self.meta(s, m)
        self.assertEqual((access, source), (True, "standalone"))
        self.assertEqual(self.secs("%s::timestamptz - %s::timestamptz", exp, self.mock_exp(s, m)), 0)

    def test_renewal_moves_the_reported_end_date(self):
        m, plan = self.priced_mock(days=30)
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_MA2", 9900)
        first = self.meta(s, m)[2]
        self.buy(s, "mock_test", plan, "pay_MA3", 9900)
        self.assertAlmostEqual(self.secs("%s::timestamptz - %s::timestamptz", self.meta(s, m)[2], first), 30 * 86400, delta=1)

    def test_permanent_standalone_is_standalone_without_a_date(self):
        m, plan = self.priced_mock()
        s = self.login()
        self.grant_mock(s, m)   # owner grant, no end date
        self.assertEqual(self.meta(s, m), (True, "standalone", None))
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))

    def test_course_derived_access_is_course_without_a_date(self):
        c = self.course("Course with mock", publish=True)
        m = self.mock(courses=[c])
        s = self.login()
        self.grant(s, c)
        self.assertEqual(self.meta(s, m), (True, "course", None))

    def test_course_access_wins_over_a_finite_standalone_entitlement(self):
        c = self.course("Course with priced mock", publish=True)
        m = self.mock(courses=[c])
        plan = self.w("cms_create_mock_plan", m["id"], '{"validityDays": 30, "pricePaise": 9900, "onSale": true}')
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_MA4", 9900)
        self.grant(s, c)
        self.assertEqual(self.meta(s, m), (True, "course", None), "the server would refuse a standalone renewal here")
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=s), ("PSU09", "ALREADY_ENTITLED"))

    def test_expired_finite_standalone_reports_the_past_date_and_can_be_bought_again(self):
        m, plan = self.priced_mock(days=30)
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_MA5", 9900)
        self.set_mock_exp(s, m, "now() - interval '2 days'")
        access, source, exp = self.meta(s, m)
        self.assertEqual((access, source), (False, "none"))
        self.assertLess(self.secs("%s::timestamptz - now()", exp), 0)
        self.assertEqual(self.buy(s, "mock_test", plan, "pay_MA6", 9900)[1], "granted")
        self.assertEqual(self.meta(s, m)[:2], (True, "standalone"))

    def test_revoked_standalone_is_none_without_a_date(self):
        m, plan = self.priced_mock()
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_MA7", 9900)
        self.w("cms_revoke_mock_access", s[0], m["id"], "Refund")
        self.assertEqual(self.meta(s, m), (False, "none", None))

    def test_source_always_agrees_with_access(self):
        m, plan = self.priced_mock()
        c = self.course("Agreeing course", publish=True)
        linked = self.mock(courses=[c])
        s = self.login()
        for x in (m, linked):
            d = self.detail(s, x)
            self.assertEqual(d["access"], d["accessSource"] != "none")
        self.buy(s, "mock_test", plan, "pay_MA8", 9900)
        self.grant(s, c)
        for x in (m, linked):
            d = self.detail(s, x)
            self.assertEqual(d["access"], d["accessSource"] != "none")


class NoLeakTests(MockAccessCase):
    def test_only_two_keys_are_added_and_no_ids(self):
        m, plan = self.priced_mock()
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_NL1", 9900)
        d = self.detail(s, m)
        self.assertEqual(set(d) - OLD_KEYS, {"accessSource", "accessExpiresAt"})
        self.assertEqual(OLD_KEYS - set(d), set(), "every existing key is kept")
        text = str(d)
        with self.connect() as c:
            # mock_entitlements has no id of its own (PK user_id, mock_id); its order link and grantor must not show.
            secret = c.execute("SELECT id::text, razorpay_order_id, razorpay_payment_id FROM cms.orders WHERE user_id=%s "
                               "UNION ALL SELECT granted_by::text, reason, NULL FROM cms.mock_entitlements WHERE user_id=%s",
                               (s[0], s[0])).fetchall()
        for v in (x for r in secret for x in r if x):
            self.assertNotIn(v, text)

    def test_another_students_or_another_mocks_entitlement_is_not_reported(self):
        m, plan = self.priced_mock()
        other_mock, other_plan = self.priced_mock()
        s, t = self.login(), self.login()
        self.buy(t, "mock_test", plan, "pay_NL2", 9900)          # someone else owns m
        self.buy(s, "mock_test", other_plan, "pay_NL3", 9900)    # s owns a different mock
        self.assertEqual(self.meta(s, m), (False, "none", None))

    def test_unpublished_mock_still_refused(self):
        m, _ = self.priced_mock(publish=False)
        s = self.login()
        self.assertEqual(self.api_err(s, "mock_test_detail", p_mock=m["id"]), ("PSU04", "NOT_FOUND"))


class Contract0013Tests(MockAccessCase):
    def fn_contract(self):
        with self.connect() as c:
            return c.execute("""
                SELECT p.oid::regprocedure::text, pg_get_function_result(p.oid), p.prosecdef, p.provolatile::text, p.proconfig,
                       has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                       has_function_privilege('authenticated', p.oid, 'EXECUTE'), has_function_privilege('psu_worker', p.oid, 'EXECUTE')
                FROM pg_proc p WHERE p.oid = 'app_private.mock_test_detail(uuid)'::regprocedure""").fetchone()

    def test_signature_security_search_path_and_grants_are_unchanged(self):
        self.assertEqual(self.fn_contract(), ("app_private.mock_test_detail(uuid)", "jsonb", True, "s",
                                              ["search_path=pg_catalog, pg_temp"], False, False, True, False))

    def test_entitlement_tables_stay_closed_to_the_browser(self):
        s = self.login()
        for t in ("cms.mock_entitlements", "cms.entitlements"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                self.as_api(s[0], s[2], f"SELECT count(*) FROM {t}")

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_removes_the_keys_and_up_restores_them_with_the_same_contract(self):
        m, plan = self.priced_mock()
        s = self.login()
        self.buy(s, "mock_test", plan, "pay_RB13", 9900)
        before = self.fn_contract()
        self.run_as_owner(DOWN)
        d = self.detail(s, m)
        self.assertEqual(set(d), OLD_KEYS)
        self.assertTrue(d["access"])
        self.assertEqual(self.fn_contract(), before)
        self.run_as_owner(UP)
        self.assertEqual(self.meta(s, m)[:2], (True, "standalone"))
        self.assertEqual(self.fn_contract(), before)


if __name__ == "__main__":
    unittest.main()
