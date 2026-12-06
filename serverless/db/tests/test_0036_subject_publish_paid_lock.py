"""SQL tests for migration 0036 — subject/chapter Publish and the strict paywall (DECISIONS.md D88).

Proves: a new subject starts unpublished and hides its documents (catalog, student key, public key, subject price) until the
owner publishes it, and unpublishing hides them again; a chapter can be unpublished on its own; only the owner publishes;
a 'public' or 'authenticated-free' document is locked for an anonymous caller and an unpaying student whenever a price sits on
the document, its chapter or its subject, or it belongs to a paid course, and opens only after the verified purchase; a Free
course (the AAI bundle shape) still opens its documents; the public catalog never labels a priced document Free; and the
rollback restores the exact 0035 function bodies and grants, then re-applies.
"""
import unittest
from pathlib import Path

import psycopg

from test_0035_item_pricing import ItemCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0036_subject_publish_paid_lock.sql"
DOWN = DB / "rollback" / "0036_subject_publish_paid_lock.down.sql"
TOUCHED = ["cms_is_visible(uuid)", "cms_can_read(uuid, uuid)", "cms_create_order(uuid, uuid, uuid, text, uuid)",
           "cms_public_item_prices()", "cms_node_json(text, uuid)", "cms_published_catalog()",
           "cms_public_catalog()"]


class D88Case(ItemCase):
    def anon_open(self, asset):
        return self.row("SELECT app_private.cms_can_read(NULL, %s)", asset["id"])[0]

    def catalog_ids(self):
        return [r["id"] for r in self.worker("cms_published_catalog")]

    def set_published(self, kind, node, on=True, who=None):
        return self.w("cms_set_node_published", kind, node["id"], on, who=who)

    def raw_subject(self, title):
        """A subject exactly as the admin creates it (no fixture publish)."""
        return self.w("cms_create_subject", title, "")


class SubjectPublishTests(D88Case):
    def test_new_subject_is_unpublished_until_the_owner_publishes_it(self):
        st = self.login()
        s = self.raw_subject("New subject")
        self.assertIsNone(self.w("cms_admin_catalog")["subjects"][-1]["publishedAt"])
        ch = self.chapter(s, "Chapter")
        d = self.doc(ch, access="authenticated-free")
        plan = self.price("subject", s)
        self.assertNotIn(d["id"], self.catalog_ids())
        self.assertFalse(self.can_open(st, d))
        self.assertNotIn(plan["id"], [p["id"] for p in self.worker("cms_public_item_prices")["prices"]])
        self.assertEqual(self.pay_err("cms_create_order", "item", plan["id"], who=st), ("PSU09", "NOT_PURCHASABLE"))
        out = self.set_published("subject", s)
        self.assertIsNotNone(out["publishedAt"])
        self.assertIn(d["id"], self.catalog_ids())
        self.assertIn(plan["id"], [p["id"] for p in self.worker("cms_public_item_prices")["prices"]])
        self.set_published("subject", s, False)
        self.assertNotIn(d["id"], self.catalog_ids())

    def test_a_chapter_can_be_unpublished_on_its_own(self):
        s, ch, d = self.tree()
        other = self.chapter(s, "Other")
        d2 = self.doc(other, title="Other notes")
        self.assertIsNotNone(self.w("cms_admin_catalog")["chapters"][-1]["publishedAt"])   # new chapters are published
        self.set_published("chapter", ch, False)
        ids = self.catalog_ids()
        self.assertNotIn(d["id"], ids)
        self.assertIn(d2["id"], ids)
        self.set_published("chapter", ch)
        self.assertIn(d["id"], self.catalog_ids())

    def test_a_course_outline_hides_unpublished_subjects_and_chapters(self):
        course = self.course(publish=True)
        s = self.raw_subject("Hidden subject")
        hidden_ch = self.chapter(s, "Hidden chapter")
        self.w("cms_link_subject", course["id"], s["id"])

        def outline():
            c = next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == course["id"])
            return [(sub["title"], [ch["title"] for ch in sub["chapters"]]) for sub in c["subjects"]], c["counts"]

        self.assertEqual(outline()[0], [])                                       # unpublished subject: not named at all
        self.assertEqual(outline()[1]["subjects"], 0)
        self.set_published("subject", s)
        self.assertEqual(outline()[0], [("Hidden subject", ["Hidden chapter"])])
        self.set_published("chapter", hidden_ch, False)
        self.assertEqual(outline()[0], [("Hidden subject", [])])
        self.assertEqual(outline()[1]["chapters"], 0)

    def test_only_the_owner_publishes(self):
        s = self.raw_subject("S")
        st = self.login()
        with self.assertRaises(psycopg.Error) as ctx:
            self.set_published("subject", s, who=st)
        self.assertEqual(ctx.exception.sqlstate, "42501")
        with self.assertRaises(psycopg.Error) as ctx:
            self.w("cms_set_node_published", "course", s["id"], True)
        self.assertEqual(ctx.exception.diag.message_primary, "INVALID_INPUT")


class PaidLockTests(D88Case):
    def test_a_price_on_document_chapter_or_subject_beats_public_and_signed_in_free(self):
        for level in ("asset", "chapter", "subject"):
            for access in ("public", "authenticated-free"):
                with self.subTest(level=level, access=access):
                    s, ch, _ = self.tree()
                    d = self.doc(ch, access=access, title=f"{level} {access}")
                    st = self.login()
                    self.assertEqual(self.can_open(st, d), True)                 # Free before any price
                    plan = self.price(level, {"asset": d, "chapter": ch, "subject": s}[level], paise=100)
                    self.assertFalse(self.anon_open(d))
                    self.assertFalse(self.can_open(st, d))
                    pub = next(x for x in self.worker("cms_published_catalog") if x["id"] == d["id"])
                    self.assertEqual(pub["accessPolicy"], "entitled")            # never labelled Free while priced
                    self.buy(st, plan)
                    self.assertTrue(self.can_open(st, d))
                    self.assertFalse(self.can_open(self.login(), d))

    def test_off_sale_price_still_locks(self):
        _, ch, _ = self.tree()
        d = self.doc(ch, access="public")
        self.price("chapter", ch, on_sale=False)
        self.assertFalse(self.anon_open(d))

    def test_paid_course_locks_its_public_documents_but_a_free_course_does_not(self):
        course, cplan = self.priced_course()
        s, ch, _ = self.tree()
        d = self.doc(ch, access="public")
        self.w("cms_link_subject", course["id"], s["id"])
        st = self.login()
        self.assertFalse(self.anon_open(d) or self.can_open(st, d))
        self.buy(st, cplan, target="course")
        self.assertTrue(self.can_open(st, d))
        free_course = self.course(publish=True)
        s2, ch2, _ = self.tree()
        d2 = self.doc(ch2, access="authenticated-free")
        self.w("cms_link_subject", free_course["id"], s2["id"])
        with self.connect() as c:
            c.execute("UPDATE cms.courses SET free_for_registered = true WHERE id = %s", (free_course["id"],))
        self.assertTrue(self.can_open(self.login(), d2))

    def test_a_free_parent_still_opens_a_priced_child_for_signed_in_students(self):
        s, ch, _ = self.tree()
        d = self.doc(ch, access="public")
        self.price("chapter", ch)
        self.free("subject", s)
        self.assertTrue(self.can_open(self.login(), d))                          # D86 precedence kept
        self.assertFalse(self.anon_open(d))


class Rollback0036Tests(D88Case):                                                 # own database
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def defs(self):
        return self.row("SELECT array_agg(pg_get_functiondef(p.oid)::text || coalesce(p.proacl::text, '') ORDER BY p.oid) "
                        "FROM pg_proc p WHERE p.oid = ANY(%s::regprocedure[])", [f"app_private.{f}" for f in TOUCHED])[0]

    def test_down_restores_0035_exactly_then_up_reapplies_with_identical_access(self):
        s, ch, d = self.tree()
        st = self.login()
        free_doc = self.doc(ch, access="authenticated-free", title="Free")
        before = (self.can_open(st, d), self.can_open(st, free_doc))
        self.run_as_owner(DOWN)
        at_0035 = self.defs()
        self.assertEqual(self.row("""SELECT to_regprocedure('app_private.cms_asset_paid(uuid)'),
            (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'cms' AND column_name = 'published_at'
               AND table_name IN ('subjects', 'chapters'))"""), (None, 0))
        self.assertEqual((self.can_open(st, d), self.can_open(st, free_doc)), before)
        self.run_as_owner(UP)
        self.assertEqual((self.can_open(st, d), self.can_open(st, free_doc)), before)   # backfill: existing stays published
        self.run_as_owner(DOWN)
        self.assertEqual(self.defs(), at_0035)                                    # bodies and grants byte-identical
        self.run_as_owner(UP)


if __name__ == "__main__":
    unittest.main()
