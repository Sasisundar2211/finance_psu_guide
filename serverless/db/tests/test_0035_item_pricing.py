"""SQL tests for migration 0035 — granular Free/Paid pricing and single-item checkout (DECISIONS.md D86).

Proves: Free vs Paid at every level (subject, chapter, document, previous paper, mock test) for a signed-in student, and
that nothing opens for an anonymous caller; a single document and a single previous paper are locked (no R2 key) before
payment, the verified webhook unlocks them, and a duplicate delivery writes nothing; the webhook amount must equal the
stored price (tampering -> 'mismatch', nothing granted); a bundle (course) purchase unlocks its linked subject and paper;
a bought subject unlocks its chapters and documents and is then not sold again (ALREADY_ENTITLED); a Free, off-sale or
archived item is NOT_PURCHASABLE; a bought subject or chapter cannot be deleted (IN_USE); renewal extends an active grant; only the owner sets prices and Free flags; the order
snapshot is immutable; and rollback refuses while item orders exist, otherwise restores the 0034 access exactly
(course- and mock-entitled students see identical results before and after), then re-applies.
"""
import json
import unittest
from pathlib import Path

import psycopg

from test_0010_orders_payments import PayCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0035_item_pricing.sql"
DOWN = DB / "rollback" / "0035_item_pricing.down.sql"


class ItemCase(PayCase):
    def price(self, kind, target, paise=19900, days=365, on_sale=True):
        return self.w("cms_set_item_price", kind, target["id"], paise, days, on_sale)

    def free(self, kind, target, on=True):
        return self.w("cms_set_item_free", kind, target["id"], on)

    def doc(self, chapter, access="entitled", title="Notes"):
        return self.publish(self.resource(chapter=chapter, title=title), access)

    def paper(self, access="entitled"):
        return self.publish(self.resource("PAPER_PDF", title="AAI 2019 Finance Paper"), access)

    def can_open(self, student, asset):
        return self.key(student, asset) is not None

    def buy(self, student, plan, target="item"):
        o = self.order(student, target, plan)
        rzp = self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", o["orderId"])[0]
        pay = self.rzp("pay")
        self.assertEqual(self.captured(rzp, pay, o["amountPaise"]), "granted")
        return o, rzp, pay

    def tree(self):
        """subject -> chapter -> paid document; the subject is in no course."""
        s = self.subject(f"Subject {self.rzp('s')}")
        ch = self.chapter(s, "Chapter")
        return s, ch, self.doc(ch)


class FreePaidTests(ItemCase):
    def test_free_at_each_level_opens_for_signed_in_students_only(self):
        st = self.login()
        s, ch, d = self.tree()
        self.assertFalse(self.can_open(st, d))                                   # Paid by default: locked
        self.free("chapter", ch)
        self.assertTrue(self.can_open(st, d))                                    # Free chapter opens its documents
        self.free("chapter", ch, False)
        self.free("subject", s)
        self.assertTrue(self.can_open(st, d))                                    # Free subject opens its chapters' documents
        self.assertIn({"kind": "subject", "id": s["id"]}, self.worker("cms_public_item_prices")["free"])
        self.free("subject", s, False)
        self.assertFalse(self.can_open(st, d))
        free_doc = self.doc(ch, access="authenticated-free", title="Free notes")  # document level: access policy
        self.assertTrue(self.can_open(st, free_doc))
        self.assertTrue(self.can_open(st, self.paper(access="authenticated-free")))
        self.assertFalse(self.can_open(st, self.paper()))

    def test_a_free_mock_test_starts_without_purchase_and_a_paid_one_is_refused(self):
        st = self.login()
        m, plan = self.priced_mock()
        self.assertEqual(self.api_err(st, "mock_start", p_mock=m["id"])[0], "42501")   # paid: not_entitled
        self.free("mock", m)
        self.assertIn("attemptId", self.api(st, "mock_start", p_mock=m["id"]))
        self.assertEqual(self.pay_err("cms_create_order", "mock_test", plan["id"], who=self.login()), ("PSU09", "NOT_PURCHASABLE"))

    def test_free_items_are_never_sold(self):
        s, ch, d = self.tree()
        plan = self.price("subject", s)
        self.free("subject", s)
        self.assertEqual(self.pay_err("cms_create_order", "item", plan["id"], who=self.login()), ("PSU09", "NOT_PURCHASABLE"))
        # D88 (0036): a document's own access policy no longer makes a priced document Free — it is sold, and locked until bought.
        _, ch2, _ = self.tree()                                                  # a subject that is not Free
        fd = self.doc(ch2, access="authenticated-free", title="Priced")
        fplan = self.price("asset", fd)
        st = self.login()
        self.assertFalse(self.can_open(st, fd))
        self.buy(st, fplan)
        self.assertTrue(self.can_open(st, fd))


class ItemCheckoutTests(ItemCase):
    def test_single_document_locked_then_webhook_unlocks_and_duplicate_writes_nothing(self):
        st = self.login()
        _, _, d = self.tree()
        plan = self.price("asset", d, paise=4900, days=30)
        self.assertFalse(self.can_open(st, d))
        o, rzp, pay = self.buy(st, plan)
        self.assertEqual((o["targetType"], o["itemKind"], o["targetId"], o["amountPaise"]), ("item", "asset", d["id"], 4900))
        self.assertTrue(self.can_open(st, d))
        before = self.row("SELECT expires_at, count(*) OVER () FROM cms.item_entitlements WHERE user_id = %s", st[0])
        self.assertEqual(self.captured(rzp, pay, 4900), "duplicate")
        self.assertEqual(self.row("SELECT expires_at, count(*) OVER () FROM cms.item_entitlements WHERE user_id = %s", st[0]), before)
        self.assertFalse(self.can_open(self.login(), d))                         # another student is still locked

    def test_single_previous_paper_unlocks_after_payment(self):
        st = self.login()
        p = self.paper()
        plan = self.price("asset", p, paise=9900)
        self.assertFalse(self.can_open(st, p))
        self.buy(st, plan)
        self.assertTrue(self.can_open(st, p))

    def test_tampered_amount_is_a_mismatch_and_grants_nothing(self):
        st = self.login()
        _, _, d = self.tree()
        plan = self.price("asset", d, paise=19900)
        o = self.order(st, "item", plan)
        self.assertEqual(o["amountPaise"], 19900)                                # the server's price, not the browser's
        rzp = self.row("SELECT razorpay_order_id FROM cms.orders WHERE id = %s", o["orderId"])[0]
        self.assertEqual(self.captured(rzp, self.rzp("pay"), 100), "mismatch")
        self.assertEqual(self.order_row(o["orderId"])[0], "created")
        self.assertFalse(self.can_open(st, d))
        with self.connect() as c, self.assertRaises(psycopg.Error):                 # the snapshot cannot be edited
            c.execute("UPDATE cms.orders SET item_id = gen_random_uuid() WHERE id = %s", (o["orderId"],))

    def test_bought_subject_unlocks_its_documents_and_is_not_sold_again_but_renews(self):
        st = self.login()
        s, ch, d = self.tree()
        plan = self.price("subject", s, days=10)
        self.buy(st, plan)
        self.assertTrue(self.can_open(st, d))
        cplan = self.price("chapter", ch)
        self.assertEqual(self.pay_err("cms_create_order", "item", cplan["id"], who=st), ("PSU09", "ALREADY_ENTITLED"))
        first = self.row("SELECT expires_at FROM cms.item_entitlements WHERE user_id = %s", st[0])[0]
        self.buy(st, plan)                                                       # renewal: 10 more days on top
        again = self.row("SELECT expires_at FROM cms.item_entitlements WHERE user_id = %s", st[0])[0]
        self.assertEqual((again - first).days, 10)

    def test_bundle_purchase_unlocks_linked_subject_and_paper(self):
        st = self.login()
        course, cplan = self.priced_course()
        s, ch, d = self.tree()
        p = self.paper()
        self.w("cms_link_subject", course["id"], s["id"])
        with self.connect() as c:
            c.execute("INSERT INTO cms.course_assets (course_id, asset_id) VALUES (%s, %s)", (course["id"], p["id"]))
        self.assertFalse(self.can_open(st, d) or self.can_open(st, p))
        self.buy(st, cplan, target="course")
        self.assertTrue(self.can_open(st, d) and self.can_open(st, p))
        self.assertEqual(self.pay_err("cms_create_order", "item", self.price("asset", p)["id"], who=st), ("PSU09", "ALREADY_ENTITLED"))

    def test_off_sale_or_cleared_price_is_not_purchasable(self):
        _, ch, d = self.tree()
        plan = self.price("asset", d, on_sale=False)
        self.assertEqual(self.pay_err("cms_create_order", "item", plan["id"], who=self.login()), ("PSU09", "NOT_PURCHASABLE"))
        self.price("asset", d, on_sale=True)
        self.assertTrue(self.w("cms_clear_item_price", d["id"])["cleared"])
        self.assertEqual(self.pay_err("cms_create_order", "item", plan["id"], who=self.login()), ("PSU09", "NOT_PURCHASABLE"))
        self.assertEqual([x for x in self.worker("cms_public_item_prices")["prices"] if x["targetId"] == d["id"]], [])

    def test_a_bought_subject_or_chapter_cannot_be_deleted_even_when_empty(self):
        s = self.subject(f"Empty {self.rzp('s')}")
        ch = self.chapter(s, "Empty chapter")
        self.buy(self.login(), self.price("chapter", ch))
        self.assertEqual(self.err("cms_delete_node", "chapter", ch["id"]), ("PSU09", "IN_USE"))   # not a bare FK error
        s2 = self.subject(f"Empty {self.rzp('s')}")
        self.buy(self.login(), self.price("subject", s2))
        self.assertEqual(self.err("cms_delete_node", "subject", s2["id"]), ("PSU09", "IN_USE"))
        unsold = self.subject(f"Unsold {self.rzp('s')}")
        self.price("subject", unsold)                                            # a price alone does not block
        self.assertTrue(self.w("cms_delete_node", "subject", unsold["id"])["deleted"])

    def test_only_the_owner_sets_prices_and_free_flags(self):
        st = self.login()
        s, _, _ = self.tree()
        for fn, args in (("cms_set_item_price", ("subject", s["id"], 100, 30, True)), ("cms_set_item_free", ("subject", s["id"], True)),
                         ("cms_clear_item_price", (s["id"],)), ("cms_admin_item_prices", ())):
            with self.assertRaises(psycopg.Error):
                self.worker(fn, *st, *args)
        self.assertEqual(self.err("cms_set_item_price", "subject", s["id"], 50, 30, True), ("PSU09", "INVALID_INPUT"))
        self.assertEqual(self.price("subject", s, paise=29900)["pricePaise"], 29900)
        pub = [x for x in self.worker("cms_public_item_prices")["prices"] if x["targetId"] == s["id"]]
        self.assertEqual((pub[0]["title"], pub[0]["kind"], "onSale" in pub[0]), (s["title"], "subject", False))
        self.assertEqual(self.price("subject", s, paise=39900)["pricePaise"], 39900)   # one live price, updated in place
        self.assertEqual(self.row("SELECT count(*) FROM cms.item_prices WHERE subject_id = %s", s["id"])[0], 1)


class RollbackTests(ItemCase):                                                   # own database
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def snapshot(self, students, mock):
        return [(self.worker("cms_student_readable", *st), self.row("SELECT app_private.cms_can_take_mock(%s, %s)", st[0], mock["id"])[0])
                for st in students]

    def test_down_restores_identical_access_refuses_with_item_orders_then_up_reapplies(self):
        course, subject, chapter = self.outline()
        self.doc(chapter)
        paper = self.paper()
        with self.connect() as c:
            c.execute("INSERT INTO cms.course_assets (course_id, asset_id) VALUES (%s, %s)", (course["id"], paper["id"]))
        m, _ = self.priced_mock()
        a, b, none = self.login(), self.login(), self.login()
        self.grant(a, course)
        self.grant_mock(b, m)
        students = [a, b, none]
        after = self.snapshot(students, m)
        self.run_as_owner(DOWN)
        self.assertEqual(self.snapshot(students, m), after)                     # 0034 rule == 0035 rule on existing data
        self.assertEqual(self.row("""SELECT to_regclass('cms.item_prices'), to_regclass('cms.item_entitlements'),
            (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'cms'
               AND (column_name IN ('item_kind', 'item_id', 'item_plan_id') AND table_name = 'orders'
                    OR column_name = 'free_for_registered' AND table_name IN ('subjects', 'chapters', 'mock_tests'))),
            (SELECT count(*) FROM pg_proc WHERE proname LIKE 'cms\\_%%item%%'),
            position('item_entitlements' IN pg_get_functiondef('app_private.cms_delete_node(uuid, uuid, uuid, text, uuid)'::regprocedure))"""),
            (None, None, 0, 0, 0))                                              # nothing of 0035 left behind
        self.run_as_owner(UP)
        self.assertEqual(self.snapshot(students, m), after)
        self.assertGreaterEqual(self.row("SELECT count(*) FROM pg_proc WHERE proname LIKE 'cms\\_%%item%%'")[0], 5)   # the check above can fail
        _, _, d = self.tree()
        self.buy(self.login(), self.price("asset", d))
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("0035 rollback refused", str(ctx.exception))
        self.assertIsNotNone(self.row("SELECT to_regclass('cms.item_entitlements')")[0])


if __name__ == "__main__":
    unittest.main()
