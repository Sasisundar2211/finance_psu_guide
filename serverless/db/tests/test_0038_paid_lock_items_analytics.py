"""SQL tests for migration 0038 (DECISIONS.md D92): a Free subject, chapter or course never opens a document, chapter or
practice set with its own price; owner analytics gains live summary totals.

Paid-lock matrix (student and anonymous): a priced Previous Paper (Public or Signed-in tier), document, chapter, subject
and course-linked document stay locked under every Free parent — Free subject, Free chapter, a Free course's signup grant —
and give no R2 key; the verified webhook (item or bundle purchase) opens each at once. Unpriced content under a Free parent
still opens (D86 kept where nothing is priced). Practice in a priced chapter is refused to a Free-course student and opens
for a paid-course holder. Analytics: the summary moves the moment a student signs up, an order is verified, or an item is
published, and only the owner may read it. Rollback restores the earlier bodies and grants byte-for-byte.
"""
import unittest
from pathlib import Path

import psycopg

from test_0037_mock_paywall import D91Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0038_paid_lock_items_analytics.sql"
DOWN = DB / "rollback" / "0038_paid_lock_items_analytics.down.sql"
TOUCHED = ["cms_item_covered(uuid, text, uuid)", "cms_can_practice(uuid, uuid)",
           "cms_create_order(uuid, uuid, uuid, text, uuid)", "cms_set_item_free(uuid, uuid, uuid, text, uuid, boolean)",
           "cms_set_item_price(uuid, uuid, uuid, text, uuid, integer, integer, boolean)",
           "cms_owner_analytics(uuid, uuid, uuid, date, date)"]


class D92Case(D91Case):
    def anon_open(self, asset):
        return self.row("SELECT app_private.cms_public_asset_key(%s)->>'storageKey'", asset["id"])[0] is not None

    def locked(self, asset, *students):
        return not self.anon_open(asset) and not any(self.can_open(s, asset) for s in students)

    def free_course_with(self, subject):
        bundle = self.free_bundle()
        self.w("cms_link_subject", bundle["id"], subject["id"])
        return bundle

    def item_plan(self, kind, target):
        self.price(kind, target, paise=9900)
        return next(p for p in self.worker("cms_public_item_prices")["prices"] if p["targetId"] == target["id"])


class PaidLockMatrixTests(D92Case):
    def test_previous_paper_priced_beats_public_and_signed_in_tiers(self):
        for tier in ("public", "authenticated-free"):
            with self.subTest(tier=tier):
                paper = self.paper(access=tier)
                st = self.login()
                self.assertTrue(self.can_open(st, paper))                         # Free tier, no price: opens
                plan = self.item_plan("asset", paper)
                self.assertTrue(self.locked(paper, st, self.login()))             # ₹99: no key for anyone
                self.buy(st, plan)
                self.assertTrue(self.can_open(st, paper))                         # webhook opens it at once
                self.assertTrue(self.locked(paper, self.login()))                 # for the buyer only

    def test_previous_paper_opens_through_a_paid_bundle(self):
        course, cplan = self.priced_course()
        paper = self.paper(access="public")
        self.item_plan("asset", paper)
        with self.connect() as c:
            c.execute("INSERT INTO cms.course_assets (course_id, asset_id) VALUES (%s, %s)", (course["id"], paper["id"]))
        st = self.login()
        self.assertTrue(self.locked(paper, st))
        self.buy(st, cplan, target="course")
        self.assertTrue(self.can_open(st, paper))

    def test_priced_document_under_a_free_subject_or_chapter_stays_locked(self):
        s, ch, d = self.tree()
        plan = self.item_plan("asset", d)
        st = self.login()
        for kind, node in (("subject", s), ("chapter", ch)):
            with self.subTest(free=kind):
                self.free(kind, node)
                self.assertTrue(self.locked(d, st))
                self.free(kind, node, False)
        self.free("subject", s)
        self.buy(st, plan)
        self.assertTrue(self.can_open(st, d))

    def test_priced_chapter_under_a_free_subject_stays_locked(self):
        s, ch, d = self.tree()
        plan = self.item_plan("chapter", ch)
        self.free("subject", s)
        st = self.login()
        self.assertTrue(self.locked(d, st))
        self.buy(st, plan)
        self.assertTrue(self.can_open(st, d))                                    # chapter purchase opens its documents

    def test_free_and_a_price_never_coexist_on_a_subject_or_chapter(self):
        s, ch, d = self.tree()
        for kind, node, table in (("subject", s, "subjects"), ("chapter", ch, "chapters")):
            with self.subTest(kind=kind):
                plan = self.item_plan(kind, node)
                self.free(kind, node)                                            # Free archives the node's price
                self.assertIsNotNone(self.row("SELECT archived_at FROM cms.item_prices WHERE id = %s", plan["id"])[0])
                self.price(kind, node, paise=9900)                               # a price clears Free at once
                self.assertFalse(self.row(f"SELECT free_for_registered FROM cms.{table} WHERE id = %s", node["id"])[0])

    def test_free_never_opens_even_if_a_price_and_free_coexist(self):        # read rule holds without the write rule
        s, ch, d = self.tree()
        st = self.login()
        for table, node in (("subjects", s), ("chapters", ch)):
            with self.subTest(free=table):
                plan = self.item_plan(table[:-1], node)
                with self.connect() as c:                                        # force the state a race could leave
                    c.execute(f"UPDATE cms.{table} SET free_for_registered = true WHERE id = %s", (node["id"],))
                self.assertTrue(self.locked(d, st))
                with self.connect() as c:
                    c.execute(f"UPDATE cms.{table} SET free_for_registered = false WHERE id = %s", (node["id"],))
                    c.execute("UPDATE cms.item_prices SET archived_at = now() WHERE id = %s", (plan["id"],))

    def test_free_and_price_writes_wait_for_the_node_lock(self):              # no race can leave Free + a live price
        s, ch, _ = self.tree()
        for kind, node, table in (("subject", s, "subjects"), ("chapter", ch, "chapters")):
            for fn, args in (("cms_set_item_price", (kind, node["id"], 9900, 365, True)), ("cms_set_item_free", (kind, node["id"], True))):
                with self.subTest(kind=kind, fn=fn), self.connect() as holder, holder.transaction():
                    holder.execute(f"SELECT 1 FROM cms.{table} WHERE id = %s FOR UPDATE", (node["id"],))
                    with self.connect() as c, self.assertRaises(psycopg.errors.LockNotAvailable), c.transaction():
                        c.execute("SET LOCAL lock_timeout = '200ms'; SET LOCAL ROLE psu_worker")
                        c.execute(f"SELECT app_private.{fn}(%s, %s, %s, {', '.join(['%s'] * len(args))})", (*self.owner, *args))

    def test_priced_subject_or_its_document_in_a_free_course_stays_locked(self):
        s, ch, d = self.tree()
        self.free_course_with(s)
        st = self.login()                                                        # holds the Free course's signup grant
        self.assertTrue(self.can_open(st, d))                                    # nothing priced: the Free course opens it
        plan = self.item_plan("subject", s)
        self.assertTrue(self.locked(d, st))
        self.buy(st, plan)                                                       # sold to the Free-course student (not ALREADY_ENTITLED)
        self.assertTrue(self.can_open(st, d))

    def test_paid_and_owner_granted_bundles_still_include_priced_items(self):
        course, cplan = self.priced_course()
        s, ch, d = self.tree()
        self.item_plan("asset", d)
        self.w("cms_link_subject", course["id"], s["id"])
        buyer, granted, other = self.login(), self.login(), self.login()
        self.buy(buyer, cplan, target="course")
        self.grant(granted, course)
        self.assertTrue(self.can_open(buyer, d) and self.can_open(granted, d))
        self.assertTrue(self.locked(d, other))

    def test_unpriced_content_under_a_free_parent_still_opens(self):          # D86 kept where nothing is priced
        s, ch, d = self.tree()
        self.free("chapter", ch)
        self.assertTrue(self.can_open(self.login(), d))
        self.assertFalse(self.anon_open(d))

    def test_priced_mock_is_still_locked_under_a_free_course(self):          # D91 regression
        bundle, m, plan = self.leaked_bypass()
        st = self.login()
        self.assertTrue(self.refused(st, m))
        self.buy(st, plan, target="mock_test")
        self.assertTrue(self.can_take(st, m))


class PracticeTests(D92Case):
    def test_free_course_student_cannot_practise_a_priced_chapter(self):
        s, ch, _ = self.tree()
        self.practice(ch)
        self.free_course_with(s)
        st = self.login()
        can = lambda who: self.row("SELECT app_private.cms_can_practice(%s, %s)", who[0], ch["id"])[0]
        self.assertTrue(can(st))                                                 # unpriced: the Free course opens practice
        self.item_plan("chapter", ch)
        self.assertFalse(can(st))
        self.assertEqual(self.api_err(st, "practice_questions", p_chapter=ch["id"])[0], "42501")
        course, cplan = self.priced_course()
        self.w("cms_link_subject", course["id"], s["id"])
        payer = self.login()
        self.buy(payer, cplan, target="course")
        self.assertTrue(can(payer))                                              # a paid bundle still includes it


class AnalyticsSummaryTests(D92Case):
    def summary(self, who=None):
        t = self.row("SELECT app_private.analytics_today()")[0]
        return self.worker("cms_owner_analytics", *(who or self.owner), t, t)["summary"]

    def test_summary_is_live(self):
        a = self.summary()
        st = self.login()
        b = self.summary()
        self.assertEqual((b["students"], b["newInRange"]), (a["students"] + 1, a["newInRange"] + 1))
        s, ch, d = self.tree()
        plan = self.item_plan("asset", d)
        self.buy(st, plan)
        c = self.summary()
        self.assertEqual(c["payingStudents"], b["payingStudents"] + 1)
        self.assertEqual(c["activePaid"]["items"], b["activePaid"]["items"] + 1)
        self.assertEqual(c["ordersAllTime"], b["ordersAllTime"] + 1)
        self.assertEqual(c["revenueAllTimePaise"], b["revenueAllTimePaise"] + 9900)
        self.assertEqual(c["pillars"]["studyResources"], b["pillars"]["studyResources"] + 1)   # the published document
        self.paper(access="public")
        self.assertEqual(self.summary()["pillars"]["previousPapers"], c["pillars"]["previousPapers"] + 1)

    def test_pillars_match_the_public_functions_the_homepage_reads(self):
        self.paper(access="public")
        self.mock()
        p = self.summary()["pillars"]
        cat = self.row("SELECT app_private.cms_published_catalog()")[0]
        self.assertEqual(p["previousPapers"], sum(1 for a in cat if a["kind"] == "PAPER_PDF"))
        self.assertEqual(p["mockTests"], len(self.worker("cms_public_mocks")["mocks"]))

    def test_owner_only(self):
        t = self.row("SELECT app_private.analytics_today()")[0]
        st = self.login()
        with self.assertRaises(psycopg.Error) as ctx:
            self.worker("cms_owner_analytics", *st, t, t)
        self.assertEqual(ctx.exception.sqlstate, "42501")


class Rollback0038Tests(D92Case):                                                 # own database
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def defs(self):
        return self.row("SELECT array_agg(pg_get_functiondef(p.oid)::text || coalesce(p.proacl::text, '') ORDER BY p.oid) "
                        "FROM pg_proc p WHERE p.oid = ANY(%s::regprocedure[])", [f"app_private.{f}" for f in TOUCHED])[0]

    def test_down_restores_earlier_bodies_and_grants_then_up_relocks(self):
        s, ch, d = self.tree()
        self.item_plan("asset", d)
        self.free("subject", s)
        st = self.login()
        self.assertFalse(self.can_open(st, d))
        after = self.defs()
        self.run_as_owner(DOWN)
        before = self.defs()
        self.assertTrue(self.can_open(st, d))                                    # the D86 precedence is back
        self.run_as_owner(UP)
        self.assertEqual(self.defs(), after)
        self.assertFalse(self.can_open(st, d))
        self.run_as_owner(DOWN)
        self.assertEqual(self.defs(), before)                                    # bodies and grants byte-identical
        self.run_as_owner(UP)


if __name__ == "__main__":
    unittest.main()
