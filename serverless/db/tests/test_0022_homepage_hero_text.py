"""SQL tests for migration 0022 — owner-editable hero text (DECISIONS.md D51), on the 0021 harness.

Proves: untouched = {} (the shipped page); owner edits are versioned, audited and public; only the fixed places, strings
of 1-40 characters and the hero slot are accepted; hero_image_only still refuses card fields; students, Data API roles and
stale versions are refused; restore; rollback down/up.
"""
import json
import unittest
from pathlib import Path

import psycopg

from test_0021_homepage_content import HomeCase, image
from test_profiles_session import OWNER, OWNER_PW, _dsn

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

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_the_column_defaults_to_null_and_untouched_is_the_shipped_page(self):
        self.assertEqual(self.row("SELECT column_default, is_nullable FROM information_schema.columns "
                                  "WHERE table_schema = 'cms' AND table_name = 'homepage_slots' AND column_name = 'hero_text'"), (None, "YES"))
        self.assertIsNone(self.slot("hero")["heroText"])
        self.assertEqual(self.public(), {})

    def test_owner_edit_is_versioned_public_and_audited_with_before_and_after(self):
        before = self.slot("hero")["version"]
        self.edit({"line2": "First"})
        saved = self.edit(TEXT)
        self.assertEqual((saved["heroText"], saved["version"]), (TEXT, before + 2))
        self.assertEqual(self.public(), {"hero": {"heroText": TEXT}})
        detail = self.row("SELECT details FROM cms.audit WHERE target = 'homepage' ORDER BY id DESC LIMIT 1")[0]
        self.assertEqual((detail["before"]["heroText"], detail["after"]["heroText"]), ({"line2": "First"}, TEXT))

    def test_forty_characters_and_unicode_are_accepted(self):
        text = {"line1": "x" * 40, "line2": "वित्त ₹ परीक्षा", "tag1": "é" * 40}
        self.assertEqual(self.edit(text)["heroText"], text)

    def test_null_restores_the_shipped_wording(self):
        self.edit(TEXT)
        self.assertIsNone(self.edit(None)["heroText"])
        self.assertEqual(self.public(), {})

    def test_text_and_image_edits_do_not_disturb_each_other(self):
        self.edit(TEXT)
        h = self.slot("hero")
        img = self.w("cms_set_homepage_image", "hero", h["version"], json.dumps({**image(), "imageAlt": "Books"}))
        self.assertEqual(self.slot("hero")["heroText"], TEXT)
        self.edit({"line1": "Changed"})
        self.assertEqual(self.slot("hero")["imageId"], img["imageId"])
        self.w("cms_update_homepage", "hero", self.slot("hero")["version"], json.dumps({"image": None}))
        self.assertEqual(self.slot("hero")["heroText"], {"line1": "Changed"})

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

    def test_stale_version_student_and_data_api_roles_refused(self):
        self.assertEqual(self.err("cms_update_homepage", "hero", 999, json.dumps({"heroText": TEXT}))[0], "PSU09")
        student = self.login()
        self.assertEqual(self.err("cms_update_homepage", "hero", 1, json.dumps({"heroText": TEXT}), who=student)[0], "42501")
        self.assertEqual(self.public(), {})
        for role in ("anonymous", "authenticated", "psu_worker"):
            self.assertFalse(self.row("SELECT has_function_privilege(%s, 'app_private.cms_valid_hero_text(jsonb)', 'EXECUTE')", role)[0], role)
            self.assertFalse(self.row("SELECT has_column_privilege(%s, 'cms.homepage_slots', 'hero_text', 'SELECT')", role)[0], role)

    def test_rollback_clears_the_ledger_and_up_works_for_the_owner_again(self):
        self.edit(TEXT)
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta; CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations "
                      "(name text PRIMARY KEY, sha256 text); INSERT INTO psu_meta.applied_migrations VALUES "
                      "('0022_homepage_hero_text.sql', 'y') ON CONFLICT DO NOTHING")
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_valid_hero_text(jsonb)')")[0])
        self.assertEqual(self.row("SELECT count(*) FROM psu_meta.applied_migrations WHERE name = '0022_homepage_hero_text.sql'")[0], 0)
        self.assertNotIn("heroText", self.slot("hero"))
        self.assertEqual(self.public(), {})
        self.run_as_owner(UP)
        self.assertIsNone(self.slot("hero")["heroText"])
        self.assertEqual(self.edit(TEXT)["heroText"], TEXT)     # the validator is the owner's again; a save reaches the CHECK


if __name__ == "__main__":
    unittest.main()
