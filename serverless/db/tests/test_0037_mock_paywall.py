"""SQL tests for migration 0037 — a priced Mock Test is locked to everyone who has not paid (DECISIONS.md D91).

Proves the production bypass is closed: a published ₹99 test linked to a Free course (the AAI bundle shape, where every
student holds a 'free-registered' grant), placed under a Free subject and chapter, and even flagged Free, refuses
mock_start (42501) for a non-paying student and shows them nothing of its questions; the student can still buy it
(not ALREADY_ENTITLED, not NOT_PURCHASABLE) and the verified webhook opens it; a paid or owner-granted course still
includes it; the owner marking it Free archives its price and opens it at once, a new price clears the Free flag and
locks it at once; the public lists never call a priced test Free nor show a Free course as including it; Practice MCQs
under an unpublished subject or chapter are refused; and the rollback restores the exact earlier bodies and grants.
"""
import unittest
from pathlib import Path

import psycopg

from test_0035_item_pricing import ItemCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0037_mock_paywall.sql"
DOWN = DB / "rollback" / "0037_mock_paywall.down.sql"
TOUCHED = ["cms_can_take_mock(uuid, uuid)", "mock_test_detail(uuid)", "cms_create_order(uuid, uuid, uuid, text, uuid)",
           "cms_public_item_prices()", "cms_public_mocks()", "cms_can_practice(uuid, uuid)",
           "cms_set_item_free(uuid, uuid, uuid, text, uuid, boolean)", "cms_create_mock_plan(uuid, uuid, uuid, uuid, jsonb)"]


class D91Case(ItemCase):
    def free_bundle(self):
        """The production shape: a published Free course; students signing up afterwards get a 'free-registered' grant."""
        c = self.course("AAI Finance Course Bundle", publish=True)
        with self.connect() as conn:
            conn.execute("UPDATE cms.courses SET free_for_registered = true WHERE id = %s", (c["id"],))
        return c

    def link(self, course, mock):
        with self.connect() as conn:
            conn.execute("INSERT INTO cms.course_mocks (course_id, mock_id) VALUES (%s, %s)", (course["id"], mock["id"]))

    def can_take(self, who, mock):
        return self.row("SELECT app_private.cms_can_take_mock(%s, %s)", who[0], mock["id"])[0]

    def refused(self, who, mock):
        return self.api_err(who, "mock_start", p_mock=mock["id"])[0] == "42501"

    def leaked_bypass(self):
        """₹99 test, Free bundle link, Free subject + chapter placement — every pre-0037 way in."""
        bundle = self.free_bundle()
        m, plan = self.priced_mock(price=9900)
        self.link(bundle, m)
        s = self.subject("Auditing")
        ch = self.chapter(s, "Audit basics")
        self.free("subject", s)
        self.free("chapter", ch)
        with self.connect() as conn:
            conn.execute("UPDATE cms.mock_tests SET subject_id = %s, chapter_id = %s WHERE id = %s", (s["id"], ch["id"], m["id"]))
        return bundle, m, plan


class MockLockTests(D91Case):
    def test_free_course_subject_and_chapter_never_open_a_priced_test(self):
        bundle, m, plan = self.leaked_bypass()
        st = self.login()
        self.assertEqual(self.row("SELECT source FROM cms.entitlements WHERE user_id = %s AND course_id = %s",
                                  st[0], bundle["id"])[0], "free-registered")
        self.assertFalse(self.can_take(st, m))
        self.assertTrue(self.refused(st, m))
        d = self.api(st, "mock_test_detail", p_mock=m["id"])
        self.assertFalse(d["access"])
        self.assertEqual(d["accessSource"], "none")
        self.assertNotIn("questions", d)                                          # no question or answer key before payment
        self.assertEqual(self.row("SELECT count(*) FROM cms.mock_attempts WHERE user_id = %s", st[0])[0], 0)
        self.assertFalse(self.row("SELECT app_private.cms_can_take_mock(NULL, %s)", m["id"])[0])   # logged out

    def test_the_free_flag_with_a_price_still_locks(self):
        m, _ = self.priced_mock()
        with self.connect() as conn:                                              # a row written before 0037's admin rule
            conn.execute("UPDATE cms.mock_tests SET free_for_registered = true WHERE id = %s", (m["id"],))
        self.assertTrue(self.refused(self.login(), m))
        self.assertNotIn({"kind": "mock", "id": m["id"]}, self.worker("cms_public_item_prices")["free"])
        pub = next(x for x in self.worker("cms_public_mocks")["mocks"] if x["id"] == m["id"])
        self.assertFalse(pub["free"])

    def test_off_sale_price_still_locks(self):
        bundle = self.free_bundle()
        m = self.mock()
        self.w("cms_create_mock_plan", m["id"], '{"validityDays": 30, "pricePaise": 9900, "onSale": false}')
        self.link(bundle, m)
        self.assertTrue(self.refused(self.login(), m))

    def test_free_course_student_can_buy_and_the_webhook_opens_it(self):
        _, m, plan = self.leaked_bypass()
        st = self.login()
        self.buy(st, plan, target="mock_test")
        self.assertTrue(self.can_take(st, m))
        self.assertEqual(self.api(st, "mock_start", p_mock=m["id"])["status"], "running")
        self.assertTrue(self.refused(self.login(), m))                           # one buyer opens it for nobody else

    def test_a_paid_or_owner_granted_course_still_includes_it(self):
        course, cplan = self.priced_course()
        m, plan = self.priced_mock()
        self.link(course, m)
        buyer, granted, other = self.login(), self.login(), self.login()
        self.buy(buyer, cplan, target="course")
        self.grant(granted, course)
        self.assertTrue(self.can_take(buyer, m) and self.can_take(granted, m))
        self.assertFalse(self.can_take(other, m))
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=buyer), ("PSU09", "ALREADY_ENTITLED"))

    def test_an_unpriced_test_in_the_free_course_stays_open(self):
        bundle = self.free_bundle()
        m = self.mock()
        self.link(bundle, m)
        st = self.login()
        self.assertTrue(self.can_take(st, m))                                     # D76/D88-6 by design: no price, Free course opens it

    def test_owner_toggle_free_opens_at_once_and_a_new_price_locks_at_once(self):
        _, m, plan = self.leaked_bypass()
        st = self.login()
        self.assertTrue(self.refused(st, m))
        self.free("mock", m)
        self.assertIsNotNone(self.row("SELECT archived_at FROM cms.mock_price_plans WHERE id = %s", plan["id"])[0])
        self.assertTrue(self.can_take(st, m))
        self.assertIn({"kind": "mock", "id": m["id"]}, self.worker("cms_public_item_prices")["free"])
        self.w("cms_create_mock_plan", m["id"], '{"validityDays": 30, "pricePaise": 9900, "onSale": true}')
        self.assertFalse(self.row("SELECT free_for_registered FROM cms.mock_tests WHERE id = %s", m["id"])[0])
        self.assertFalse(self.can_take(st, m))

    def test_public_list_does_not_show_a_free_course_as_including_a_priced_test(self):
        bundle, m, _ = self.leaked_bypass()
        pub = next(x for x in self.worker("cms_public_mocks")["mocks"] if x["id"] == m["id"])
        self.assertEqual(pub["courses"], [])
        self.assertEqual([p["pricePaise"] for p in pub["plans"]], [9900])
        free_m = self.mock()
        self.link(bundle, free_m)
        pub2 = next(x for x in self.worker("cms_public_mocks")["mocks"] if x["id"] == free_m["id"])
        self.assertEqual([c["id"] for c in pub2["courses"]], [bundle["id"]])

    def test_owner_always_previews(self):
        _, m, _ = self.leaked_bypass()
        self.assertTrue(self.can_take(self.owner, m))


class PracticePublishTests(D91Case):
    def test_practice_under_an_unpublished_subject_or_chapter_is_refused(self):
        course = self.course(publish=True)
        s = self.subject("Costing")
        ch = self.chapter(s, "Marginal costing")
        self.w("cms_link_subject", course["id"], s["id"])
        st = self.login()
        self.grant(st, course)
        self.assertTrue(self.row("SELECT app_private.cms_can_practice(%s, %s)", st[0], ch["id"])[0])
        for kind, node in (("chapter", ch), ("subject", s)):
            with self.subTest(kind=kind):
                self.w("cms_set_node_published", kind, node["id"], False)
                self.assertEqual(self.api_err(st, "practice_questions", p_chapter=ch["id"])[0], "42501")
                self.assertTrue(self.row("SELECT app_private.cms_can_practice(%s, %s)", self.owner[0], ch["id"])[0])
                self.w("cms_set_node_published", kind, node["id"], True)


class Rollback0037Tests(D91Case):                                                 # own database
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def defs(self):
        return self.row("SELECT array_agg(pg_get_functiondef(p.oid)::text || coalesce(p.proacl::text, '') ORDER BY p.oid) "
                        "FROM pg_proc p WHERE p.oid = ANY(%s::regprocedure[])", [f"app_private.{f}" for f in TOUCHED])[0]

    def test_down_restores_earlier_bodies_and_grants_then_up_relocks(self):
        _, m, _ = self.leaked_bypass()
        st = self.login()
        self.assertFalse(self.can_take(st, m))
        self.run_as_owner(DOWN)
        before = self.defs()
        self.assertEqual(self.row("SELECT to_regprocedure('app_private.cms_mock_paid(uuid)'), "
                                  "to_regprocedure('app_private.cms_mock_via_course(uuid, uuid)')"), (None, None))
        self.assertTrue(self.can_take(st, m))                                     # the 0036 behaviour (the bug) is back
        self.run_as_owner(UP)
        self.assertFalse(self.can_take(st, m))
        self.run_as_owner(DOWN)
        self.assertEqual(self.defs(), before)                                     # bodies and grants byte-identical
        self.run_as_owner(UP)
        self.assertFalse(self.can_take(st, m))


if __name__ == "__main__":
    unittest.main()
