"""D75: every owner publish/unpublish/price change is visible to the very next public read through the least-privilege
worker role (what the Pages Functions call). The only delay on the site is the D22.1 edge/browser cache (about 90 s),
never a deploy. These reads are also what the homepage cards count (public/static/js/home-content.js pillarCounts).
Owner homepage overrides round-trip in test_0021_homepage_content.py.
"""
import json
import unittest

from test_0020_owner_full_access import Case


class PublicSyncTests(Case):
    def catalog_course(self, cid):
        return next((x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == cid), None)

    def published_ids(self):
        return {a["id"] for a in self.worker("cms_published_catalog")}

    def test_course_publish_price_sale_and_unpublish_reach_the_catalogue_and_checkout_at_once(self):
        c, plan = self.priced_course(price=499900, days=365, publish=False)
        s = self.login()
        self.assertIsNone(self.catalog_course(c["id"]))
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))

        c = self.w("cms_set_course_status", c["id"], c["version"], "published")
        self.assertEqual([p["pricePaise"] for p in self.catalog_course(c["id"])["plans"]], [499900])

        plan = self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"pricePaise": 399900}))
        self.assertEqual([p["pricePaise"] for p in self.catalog_course(c["id"])["plans"]], [399900])
        self.assertEqual(self.worker("cms_create_order", *s, "course", plan["id"])["amountPaise"], 399900)   # the charge follows

        plan = self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"onSale": False}))
        self.assertEqual(self.catalog_course(c["id"])["plans"], [])
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))

        self.w("cms_update_plan", plan["id"], plan["version"], json.dumps({"onSale": True}))
        c = self.w("cms_set_course_status", c["id"], c["version"], "draft")
        self.assertIsNone(self.catalog_course(c["id"]))
        self.assertEqual(self.pay_err("cms_create_order", "course", plan["id"], who=s), ("PSU09", "NOT_PURCHASABLE"))

    def test_each_pillar_kind_appears_on_publish_and_leaves_on_unpublish(self):
        _, _, chapter = self.outline()
        for kind in ("PAPER_PDF", "SUMMARY_PDF", "MIND_MAP_PDF", "STUDY_PDF", "MCQ_PDF"):
            a = self.resource(kind, chapter=chapter, title=f"{kind} item")
            self.assertNotIn(a["id"], self.published_ids(), kind)
            a = self.publish(a)
            row = next(x for x in self.worker("cms_published_catalog") if x["id"] == a["id"])
            self.assertEqual(row["kind"], kind)
            self.w("cms_unpublish", a["id"], a["version"])
            self.assertNotIn(a["id"], self.published_ids(), kind)

    def test_mock_test_publish_and_unpublish(self):
        ids = lambda: {m["id"] for m in self.worker("cms_public_mocks")["mocks"]}
        m = self.mock(publish=False)
        self.assertNotIn(m["id"], ids())
        m = self.w("cms_set_mock_status", m["id"], m["version"], "published")
        self.assertIn(m["id"], ids())
        self.w("cms_set_mock_status", m["id"], m["version"], "draft")
        self.assertNotIn(m["id"], ids())

    def test_announcement_publish_and_unpublish(self):
        a = self.w("cms_create_announcement", json.dumps({"title": "D75 sync check", "kind": "general", "shortMessage": "Now open.", "priority": 1}))
        titles = lambda: [x["title"] for x in self.worker("cms_public_announcements")]
        self.assertNotIn("D75 sync check", titles())
        a = self.w("cms_set_announcement_status", a["id"], a["version"], "published")
        self.assertIn("D75 sync check", titles())
        self.w("cms_set_announcement_status", a["id"], a["version"], "draft")
        self.assertNotIn("D75 sync check", titles())


if __name__ == "__main__":
    unittest.main()
