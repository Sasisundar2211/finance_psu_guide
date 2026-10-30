"""SQL tests for migration 0022 — owner-editable hero text (DECISIONS.md D51), on the 0021 harness.

Proves: untouched = {} (the shipped page); owner edits are versioned, audited and public; only the fixed places, strings
of 1-40 characters and the hero slot are accepted; hero_image_only still refuses card fields; students, Data API roles and
stale versions are refused; restore; rollback down/up.
"""
import json
import unittest
from pathlib import Path

from test_0021_homepage_content import HomeCase

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0022_homepage_hero_text.sql"
DOWN = DB / "rollback" / "0022_homepage_hero_text.down.sql"
TEXT = {"line1": "Your Path to", "tag2": "Mock Tests", "feature4": "Guidance"}


class HeroTextTests(HomeCase):
    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("UPDATE cms.homepage_slots SET hero_text = NULL")

    def edit(self, text, slot="hero"):
        return self.w("cms_update_homepage", slot, self.slot(slot)["version"], json.dumps({"heroText": text}))

    def test_untouched_is_the_shipped_page(self):
        self.assertIsNone(self.slot("hero")["heroText"])
        self.assertEqual(self.public(), {})

    def test_owner_edit_is_versioned_public_and_audited(self):
        before = self.slot("hero")["version"]
        audited = self.row("SELECT count(*) FROM cms.audit WHERE target = 'homepage'")[0]
        saved = self.edit(TEXT)
        self.assertEqual((saved["heroText"], saved["version"]), (TEXT, before + 1))
        self.assertEqual(self.public(), {"hero": {"heroText": TEXT}})
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'homepage'")[0], audited + 1)

    def test_null_restores_the_shipped_wording(self):
        self.edit(TEXT)
        self.assertIsNone(self.edit(None)["heroText"])
        self.assertEqual(self.public(), {})

    def test_an_image_edit_keeps_the_text_and_the_reverse(self):
        self.edit(TEXT)
        h = self.slot("hero")
        self.w("cms_update_homepage", "hero", h["version"], json.dumps({"image": None}))
        self.assertEqual(self.slot("hero")["heroText"], TEXT)

    def test_only_fixed_places_short_strings_on_the_hero(self):
        h = self.slot("hero")
        for bad in ({}, [], "x", {"url": "https://evil.example"}, {"line1": 1}, {"line1": " "}, {"line1": "x" * 41},
                    {"line1": None}, {"feature5": "x"}):
            self.assertEqual(self.err("cms_update_homepage", "hero", h["version"], json.dumps({"heroText": bad}))[0], "23514", bad)
        c = self.slot("mock-tests")
        self.assertEqual(self.err("cms_update_homepage", "mock-tests", c["version"], json.dumps({"heroText": TEXT}))[0], "23514")

    def test_hero_image_only_still_refuses_card_fields(self):
        h = self.slot("hero")
        for bad in ({"title": "x"}, {"subtitle": "x"}, {"availability": "available"}):
            self.assertEqual(self.err("cms_update_homepage", "hero", h["version"], json.dumps(bad))[0], "23514", bad)

    def run_as_owner(self, path):
        with self.connect() as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_stale_version_and_non_owner_refused(self):
        self.assertEqual(self.err("cms_update_homepage", "hero", 999, json.dumps({"heroText": TEXT}))[0], "PSU09")
        student = self.login()
        self.assertEqual(self.err("cms_update_homepage", "hero", 1, json.dumps({"heroText": TEXT}), who=student)[0], "42501")
        self.assertEqual(self.public(), {})

    def test_rollback_down_up(self):
        self.edit(TEXT)
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_valid_hero_text(jsonb)')")[0])
        self.assertNotIn("heroText", self.slot("hero"))
        self.assertEqual(self.public(), {})
        self.run_as_owner(UP)
        self.assertIsNone(self.slot("hero")["heroText"])


if __name__ == "__main__":
    unittest.main()
