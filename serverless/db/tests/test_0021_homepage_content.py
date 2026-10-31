"""SQL tests for migration 0021 — owner-managed homepage hero image and module cards (DECISIONS.md D48).

Same harness as test_0015: throwaway local PG 18, every migrations/*.sql applied by the non-superuser owner; owner and
public functions called as psu_worker. Proves: exactly five fixed slots; owner-only read/update/image/restore-default
with versions, row lock and audit; the hero takes an image only; an owner image always has a description and keys are
bound to the image id; the public projection carries only owner changes ({} = the shipped homepage); a homepage image
is served publicly while in use and never otherwise; students, Data API roles and stale versions are refused;
rollback down/up.
"""
import json
import unittest
import uuid
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0015_announcements_public_metadata import AnnCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0021_homepage_content.sql"
DOWN = DB / "rollback" / "0021_homepage_content.down.sql"
SLOTS = ["hero", "previous-papers", "study-material", "model-question-sets", "mock-tests"]


def image(ext="webp", prefix="dev"):
    img = uuid.uuid4()
    ctype = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[ext]
    return {"imageId": str(img), "storageKey": f"{prefix}/images/{img}.{ext}", "contentType": ctype, "byteSize": 4096}


class HomeCase(AnnCase):
    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("UPDATE cms.homepage_slots SET title = NULL, subtitle = NULL, availability = NULL, "
                      "image_id = NULL, image_alt = NULL, version = 1")

    def slot(self, name):
        return next(s for s in self.w("cms_homepage_list") if s["slot"] == name)

    def public(self):
        return self.worker("cms_public_homepage")


class HomepageOwnerTests(HomeCase):
    def test_five_fixed_slots_in_page_order_and_nothing_changed_by_default(self):
        slots = self.w("cms_homepage_list")
        self.assertEqual([s["slot"] for s in slots], SLOTS)
        self.assertTrue(all(s["version"] == 1 and s["title"] is None and s["imageId"] is None for s in slots))
        self.assertEqual(self.public(), {})
        with self.connect() as c, self.assertRaises(psycopg.errors.CheckViolation):
            c.execute("INSERT INTO cms.homepage_slots (slot, sort_order) VALUES ('banner-2', 9)")

    def test_card_text_and_availability_then_restore_defaults(self):
        s = self.slot("previous-papers")
        s = self.w("cms_update_homepage", "previous-papers", s["version"],
                   json.dumps({"title": " Previous Papers ", "subtitle": "AAI, NMDC and ONGC papers.", "availability": "available"}))
        self.assertEqual((s["title"], s["subtitle"], s["availability"], s["version"]),
                         ("Previous Papers", "AAI, NMDC and ONGC papers.", "available", 2))
        self.assertEqual(self.public(), {"previous-papers": {"title": "Previous Papers", "subtitle": "AAI, NMDC and ONGC papers.",
                                                             "availability": "available"}})
        s = self.w("cms_update_homepage", "previous-papers", s["version"], json.dumps({"title": "", "subtitle": None, "availability": None}))
        self.assertEqual((s["title"], s["subtitle"], s["availability"]), (None, None, None))
        self.assertEqual(self.public(), {})

    def test_stale_version_conflicts_and_unknown_slot_is_not_found(self):
        s = self.slot("mock-tests")
        self.w("cms_update_homepage", "mock-tests", s["version"], json.dumps({"availability": "available"}))
        self.assertEqual(self.err("cms_update_homepage", "mock-tests", s["version"], json.dumps({"availability": "coming-soon"})),
                         ("PSU09", "CONFLICT"))
        self.assertEqual(self.err("cms_update_homepage", "footer", 1, json.dumps({"title": "x"}))[0], "PSU04")

    def test_field_checks(self):
        s = self.slot("study-material")
        for bad in ({"title": "x" * 61}, {"subtitle": "x" * 201}, {"availability": "live"}):
            self.assertEqual(self.err("cms_update_homepage", "study-material", s["version"], json.dumps(bad))[0], "23514", bad)
        # alt text alone (no owner image) is refused: the default artwork keeps the page's own description
        self.assertEqual(self.err("cms_update_homepage", "study-material", s["version"], json.dumps({"imageAlt": "x"}))[0], "23514")
        # images are never set through the text edit
        self.assertEqual(self.err("cms_update_homepage", "study-material", s["version"], json.dumps({"image": "abc"})),
                         ("PSU09", "INVALID_INPUT"))

    def test_hero_takes_an_image_only(self):
        h = self.slot("hero")
        for bad in ({"title": "Welcome"}, {"subtitle": "x"}, {"availability": "available"}):
            self.assertEqual(self.err("cms_update_homepage", "hero", h["version"], json.dumps(bad))[0], "23514", bad)
        h = self.w("cms_set_homepage_image", "hero", h["version"], json.dumps({**image("jpg"), "imageAlt": "Finance PSU Guide banner"}))
        self.assertEqual(self.public(), {"hero": {"imageId": h["imageId"], "imageAlt": "Finance PSU Guide banner"}})

    def test_image_replace_key_binding_alt_required_and_restore_default(self):
        s = self.slot("model-question-sets")
        bad = {**image("png"), "imageAlt": "Artwork"}
        bad["storageKey"] = f"dev/images/{uuid.uuid4()}.png"            # key not derived from the id
        self.assertEqual(self.err("cms_set_homepage_image", "model-question-sets", s["version"], json.dumps(bad))[0], "23514")
        self.assertEqual(self.err("cms_set_homepage_image", "model-question-sets", s["version"], json.dumps(image()))[0], "23514")
        first = image()
        s = self.w("cms_set_homepage_image", "model-question-sets", s["version"], json.dumps({**first, "imageAlt": " AAI sets "}))
        self.assertEqual((s["imageId"], s["imageAlt"]), (first["imageId"], "AAI sets"))
        second = image("jpg")
        s = self.w("cms_set_homepage_image", "model-question-sets", s["version"], json.dumps({**second, "imageAlt": "New art"}))
        self.assertEqual(s["imageId"], second["imageId"])
        s = self.w("cms_update_homepage", "model-question-sets", s["version"], json.dumps({"imageAlt": "Better description"}))
        self.assertEqual(s["imageAlt"], "Better description")
        s = self.w("cms_update_homepage", "model-question-sets", s["version"], json.dumps({"image": None}))
        self.assertEqual((s["imageId"], s["imageAlt"]), (None, None))
        self.assertEqual(self.public(), {})
        # superseded images are kept (no hard delete), only no longer served
        self.assertEqual(self.row("SELECT count(*) FROM cms.images WHERE id IN (%s, %s)", first["imageId"], second["imageId"])[0], 2)

    def test_homepage_image_is_public_only_while_in_use(self):
        s = self.slot("mock-tests")
        img = image()
        self.assertIsNone(self.worker("cms_public_image", img["imageId"]))
        s = self.w("cms_set_homepage_image", "mock-tests", s["version"], json.dumps({**img, "imageAlt": "Mock tests"}))
        self.assertEqual(self.worker("cms_public_image", img["imageId"]),
                         {"storageKey": img["storageKey"], "contentType": "image/webp"})
        self.w("cms_update_homepage", "mock-tests", s["version"], json.dumps({"image": None}))
        self.assertIsNone(self.worker("cms_public_image", img["imageId"]))

    def test_course_thumbnail_rule_unchanged(self):
        c = self.course()                                            # draft course: thumbnail not public
        img = image("png")
        c = self.w("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(img))
        self.assertIsNone(self.worker("cms_public_image", img["imageId"]))
        self.w("cms_set_course_status", c["id"], c["version"], "published")
        self.assertEqual(self.worker("cms_public_image", img["imageId"])["storageKey"], img["storageKey"])

    def test_only_the_owner_may_manage_and_every_change_is_audited(self):
        student = self.login()
        self.assertEqual(self.err("cms_homepage_list", who=student)[0], "42501")
        self.assertEqual(self.err("cms_update_homepage", "hero", 1, json.dumps({"image": None}), who=student)[0], "42501")
        self.assertEqual(self.err("cms_set_homepage_image", "hero", 1, json.dumps({**image(), "imageAlt": "x"}), who=student)[0], "42501")
        stale = (self.owner[0], self.owner[1], str(uuid.uuid4()))       # owner, wrong single-session nonce
        self.assertEqual(self.err("cms_homepage_list", who=stale)[0], "PSU01")
        s = self.slot("study-material")
        s = self.w("cms_update_homepage", "study-material", s["version"], json.dumps({"availability": "available"}))
        s = self.w("cms_set_homepage_image", "study-material", s["version"], json.dumps({**image(), "imageAlt": "Notes"}))
        self.w("cms_update_homepage", "study-material", s["version"], json.dumps({"image": None}))
        with self.connect() as c:
            rows = c.execute("SELECT a.action, a.details ->> 'slot' FROM cms.audit a JOIN cms.homepage_slots h ON h.id = a.target_id "
                             "WHERE a.target = 'homepage' AND h.slot = 'study-material' ORDER BY a.id").fetchall()
        self.assertEqual(rows, [("edit", "study-material"), ("image", "study-material"), ("image:default", "study-material")])

    def test_no_direct_table_or_function_access_for_data_api_roles(self):
        s = self.login()
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(s[0], s[2], "SELECT count(*) FROM cms.homepage_slots")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(s[0], s[2], "SELECT app_private.cms_public_homepage()")
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("UPDATE cms.homepage_slots SET title = 'x'")


class RollbackTests(HomeCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_restores_the_thumbnail_rule_keeps_audit_and_up_reapplies(self):
        s = self.slot("hero")
        img = image()
        self.w("cms_set_homepage_image", "hero", s["version"], json.dumps({**img, "imageAlt": "Banner"}))
        with self.assertRaisesRegex(psycopg.errors.RaiseException, "0022 is applied"):
            self.run_as_owner(DOWN)
        later = unwind(self.run_as_owner, "0021")
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regclass('cms.homepage_slots')")[0])
        self.assertIsNone(self.worker("cms_public_image", img["imageId"]))          # 0008 rule again
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'homepage'")[0], 1)
        self.assertEqual(self.row("SELECT count(*) FROM cms.images WHERE id = %s", img["imageId"])[0], 1)
        self.run_as_owner(UP)
        rewind(self.run_as_owner, later)
        self.assertEqual(self.public(), {})
        self.assertEqual([x["slot"] for x in self.w("cms_homepage_list")], SLOTS)


if __name__ == "__main__":
    unittest.main()
