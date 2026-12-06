"""SQL tests for migration 0008 (owner CMS content model; REQ-CMS-01..04, 07, 08, 09; D25.1, D25.2).

Same harness as test_owner_cms.py: throwaway local PG 18, every migrations/*.sql applied by a
non-superuser owner, functions called as `psu_worker` exactly as the Pages Functions do.
"""
import json
import threading
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_owner_cms import CmsTestCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0008_cms_content.sql"
DOWN = DB / "rollback" / "0008_cms_content.down.sql"
RIGHTS = ("owned", "Written by our faculty, file ref F-101")


def obj_key(asset_id, object_id, prefix="dev"):
    return f"{prefix}/assets/{asset_id}/{object_id}.pdf"


class C0Case(CmsTestCase):
    def setUp(self):
        self.owner = self.login(owner=True)

    def w(self, fn, *args, who=None):
        return self.worker(fn, *(who or self.owner), *args)

    def err(self, fn, *args, who=None):
        with self.assertRaises(psycopg.Error) as ctx:
            self.w(fn, *args, who=who)
        return ctx.exception.sqlstate, ctx.exception.diag.message_primary

    # ---- content fixtures
    def course(self, title="Finance PSU Complete", publish=False):
        c = self.w("cms_create_course", title, "", "generic", "")
        c = self.w("cms_admin_course", c["id"])
        if publish:
            c = self.w("cms_set_course_status", c["id"], c["version"], "published")
        return c

    def subject(self, title="Financial Accounting"):
        return self.published_subject(self.w("cms_create_subject", title, ""))

    def chapter(self, subject, title="Partnership"):
        return self.w("cms_create_chapter", subject["id"], title, "")

    def resource(self, kind="STUDY_PDF", chapter=None, title="Notes", **extra):
        aid, oid = uuid.uuid4(), uuid.uuid4()
        body = {"id": str(aid), "objectId": str(oid), "title": title, "kind": kind,
                "chapterId": chapter["id"] if chapter else None,
                "storageKey": obj_key(aid, oid), "byteSize": 2048, "sha256": "ab" * 32, **extra}
        return self.w("cms_create_resource", json.dumps(body))

    def publish(self, a, access="entitled"):
        a = self.w("cms_clear_draft", a["id"], a["version"], *RIGHTS, access)
        return self.w("cms_publish", a["id"], a["version"])

    def outline(self):
        """course (published) → subject → chapter, with the subject linked to the course."""
        course = self.course(publish=True)
        subject = self.subject()
        chapter = self.chapter(subject)
        self.w("cms_link_subject", course["id"], subject["id"])
        return course, subject, chapter

    def grant(self, student, course, expires=None, reason="Test grant"):
        return self.w("cms_grant_access", student[0], course["id"], expires, reason)

    def key(self, student, asset):
        return self.worker("cms_student_asset_key", *student, asset["id"])

    def row(self, q, *params):
        with self.connect() as c:
            return c.execute(q, params).fetchone()


class CourseTests(C0Case):
    def test_edit_publish_unpublish_archive_with_version_check(self):
        c = self.course()
        self.assertEqual((c["status"], c["version"]), ("draft", 1))
        c = self.w("cms_update_course", c["id"], c["version"], json.dumps(
            {"title": "SPMCIL Package", "description": "Full description " * 20,
             "offeringKind": "exam-specific", "examTag": "SPMCIL"}))
        self.assertEqual((c["title"], c["offeringKind"], c["examTag"], c["version"]),
                         ("SPMCIL Package", "exam-specific", "SPMCIL", 2))
        self.assertEqual(self.err("cms_update_course", c["id"], 1, json.dumps({"title": "x"})), ("PSU09", "CONFLICT"))
        c = self.w("cms_set_course_status", c["id"], c["version"], "published")
        self.assertEqual(c["status"], "published")
        self.assertIsNotNone(c["publishedAt"])
        c = self.w("cms_set_course_status", c["id"], c["version"], "draft")
        c = self.w("cms_set_course_status", c["id"], c["version"], "archived")
        self.assertEqual(c["status"], "archived")
        self.assertEqual(self.err("cms_set_course_status", c["id"], c["version"], "deleted")[0], "PSU09")

    def test_exam_specific_needs_exam_name_and_title_limits(self):
        c = self.course()
        self.assertEqual(self.err("cms_update_course", c["id"], c["version"], json.dumps(
            {"title": "X", "offeringKind": "exam-specific", "examTag": ""}))[0], "23514")
        self.assertEqual(self.err("cms_update_course", c["id"], c["version"], json.dumps(
            {"title": "x" * 141}))[0], "23514")

    def test_thumbnail_is_versioned_and_key_bound_to_image_id(self):
        c = self.course()
        img = uuid.uuid4()
        bad = {"imageId": str(img), "storageKey": f"dev/images/{uuid.uuid4()}.png", "contentType": "image/png", "byteSize": 100}
        self.assertEqual(self.err("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(bad))[0], "23514")
        wrong_ext = {**bad, "storageKey": f"dev/images/{img}.jpg"}
        self.assertEqual(self.err("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(wrong_ext))[0], "23514")
        ok = {**bad, "storageKey": f"dev/images/{img}.png"}
        c = self.w("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(ok))
        self.assertEqual(c["thumbnailId"], str(img))
        img2 = uuid.uuid4()
        c = self.w("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(
            {"imageId": str(img2), "storageKey": f"dev/images/{img2}.webp", "contentType": "image/webp", "byteSize": 50}))
        self.assertEqual(c["thumbnailId"], str(img2))
        self.assertEqual(self.row("SELECT count(*) FROM cms.images")[0], 2, "the previous image is kept")

    def test_student_cannot_manage_courses(self):
        c = self.course()
        student = self.login()
        self.assertEqual(self.err("cms_set_course_status", c["id"], c["version"], "published", who=student)[0], "42501")
        self.assertEqual(self.err("cms_admin_course", c["id"], who=student)[0], "42501")


class HierarchyTests(C0Case):
    def test_subjects_link_to_many_courses_in_owner_order(self):
        a, b = self.course("A"), self.course("B")
        s1, s2, s3 = self.subject("S1"), self.subject("S2"), self.subject("S3")
        for s in (s1, s2, s3):
            self.w("cms_link_subject", a["id"], s["id"])
        self.w("cms_link_subject", b["id"], s1["id"])  # shared, not copied
        self.w("cms_reorder", "course-subjects", a["id"], json.dumps([s3["id"], s1["id"], s2["id"]]))
        cat = self.w("cms_admin_catalog")
        course_a = next(c for c in cat["courses"] if c["id"] == a["id"])
        self.assertEqual(course_a["subjectIds"], [s3["id"], s1["id"], s2["id"]])
        course_b = next(c for c in cat["courses"] if c["id"] == b["id"])
        self.assertEqual(course_b["subjectIds"], [s1["id"]])

    def test_reorder_needs_the_exact_current_set(self):
        s = self.subject()
        c1, c2 = self.chapter(s, "One"), self.chapter(s, "Two")
        self.assertEqual(self.err("cms_reorder", "chapters", s["id"], json.dumps([c1["id"]])), ("PSU09", "INVALID_ORDER"))
        self.assertEqual(self.err("cms_reorder", "chapters", s["id"], json.dumps([c1["id"], c1["id"]])), ("PSU09", "INVALID_ORDER"))
        self.assertEqual(self.err("cms_reorder", "chapters", s["id"], json.dumps([c2["id"], str(uuid.uuid4())])),
                         ("PSU09", "INVALID_ORDER"))
        self.w("cms_reorder", "chapters", s["id"], json.dumps([c2["id"], c1["id"]]))
        order = [r[0] for r in self._rows("SELECT id::text FROM cms.chapters WHERE subject_id=%s ORDER BY sort_order", s["id"])]
        self.assertEqual(order, [c2["id"], c1["id"]])

    def _rows(self, q, *p):
        with self.connect() as c:
            return c.execute(q, p).fetchall()

    def test_edit_and_archive_subject_and_chapter(self):
        s = self.subject()
        ch = self.chapter(s)
        s = self.w("cms_update_node", "subject", s["id"], json.dumps({"title": "Costing", "description": "d"}))
        ch = self.w("cms_update_node", "chapter", ch["id"], json.dumps({"title": "Marginal costing"}))
        self.assertEqual((s["title"], ch["title"]), ("Costing", "Marginal costing"))
        ch = self.w("cms_set_node_archived", "chapter", ch["id"], True)
        self.assertIsNotNone(ch["archivedAt"])
        ch = self.w("cms_set_node_archived", "chapter", ch["id"], False)
        self.assertIsNone(ch["archivedAt"])

    def test_delete_only_unused_nodes(self):
        s = self.subject()
        ch = self.chapter(s)
        self.resource(chapter=ch)
        self.assertEqual(self.err("cms_delete_node", "chapter", ch["id"]), ("PSU09", "IN_USE"))
        self.assertEqual(self.err("cms_delete_node", "subject", s["id"]), ("PSU09", "IN_USE"))
        empty_s = self.subject("Empty")
        empty_ch = self.chapter(empty_s, "Empty chapter")
        self.assertEqual(self.w("cms_delete_node", "chapter", empty_ch["id"]), {"deleted": True})
        linked = self.subject("Linked")
        self.w("cms_link_subject", self.course()["id"], linked["id"])
        self.assertEqual(self.err("cms_delete_node", "subject", linked["id"]), ("PSU09", "IN_USE"))
        self.assertEqual(self.w("cms_delete_node", "subject", empty_s["id"]), {"deleted": True})

    def test_archived_chapter_hides_its_published_resources(self):
        course, subject, chapter = self.outline()
        a = self.publish(self.resource(chapter=chapter), access="authenticated-free")
        student = self.login()
        self.assertIsNotNone(self.key(student, a))
        self.w("cms_set_node_archived", "chapter", chapter["id"], True)
        self.assertIsNone(self.key(student, a))
        self.assertNotIn(a["id"], self.worker("cms_student_readable", *student))
        self.assertNotIn(a["id"], [r["id"] for r in self.worker("cms_published_catalog")])
        self.w("cms_set_node_archived", "chapter", chapter["id"], False)
        self.w("cms_set_node_archived", "subject", subject["id"], True)
        self.assertIsNone(self.key(student, a), "an archived subject hides its chapters' resources too")


class ResourceTests(C0Case):
    def test_all_required_types_default_to_unpublished_entitled(self):
        s = self.subject()
        ch = self.chapter(s)
        for kind in ("STUDY_PDF", "SUMMARY_PDF", "MIND_MAP_PDF", "OTHER_PDF"):
            a = self.resource(kind, chapter=ch, title=kind, description="Optional words")
            self.assertEqual((a["kind"], a["state"], a["accessPolicy"], a["description"]),
                             (kind, "draft", "entitled", "Optional words"))
            self.assertNotIn("storageKey", a)
        paper = self.resource("PAPER_PDF", title="SPMCIL 2019 Finance Paper")  # name only: D29 invents nothing
        self.assertEqual((paper["state"], paper["accessPolicy"]), ("draft", "entitled"))
        meta = {k: v for k, v in paper["paper"].items() if not k.startswith("subject")}   # 0034 adds the Subject folder
        self.assertEqual(meta, {"paperNumber": None, "company": "", "roleOrExam": "", "year": None, "examDate": None})
        other = self.resource("OTHER_PDF", title="Syllabus")  # course-level document, no chapter
        self.assertIsNone(other["chapterId"])

    def test_chapter_types_need_a_chapter(self):
        for kind in ("STUDY_PDF", "SUMMARY_PDF", "MIND_MAP_PDF"):
            with self.assertRaises(psycopg.Error) as ctx:
                self.resource(kind)
            self.assertEqual(ctx.exception.sqlstate, "23514")

    def test_object_key_is_bound_to_asset_and_object_ids(self):
        aid, oid = uuid.uuid4(), uuid.uuid4()
        for key in (obj_key(uuid.uuid4(), oid), obj_key(aid, uuid.uuid4()), f"dev/assets/{aid}/../x.pdf",
                    f"staging/assets/{aid}/{oid}.pdf"):
            body = {"id": str(aid), "objectId": str(oid), "title": "t", "kind": "OTHER_PDF",
                    "storageKey": key, "byteSize": 10}
            with self.subTest(key=key), self.assertRaises(psycopg.Error) as ctx:
                self.w("cms_create_resource", json.dumps(body))
            self.assertEqual(ctx.exception.sqlstate, "23514")

    def test_paper_metadata_optional_and_editable(self):
        p = self.resource("PAPER_PDF", title="Paper A", paper={"company": "AAI", "year": 2019})
        self.assertEqual((p["paper"]["company"], p["paper"]["year"], p["paper"]["paperNumber"]), ("AAI", 2019, None))
        p = self.w("cms_update_resource", p["id"], p["version"], json.dumps(
            {"title": "Paper A (2019)", "paper": {"paperNumber": 90, "roleOrExam": "Junior Executive", "examDate": "2019-03-10"}}))
        self.assertEqual((p["title"], p["paper"]["paperNumber"], p["paper"]["examDate"], p["paper"]["company"]),
                         ("Paper A (2019)", 90, "2019-03-10", ""))
        dup = self.resource("PAPER_PDF", title="Paper A again", paper={"paperNumber": 90})
        self.assertEqual(dup["paper"]["paperNumber"], 90, "duplicate paper numbers stay allowed (D29)")

    def test_update_keeps_rights_and_publication(self):
        s = self.subject()
        ch = self.chapter(s)
        a = self.publish(self.resource(chapter=ch), access="entitled")
        a = self.w("cms_update_resource", a["id"], a["version"], json.dumps(
            {"title": "Renamed notes", "description": "New text", "accessPolicy": "public"}))
        self.assertEqual((a["state"], a["title"], a["accessPolicy"], a["rightsStatus"]),
                         ("published", "Renamed notes", "public", "cleared"))
        self.assertEqual(self.err("cms_update_resource", a["id"], a["version"], json.dumps({"accessPolicy": "private-preview"})),
                         ("PSU09", "ACCESS_POLICY_PENDING"))
        self.assertEqual(self.err("cms_update_resource", a["id"], a["version"], json.dumps({"accessPolicy": "everyone"}))[0],
                         "23514")

    def test_three_access_policies(self):
        course, _, chapter = self.outline()
        pub = self.publish(self.resource(chapter=chapter, title="Public"), access="public")
        signed = self.publish(self.resource(chapter=chapter, title="Signed"), access="authenticated-free")
        ent = self.publish(self.resource(chapter=chapter, title="Entitled"), access="entitled")
        anon = lambda a: self.worker("cms_public_asset_key", a["id"])
        self.assertEqual(anon(pub), {"storageKey": self.row("SELECT storage_key FROM cms.assets WHERE id=%s", pub["id"])[0],
                                     "visible": True})
        # Published but needs sign-in / access → no key, visible (the Worker answers 401).
        self.assertEqual(anon(signed), {"storageKey": None, "visible": True})
        self.assertEqual(anon(ent), {"storageKey": None, "visible": True})
        # Not published (draft), archived or unknown → no key, not visible (the Worker answers 404).
        draft = self.resource(chapter=chapter, title="Draft", accessPolicy="public")
        self.assertEqual(anon(draft), {"storageKey": None, "visible": False})
        self.assertEqual(self.worker("cms_public_asset_key", str(uuid.uuid4())), {"storageKey": None, "visible": False})
        student = self.login()
        self.assertEqual([self.key(student, a) is not None for a in (pub, signed, ent)], [True, True, False])
        self.grant(student, course)
        self.assertIsNotNone(self.key(student, ent))

    def test_resources_reorder_within_chapter(self):
        s = self.subject()
        ch = self.chapter(s)
        a, b, c = (self.resource(chapter=ch, title=t) for t in ("A", "B", "C"))
        self.assertEqual([a["sortOrder"], b["sortOrder"], c["sortOrder"]], [0, 1, 2])
        self.w("cms_reorder", "resources", ch["id"], json.dumps([c["id"], a["id"], b["id"]]))
        orders = {r["id"]: r["sortOrder"] for r in self.w("cms_admin_catalog")["assets"]}
        self.assertEqual((orders[c["id"]], orders[a["id"]], orders[b["id"]]), (0, 1, 2))


class ReplacementTests(C0Case):
    def setUp(self):
        super().setUp()
        self.course_, _, self.ch = self.outline()
        self.a = self.publish(self.resource(chapter=self.ch), access="authenticated-free")
        self.student = self.login()
        self.old_key = self.key(self.student, self.a)

    def replace(self, a, **over):
        oid = uuid.uuid4()
        body = {"objectId": str(oid), "storageKey": obj_key(a["id"], oid), "byteSize": 4096, "sha256": "cd" * 32,
                "licenseKind": "owned", "evidence": "Re-confirmed: our faculty wrote v2", "attest": True, **over}
        return oid, self.w("cms_replace_file", a["id"], a["version"], json.dumps(body))

    def test_published_resource_switches_to_new_key_and_stays_published(self):
        oid, a = self.replace(self.a)
        self.assertEqual((a["state"], a["byteSize"], a["version"]), ("published", 4096, self.a["version"] + 1))
        new_key = self.key(self.student, a)
        self.assertEqual(new_key, obj_key(a["id"], oid))
        self.assertNotEqual(new_key, self.old_key)
        objects = self.w("cms_asset_objects", a["id"])
        self.assertEqual(len(objects), 2)
        current = [o for o in objects if o["current"]]
        self.assertEqual([o["id"] for o in current], [str(oid)])
        old = next(o for o in objects if not o["current"])
        self.assertIsNotNone(old["replacedAt"])
        self.assertEqual(self.row("SELECT count(*) FROM cms.asset_objects WHERE storage_key=%s", self.old_key)[0], 1,
                         "the previous object is kept, never deleted")

    def test_rights_reconfirmation_is_required(self):
        for over in ({"attest": False}, {"attest": None}, {"evidence": "short"}, {"licenseKind": "found-online"}):
            with self.subTest(over=over), self.assertRaises(psycopg.Error):
                self.replace(self.a, **over)
        self.assertEqual(self.key(self.student, self.a), self.old_key)

    def test_failed_switch_leaves_the_resource_unchanged(self):
        before = self.w("cms_admin_catalog")["assets"]
        with self.assertRaises(psycopg.Error):
            self.replace(self.a, storageKey=obj_key(uuid.uuid4(), uuid.uuid4()))  # key for another asset
        with self.assertRaises(psycopg.Error):
            self.replace({**self.a, "version": self.a["version"] - 1})  # stale version
        with self.assertRaises(psycopg.Error):  # re-using the live key is refused (never overwrite)
            self.w("cms_replace_file", self.a["id"], self.a["version"], json.dumps(
                {"objectId": str(uuid.uuid4()), "storageKey": self.old_key, "byteSize": 1,
                 "licenseKind": "owned", "evidence": "Re-confirmed by the owner", "attest": True}))
        self.assertEqual(self.w("cms_admin_catalog")["assets"], before)
        self.assertEqual(self.key(self.student, self.a), self.old_key)
        self.assertEqual(len(self.w("cms_asset_objects", self.a["id"])), 1)

    def test_parallel_replacements_exactly_one_wins(self):
        results, barrier = [], threading.Barrier(4)

        def go():
            barrier.wait()
            try:
                results.append(self.replace(self.a)[1]["state"])
            except psycopg.Error as e:
                results.append(e.diag.message_primary)
        threads = [threading.Thread(target=go) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results), ["CONFLICT", "CONFLICT", "CONFLICT", "published"])
        self.assertEqual(len(self.w("cms_asset_objects", self.a["id"])), 2)

    def test_restore_previous_object(self):
        _, a = self.replace(self.a)
        old = next(o for o in self.w("cms_asset_objects", a["id"]) if not o["current"])
        a = self.w("cms_restore_object", a["id"], a["version"], old["id"], json.dumps(
            {"licenseKind": "owned", "evidence": "Rolled back to the first file", "attest": True}))
        self.assertEqual(self.key(self.student, a), self.old_key)
        self.assertEqual(len(self.w("cms_asset_objects", a["id"])), 2)
        foreign = self.resource(chapter=self.ch, title="Other")
        other_obj = self.w("cms_asset_objects", foreign["id"])[0]["id"]
        self.assertEqual(self.err("cms_restore_object", a["id"], a["version"], other_obj, json.dumps(
            {"licenseKind": "owned", "evidence": "Rolled back to the first file", "attest": True}))[0], "PSU04")

    def test_current_key_always_matches_current_object(self):
        self.replace(self.a)
        mismatches = self.row("""SELECT count(*) FROM cms.assets a JOIN cms.asset_objects o ON o.id = a.current_object_id
                                 WHERE o.storage_key <> a.storage_key OR o.asset_id <> a.id""")[0]
        missing = self.row("SELECT count(*) FROM cms.assets WHERE current_object_id IS NULL")[0]
        self.assertEqual((mismatches, missing), (0, 0))


class ArchiveDeleteTests(C0Case):
    def test_delete_only_a_never_published_unlinked_draft(self):
        s = self.subject()
        ch = self.chapter(s)
        draft = self.resource(chapter=ch)
        out = self.w("cms_delete_asset", draft["id"], draft["version"])
        self.assertEqual(out["deleted"], True)
        (key,) = out["storageKeys"]  # the Worker deletes these private objects after the commit
        self.assertTrue(key.startswith(f"dev/assets/{draft['id']}/") and key.endswith(".pdf"), key)
        self.assertIsNone(self.row("SELECT 1 FROM cms.assets WHERE id=%s", draft["id"]))
        once = self.publish(self.resource(chapter=ch))
        once = self.w("cms_unpublish", once["id"], once["version"])
        self.assertEqual(self.err("cms_delete_asset", once["id"], once["version"]), ("PSU09", "EVER_PUBLISHED"))
        linked = self.resource("PAPER_PDF", title="Linked paper")
        self.w("cms_link", self.course()["id"], linked["id"])
        self.assertEqual(self.err("cms_delete_asset", linked["id"], linked["version"]), ("PSU09", "IN_USE"))

    def test_archive_hides_and_unarchive_returns_a_draft(self):
        course, _, ch = self.outline()
        a = self.publish(self.resource(chapter=ch), access="entitled")
        student = self.login()
        self.grant(student, course)
        self.assertIsNotNone(self.key(student, a))
        a = self.w("cms_set_asset_archived", a["id"], a["version"], True)
        self.assertEqual(a["state"], "archived")
        self.assertIsNone(self.key(student, a))
        mine = self.as_api(student[0], student[2], "SELECT public.my_courses()")[0][0]
        self.assertNotIn(a["id"], mine[0]["assetIds"])
        a = self.w("cms_set_asset_archived", a["id"], a["version"], False)
        self.assertEqual((a["state"], a["rightsStatus"]), ("draft", "cleared"))
        self.assertIsNone(self.key(student, a), "unarchived items come back unpublished")


class PlanTests(C0Case):
    def plan(self, course, days=180, paise=49900, on_sale=True):
        return self.w("cms_create_plan", course["id"], json.dumps({"validityDays": days, "pricePaise": paise, "onSale": on_sale}))

    def test_owner_prices_validity_and_sale_status(self):
        c = self.course()
        p = self.plan(c)
        self.assertEqual((p["validityDays"], p["pricePaise"], p["onSale"], p["version"]), (180, 49900, True, 1))
        p = self.w("cms_update_plan", p["id"], p["version"], json.dumps({"pricePaise": 39900, "onSale": False}))
        self.assertEqual((p["pricePaise"], p["onSale"], p["validityDays"]), (39900, False, 180))
        self.assertEqual(self.err("cms_update_plan", p["id"], 1, json.dumps({"pricePaise": 1000})), ("PSU09", "CONFLICT"))
        p = self.w("cms_set_plan_archived", p["id"], p["version"], True)
        self.assertIsNotNone(p["archivedAt"])

    def test_invalid_plans_are_refused(self):
        c = self.course()
        for days, paise in ((0, 1000), (3651, 1000), (30, 99), (30, 10_000_001)):
            with self.subTest(days=days, paise=paise), self.assertRaises(psycopg.Error) as ctx:
                self.plan(c, days, paise)
            self.assertEqual(ctx.exception.sqlstate, "23514")
        self.plan(c, 90)
        with self.assertRaises(psycopg.Error) as ctx:
            self.plan(c, 90)
        self.assertEqual(ctx.exception.sqlstate, "23505", "one live plan per validity")

    def test_student_cannot_price(self):
        c = self.course()
        self.assertEqual(self.err("cms_create_plan", c["id"], json.dumps({"validityDays": 30, "pricePaise": 100}),
                                  who=self.login())[0], "42501")


class PublicCatalogTests(C0Case):
    def test_published_course_with_outline_plans_and_counts(self):
        course, subject, chapter = self.outline()
        self.publish(self.resource(chapter=chapter, title="Notes"), access="entitled")
        self.resource(chapter=chapter, title="Unpublished draft")
        on = self.w("cms_create_plan", course["id"], json.dumps({"validityDays": 90, "pricePaise": 29900, "onSale": True}))
        self.w("cms_create_plan", course["id"], json.dumps({"validityDays": 365, "pricePaise": 99900, "onSale": False}))
        entry = next(c for c in self.worker("cms_public_catalog")["courses"] if c["id"] == course["id"])
        self.assertEqual([p["id"] for p in entry["plans"]], [on["id"]], "only on-sale plans are public")
        self.assertEqual(entry["subjects"][0]["title"], subject["title"])
        self.assertEqual(entry["subjects"][0]["chapters"][0]["resources"], 1)
        self.assertEqual(entry["counts"]["resources"], 1)

    def test_unpublished_and_archived_courses_disappear_without_deploy(self):
        course, _, _ = self.outline()
        ids = lambda: [c["id"] for c in self.worker("cms_public_catalog")["courses"]]
        self.assertIn(course["id"], ids())
        course = self.w("cms_admin_course", course["id"])
        course = self.w("cms_set_course_status", course["id"], course["version"], "draft")
        self.assertNotIn(course["id"], ids())
        course = self.w("cms_set_course_status", course["id"], course["version"], "published")
        self.assertIn(course["id"], ids())
        self.w("cms_set_course_status", course["id"], course["version"], "archived")
        self.assertNotIn(course["id"], ids())

    def test_no_private_data_in_public_catalog(self):
        course, _, chapter = self.outline()
        self.publish(self.resource(chapter=chapter), access="entitled")
        text = json.dumps(self.worker("cms_public_catalog"))
        for secret in ("storageKey", "dev/assets", "rightsEvidence", "F-101", str(self.owner[0]), "sha256"):
            self.assertNotIn(secret, text)

    def test_thumbnail_key_only_for_published_course(self):
        c = self.course()
        img = uuid.uuid4()
        c = self.w("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(
            {"imageId": str(img), "storageKey": f"dev/images/{img}.png", "contentType": "image/png", "byteSize": 10}))
        self.assertIsNone(self.worker("cms_public_image", str(img)))
        c = self.w("cms_set_course_status", c["id"], c["version"], "published")
        self.assertEqual(self.worker("cms_public_image", str(img)),
                         {"storageKey": f"dev/images/{img}.png", "contentType": "image/png"})
        img2 = uuid.uuid4()
        self.w("cms_set_course_thumbnail", c["id"], c["version"], json.dumps(
            {"imageId": str(img2), "storageKey": f"dev/images/{img2}.jpg", "contentType": "image/jpeg", "byteSize": 10}))
        self.assertIsNone(self.worker("cms_public_image", str(img)), "a replaced thumbnail is no longer served")


class AccessManagementTests(C0Case):
    def test_search_and_view_student_access(self):
        student = self.login()
        email = self.row('SELECT email FROM neon_auth."user" WHERE id=%s', student[0])[0]
        found = self.w("cms_student_search", email[:6])
        self.assertIn(str(student[0]), [s["id"] for s in found])
        self.assertEqual(set(found[0]), {"id", "email", "name", "emailVerified", "createdAt"})
        self.assertEqual(self.err("cms_student_search", "a")[1], "QUERY_TOO_SHORT")
        course = self.course()
        self.grant(student, course, reason="Scholarship")
        view = self.w("cms_student_access", student[0])
        self.assertEqual(view["user"]["id"], str(student[0]))
        (e,) = view["courses"]
        self.assertEqual((e["courseId"], e["source"], e["active"], e["reason"]), (course["id"], "owner-grant", True, "Scholarship"))

    def test_grant_via_subject_link_adjust_expiry_and_revoke(self):
        course, _, chapter = self.outline()
        a = self.publish(self.resource(chapter=chapter), access="entitled")
        student = self.login()
        self.assertIsNone(self.key(student, a))
        soon = datetime.now(timezone.utc) + timedelta(days=30)
        self.grant(student, course, expires=soon)
        self.assertIsNotNone(self.key(student, a), "a course grant opens resources of its linked subjects")
        with self.connect() as c:  # simulate the passage of time: the grant has expired
            c.execute("UPDATE cms.entitlements SET expires_at = now() - interval '1 second' WHERE user_id=%s", (student[0],))
        self.assertIsNone(self.key(student, a), "an expired grant gives no access")
        self.assertEqual(self.w("cms_student_access", student[0])["courses"][0]["active"], False)
        e = self.w("cms_adjust_access", student[0], course["id"], datetime.now(timezone.utc) + timedelta(days=60), "Extension")
        self.assertEqual(e["active"], True)
        self.assertIsNotNone(self.key(student, a))
        e = self.w("cms_revoke_access", student[0], course["id"], "Refund processed")
        self.assertEqual((e["active"], e["revokeReason"]), (False, "Refund processed"))
        self.assertIsNone(self.key(student, a))
        actions = [r[0] for r in self.rows_("SELECT action FROM cms.audit WHERE target='entitlement' AND target_id=%s ORDER BY id",
                                            course["id"])]
        self.assertEqual(actions, ["grant", "adjust", "revoke"])

    def rows_(self, q, *p):
        with self.connect() as c:
            return c.execute(q, p).fetchall()

    def test_grant_validation(self):
        student, course = self.login(), self.course()
        past = datetime.now(timezone.utc) - timedelta(days=1)
        self.assertEqual(self.err("cms_grant_access", student[0], course["id"], past, "Test")[1], "INVALID_EXPIRY")
        self.assertEqual(self.err("cms_grant_access", student[0], course["id"], None, " ")[1], "REASON_REQUIRED")
        self.assertEqual(self.err("cms_grant_access", uuid.uuid4(), course["id"], None, "Test")[0], "PSU04")
        self.assertEqual(self.err("cms_revoke_access", student[0], course["id"], "No grant")[0], "PSU04")
        self.assertEqual(self.err("cms_grant_access", student[0], course["id"], None, "Test", who=student)[0], "42501")

    def test_readability_rule_is_the_same_everywhere(self):
        course, _, chapter = self.outline()
        other_course = self.course("Other", publish=True)
        assets = [self.publish(self.resource(chapter=chapter, title=f"R{i}"), access=acc)
                  for i, acc in enumerate(("public", "authenticated-free", "entitled"))]
        paper = self.publish(self.resource("PAPER_PDF", title="Direct paper"), access="entitled")
        self.w("cms_link", other_course["id"], paper["id"])
        assets.append(paper)
        student = self.login()
        self.grant(student, course)
        readable = set(self.worker("cms_student_readable", *student))
        for a in assets:
            with self.subTest(a=a["title"]):
                self.assertEqual(self.key(student, a) is not None, a["id"] in readable)
        self.assertEqual(readable, {a["id"] for a in assets[:3]})
        mine = self.as_api(student[0], student[2], "SELECT public.my_courses()")[0][0]
        self.assertEqual(set(mine[0]["assetIds"]), {a["id"] for a in assets[:3]})


class StructureTests(C0Case):
    NEW = ("cms_admin_course", "cms_update_course", "cms_set_course_status", "cms_set_course_thumbnail",
           "cms_link_subject", "cms_unlink_subject", "cms_update_node", "cms_set_node_archived", "cms_delete_node",
           "cms_reorder", "cms_create_resource", "cms_update_resource", "cms_replace_file", "cms_restore_object",
           "cms_asset_objects", "cms_set_asset_archived", "cms_delete_asset", "cms_create_plan", "cms_update_plan",
           "cms_set_plan_archived", "cms_student_search", "cms_student_access", "cms_grant_access",
           "cms_adjust_access", "cms_revoke_access", "cms_public_catalog", "cms_public_image", "cms_public_asset_key")

    def test_new_functions_are_worker_only_definer_with_pinned_path(self):
        with self.connect() as c:
            rows = c.execute("""SELECT p.proname, p.prosecdef, p.proconfig,
                                       has_function_privilege('psu_worker', p.oid, 'EXECUTE'),
                                       has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                                       has_function_privilege('anonymous', p.oid, 'EXECUTE')
                                FROM pg_proc p WHERE p.pronamespace = 'app_private'::regnamespace
                                  AND p.proname = ANY(%s)""", (list(self.NEW),)).fetchall()
        self.assertEqual(sorted(r[0] for r in rows), sorted(self.NEW))
        for name, secdef, config, worker, auth, anon in rows:
            with self.subTest(fn=name):
                self.assertTrue(secdef)
                self.assertIn("search_path=pg_catalog, pg_temp", config)
                self.assertEqual((worker, auth, anon), (True, False, False))

    def test_internal_helper_is_not_executable_by_api_or_worker(self):
        with self.connect() as c:
            row = c.execute("""SELECT has_function_privilege('psu_worker', 'app_private.cms_can_read(uuid, uuid)', 'EXECUTE'),
                                      has_function_privilege('authenticated', 'app_private.cms_can_read(uuid, uuid)', 'EXECUTE')""").fetchone()
        self.assertEqual(row, (False, False))

    def test_new_tables_have_rls_and_no_grants(self):
        with self.connect() as c:
            rows = c.execute("""SELECT c.relname, c.relrowsecurity,
                                       has_table_privilege('psu_worker', c.oid, 'SELECT'),
                                       has_table_privilege('authenticated', c.oid, 'SELECT'),
                                       has_table_privilege('anonymous', c.oid, 'SELECT')
                                FROM pg_class c WHERE c.relnamespace = 'cms'::regnamespace AND c.relkind = 'r'
                                  AND c.relname IN ('course_subjects', 'images', 'asset_objects', 'price_plans')""").fetchall()
        self.assertEqual(len(rows), 4)
        for name, rls, *privs in rows:
            with self.subTest(t=name):
                self.assertTrue(rls)
                self.assertEqual(privs, [False, False, False])


class Rollback0008Tests(CmsTestCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def present(self):
        with self.connect() as c:
            return c.execute("SELECT to_regclass('cms.asset_objects') IS NOT NULL, "
                             "to_regprocedure('app_private.cms_public_catalog()') IS NOT NULL").fetchone()

    def test_down_then_up_on_a_fresh_apply(self):
        owner = self.login(owner=True)
        _, chapter = self.tree(owner)
        legacy = self.draft(owner, chapter["id"])  # made through the 0003 path: still compatible
        later = unwind(self.run_as_owner, "0008")  # newer migrations depend on 0008: roll them back first
        self.run_as_owner(DOWN)
        self.assertEqual(self.present(), (False, False))
        # 0003/0004/0007 behave exactly as before 0008.
        a = self.draft(owner, chapter["id"])
        self.assertEqual(a["accessPolicy"], "private-preview")
        student = self.login()
        self.assertEqual(self.worker("cms_student_readable", *student), [])
        self.assertEqual(self.as_api(student[0], student[2], "SELECT public.my_courses()")[0][0], [])
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN)  # nothing to roll back
        self.run_as_owner(UP)
        self.assertEqual(self.present(), (True, True))
        with self.connect() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM cms.assets WHERE current_object_id IS NULL").fetchone()[0], 0,
                             "re-apply backfills a version row for every existing file")
        self.assertIsNotNone(legacy)
        rewind(self.run_as_owner, later)


class Rollback0008RefusalTests(Rollback0008Tests):
    """Own class = own database: the fresh-apply test above must not see this test's data."""
    test_down_then_up_on_a_fresh_apply = None

    def test_down_refuses_when_0008_data_exists(self):
        owner = self.login(owner=True)
        subject = self.worker("cms_create_subject", *owner, "S", "")
        course = self.worker("cms_create_course", *owner, "C", "", "generic", "")
        self.worker("cms_link_subject", *owner, course["id"], subject["id"])
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("0008 data exists", str(ctx.exception))
        self.assertEqual(self.present(), (True, True))


if __name__ == "__main__":
    unittest.main()
