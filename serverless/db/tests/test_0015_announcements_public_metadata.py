"""SQL tests for migration 0015 — CMS announcements + richer public metadata (DECISIONS.md D36).

Same harness as test_0009: throwaway local PG 18, every migrations/*.sql applied by the non-superuser owner; owner and
public functions called as psu_worker (Pages Functions). Proves: owner-only announcement CRUD with versions, audit,
publish window, priority order and the 5-item cap; links restricted to site paths / https; optional metadata NULL =
absent; counts from published rows only; existing output keys unchanged (superset); rollback down/up.
"""
import json
import unittest
from pathlib import Path

import psycopg

from test_0009_practice_mocks_blog import LearnCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0015_announcements_public_metadata.sql"
DOWN = DB / "rollback" / "0015_announcements_public_metadata.down.sql"
ANN = {"title": "AAI JE Finance 2026 notified", "kind": "exam_update", "shortMessage": "Applications open till 30 Nov.",
       "linkUrl": "/blog/", "priority": 10}


class AnnCase(LearnCase):
    def ann(self, publish=True, **over):
        a = self.w("cms_create_announcement", json.dumps({**ANN, **over}))
        if publish:
            a = self.w("cms_set_announcement_status", a["id"], a["version"], "published")
        return a

    def public(self):
        return self.worker("cms_public_announcements")

    def shift(self, a, starts, expires):
        with self.connect() as c:
            c.execute(f"UPDATE cms.announcements SET starts_at = {starts}, expires_at = {expires} WHERE id = %s", (a["id"],))


class AnnouncementOwnerTests(AnnCase):
    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("DELETE FROM cms.announcements")

    def test_create_is_draft_and_invisible_until_published(self):
        a = self.ann(publish=False)
        self.assertEqual((a["status"], a["version"], a["active"], a["kind"]), ("draft", 1, False, "exam_update"))
        self.assertEqual(self.public(), [])
        a = self.w("cms_set_announcement_status", a["id"], a["version"], "published")
        self.assertTrue(a["active"])
        self.assertEqual([x["title"] for x in self.public()], [ANN["title"]])
        self.assertEqual(set(self.public()[0]), {"id", "title", "kind", "shortMessage", "linkUrl", "priority", "startsAt", "expiresAt"})

    def test_edit_with_version_and_stale_version_conflicts(self):
        a = self.ann(publish=False)
        a = self.w("cms_update_announcement", a["id"], a["version"], json.dumps({"shortMessage": "Closes 15 Dec.", "linkUrl": ""}))
        self.assertEqual((a["shortMessage"], a["linkUrl"], a["version"]), ("Closes 15 Dec.", None, 2))
        self.assertEqual(self.err("cms_update_announcement", a["id"], 1, json.dumps({"title": "x"})), ("PSU09", "CONFLICT"))

    def test_unpublish_removes_and_delete_rules(self):
        a = self.ann()
        a = self.w("cms_set_announcement_status", a["id"], a["version"], "draft")
        self.assertEqual(self.public(), [])
        self.assertEqual(self.err("cms_delete_announcement", a["id"], a["version"]), ("PSU09", "ARCHIVE_INSTEAD"))
        b = self.ann(publish=False, title="Never published")
        self.assertEqual(self.w("cms_delete_announcement", b["id"], b["version"]), {"id": b["id"], "deleted": True})

    def test_window_scheduled_and_expired_are_hidden(self):
        future = self.ann(title="Scheduled")
        self.shift(future, "now() + interval '1 day'", "now() + interval '2 days'")
        expired = self.ann(title="Expired")
        self.shift(expired, "now() - interval '2 days'", "now() - interval '1 day'")
        live = self.ann(title="Live")
        self.assertEqual([x["title"] for x in self.public()], ["Live"])
        owner_view = {x["title"]: x["active"] for x in self.w("cms_announcement_list")}
        self.assertEqual(owner_view, {"Scheduled": False, "Expired": False, "Live": True})
        self.assertEqual(self.err("cms_update_announcement", live["id"], live["version"],
                                  json.dumps({"expiresAt": "2000-01-01T00:00:00Z"}))[0], "23514")

    def test_priority_order_and_five_item_cap(self):
        for p in (5, 90, 40, 0, 70, 20):
            self.ann(title=f"P{p}", priority=p)
        self.assertEqual([x["priority"] for x in self.public()], [90, 70, 40, 20, 5])

    def test_links_only_site_paths_or_https(self):
        for good in ("/courses/", "/blog/post/?slug=a-b", "https://aai.aero/en/careers/recruitment"):
            self.assertEqual(self.ann(publish=False, linkUrl=good)["linkUrl"], good)
        for bad in ("javascript:alert(1)", "http://example.com", "data:text/html,x", "//evil.test", "/\evil.test",
                    "https://a b", "https:///x", "courses/"):
            self.assertEqual(self.err("cms_create_announcement", json.dumps({**ANN, "linkUrl": bad}))[0], "23514", bad)

    def test_field_checks(self):
        for bad in ({"kind": "promo"}, {"priority": 101}, {"title": "  "}, {"shortMessage": "x" * 281}):
            self.assertEqual(self.err("cms_create_announcement", json.dumps({**ANN, **bad}))[0], "23514", bad)

    def test_only_the_owner_may_manage_and_writes_are_audited(self):
        student = self.login()
        self.assertEqual(self.err("cms_create_announcement", json.dumps(ANN), who=student)[0], "42501")
        self.assertEqual(self.err("cms_announcement_list", who=student)[0], "42501")
        a = self.ann()
        with self.connect() as c:
            acts = [r[0] for r in c.execute("SELECT action FROM cms.audit WHERE target = 'announcement' AND target_id = %s "
                                            "ORDER BY at", (a["id"],)).fetchall()]
        self.assertEqual(acts, ["create", "status:published"])

    def test_no_direct_table_or_function_access_for_data_api_roles(self):
        s = self.login()
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(s[0], s[2], "SELECT count(*) FROM cms.announcements")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(s[0], s[2], "SELECT app_private.cms_public_announcements()")
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT count(*) FROM cms.announcements")


class PublicMetadataTests(AnnCase):
    def test_original_price_optional_and_must_exceed_price(self):
        c, _, _ = self.outline()
        p = self.w("cms_create_plan", c["id"], json.dumps({"validityDays": 180, "pricePaise": 49900, "onSale": True}))
        self.assertIsNone(p["originalPricePaise"])
        p = self.w("cms_update_plan", p["id"], p["version"], json.dumps({"originalPricePaise": 59900}))
        self.assertEqual(p["originalPricePaise"], 59900)
        cat = next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == c["id"])
        self.assertEqual(cat["plans"], [{"id": p["id"], "validityDays": 180, "pricePaise": 49900, "originalPricePaise": 59900}])
        self.assertEqual(self.err("cms_update_plan", p["id"], p["version"], json.dumps({"originalPricePaise": 49900}))[0], "23514")

    def test_counts_use_published_rows_only(self):
        c, _, ch = self.outline()
        self.publish(self.resource(chapter=ch, title="Notes A"))
        self.resource(chapter=ch, title="Draft notes")                 # draft: not counted
        self.practice(ch, "Q published")
        self.practice(ch, "Q draft", publish=False)                    # draft: not counted
        self.mock(courses=[c])
        self.mock(courses=[c], publish=False, title="Draft mock")       # draft: not counted
        cat = next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == c["id"])
        self.assertEqual({k: cat["counts"][k] for k in ("studyPdfs", "practiceQuestions", "mocks")},
                         {"studyPdfs": 1, "practiceQuestions": 1, "mocks": 1})
        self.assertEqual(cat["subjects"][0]["chapters"][0]["practiceQuestions"], 1)
        self.assertTrue({"subjects", "chapters", "resources"} <= set(cat["counts"]))   # old keys kept

    def test_mock_exam_pattern_highlights_and_plan_original_price(self):
        m = self.mock(examPattern="100 questions, 2 hours", highlights="Negative marking 0.25")
        self.assertEqual((m["examPattern"], m["highlights"]), ("100 questions, 2 hours", "Negative marking 0.25"))
        m = self.w("cms_update_mock", m["id"], m["version"], json.dumps({"highlights": ""}))
        self.assertIsNone(m["highlights"])
        self.w("cms_create_mock_plan", m["id"], json.dumps({"validityDays": 90, "pricePaise": 19900, "originalPricePaise": 29900, "onSale": True}))
        pub = next(x for x in self.worker("cms_public_mocks")["mocks"] if x["id"] == m["id"])
        self.assertEqual((pub["examPattern"], pub["highlights"], pub["plans"][0]["originalPricePaise"]),
                         ("100 questions, 2 hours", None, 29900))

    def test_blog_category_optional(self):
        p = self.w("cms_create_blog", json.dumps({"title": "AAI JE notification", "slug": "aai-je-notification",
                                                  "excerpt": "Dates", "body": "Body.", "category": "Recruitment"}))
        self.assertEqual(p["category"], "Recruitment")
        p = self.w("cms_set_blog_status", p["id"], p["version"], "published")
        self.assertEqual(self.worker("cms_public_blog_list")[0]["category"], "Recruitment")
        self.assertEqual(self.worker("cms_public_blog_post", "aai-je-notification")["category"], "Recruitment")
        p = self.w("cms_update_blog", p["id"], p["version"], json.dumps({"category": " "}))
        self.assertIsNone(p["category"])


class RollbackTests(AnnCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_restores_the_0009_contract_and_up_reapplies(self):
        c, _, _ = self.outline()
        self.w("cms_create_plan", c["id"], json.dumps({"validityDays": 30, "pricePaise": 9900, "onSale": True}))
        self.ann()
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regclass('cms.announcements')")[0])
        cat = next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == c["id"])
        self.assertEqual(set(cat["counts"]), {"subjects", "chapters", "resources"})
        self.assertEqual(set(cat["plans"][0]), {"id", "validityDays", "pricePaise"})
        self.run_as_owner(UP)
        self.assertEqual(self.public(), [])
        self.assertIn("studyPdfs", next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == c["id"])["counts"])


if __name__ == "__main__":
    unittest.main()
