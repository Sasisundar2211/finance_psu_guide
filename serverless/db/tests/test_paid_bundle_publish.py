"""Publishing a paid exam-specific bundle with no subjects yet and one on-sale plan (production shape of
"AAI Finance Paid Course Bundle", 29 Nov 2026): the publish commits quickly with its audit row, the course is in the
public catalogue with its plan, and the LIVE release's plan gate (tools/live-release/prod_live_plans.py) counts it.
"""
import json
import time
import unittest

from test_0020_owner_full_access import Case

GATE = """SELECT count(*) FROM cms.price_plans p JOIN cms.courses c ON c.id = p.course_id
           WHERE p.on_sale AND p.archived_at IS NULL AND c.status = 'published' AND p.price_paise > 0"""


class PaidBundlePublishTests(Case):
    def bundle(self):
        c = self.w("cms_create_course", "AAI Finance Paid Course Bundle", "", "exam-specific", "AAI")
        p = self.w("cms_create_plan", c["id"], json.dumps({"validityDays": 365, "pricePaise": 499900, "onSale": True}))
        return self.w("cms_admin_course", c["id"]), p

    def test_publish_commits_fast_with_audit_and_reaches_catalogue_and_live_gate(self):
        c, plan = self.bundle()
        self.assertEqual((c["status"], c["version"], c["subjectIds"]), ("draft", 1, []))
        before = self.row(GATE)[0]
        t0 = time.monotonic()
        out = self.w("cms_set_course_status", c["id"], c["version"], "published")
        self.assertLess(time.monotonic() - t0, 2.0)
        self.assertEqual((out["status"], out["version"]), ("published", 2))
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'course' AND target_id = %s AND action = 'status:published'", c["id"])[0], 1)
        cat = self.worker("cms_public_catalog")
        listed = [x for x in cat["courses"] if x["id"] == c["id"]]
        self.assertEqual(len(listed), 1)
        self.assertEqual([(p["pricePaise"], p["validityDays"]) for p in listed[0]["plans"]], [(499900, 365)])
        self.assertEqual(self.row(GATE)[0], before + 1)
        self.assertEqual(plan["pricePaise"], 499900)

    def test_a_stale_version_is_refused_not_hung(self):
        c, _ = self.bundle()
        self.w("cms_set_course_status", c["id"], c["version"], "published")
        state, msg = self.err("cms_set_course_status", c["id"], c["version"], "published")
        self.assertEqual((state, msg), ("PSU09", "CONFLICT"))


if __name__ == "__main__":
    unittest.main()
