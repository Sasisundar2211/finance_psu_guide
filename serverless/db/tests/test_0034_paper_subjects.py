"""SQL tests for migration 0034 — Previous Papers grouped by Subject / Category (DECISIONS.md D85).

Proves: existing papers (including one with no metadata row) land in the default "General" subject; an upload that sends no
subject (the D84 app) lands there too; the owner creates, renames, reorders and deletes subjects and moves papers; deleting a
subject moves its papers to the default and never deletes a paper; the default is never deleted; duplicate names are refused;
only the owner may do any of it; the public catalog carries the subject on each paper and the admin catalog every subject;
storage keys, checksums and provenance are byte-identical across up and down; down restores every 0008 body and ACL exactly
and up re-applies.
"""
import json
import unittest
import uuid
from pathlib import Path

import psycopg

from test_0008_cms_content import C0Case, obj_key
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0034_paper_subjects.sql"
DOWN = DB / "rollback" / "0034_paper_subjects.down.sql"
FINGERPRINT = """
SELECT p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), coalesce(p.proacl::text, '')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'app_private' ORDER BY 1
"""
PROVENANCE = """
SELECT a.id::text, a.storage_key, a.rights_status, a.license_kind, a.rights_evidence, a.access_policy, a.state,
       o.storage_key, o.sha256
FROM cms.assets a LEFT JOIN cms.asset_objects o ON o.asset_id = a.id ORDER BY 1, 8
"""


class PaperCase(C0Case):
    def setUp(self):
        super().setUp()
        with self.connect() as c:   # one database per class: start each test from a single "General" subject
            if c.execute("SELECT to_regclass('cms.paper_subjects')").fetchone()[0]:
                c.execute("UPDATE cms.paper_metadata SET subject_id = (SELECT id FROM cms.paper_subjects WHERE is_default)")
                c.execute("DELETE FROM cms.paper_subjects WHERE NOT is_default")
                c.execute("UPDATE cms.paper_subjects SET title = 'General', sort_order = 0")

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def rows(self, q, *params):
        with self.connect() as c:
            return c.execute(q, params).fetchall()

    def paper(self, title="AAI 2019 Finance Paper", **extra):
        return self.resource("PAPER_PDF", title=title, **extra)

    def subjects(self):
        return {s["title"]: s for s in self.w("cms_admin_catalog")["paperSubjects"]}

    def folder_of(self, a):
        return self.row("SELECT ps.title FROM cms.paper_metadata m JOIN cms.paper_subjects ps ON ps.id = m.subject_id "
                        "WHERE m.asset_id = %s", a["id"])[0]

    def current(self, a):
        return next(x for x in self.w("cms_admin_catalog")["assets"] if x["id"] == a["id"])

    def move(self, a, subject, who=None):
        a = self.current(a)
        return self.w("cms_set_paper_subject", a["id"], a["version"], subject["id"], who=who)


class SubjectTests(PaperCase):
    def test_new_upload_without_a_subject_lands_in_general(self):
        a = self.paper()
        self.assertEqual(self.folder_of(a), "General")
        self.assertEqual(self.current(a)["paper"]["subjectTitle"], "General")
        self.assertTrue(self.subjects()["General"]["isDefault"])

    def test_create_rename_reorder_move_and_counts(self):
        aai = self.w("cms_create_paper_subject", "AAI")
        nmdc = self.w("cms_create_paper_subject", "NMDC")
        self.assertGreater(nmdc["sortOrder"], aai["sortOrder"])
        a = self.paper()
        out = self.move(a, aai)
        self.assertEqual((out["paper"]["subjectId"], out["paper"]["subjectTitle"]), (aai["id"], "AAI"))
        self.assertEqual(self.subjects()["AAI"]["paperCount"], 1)
        self.w("cms_update_paper_subject", aai["id"], "AAI Junior Executive", None)
        self.assertEqual(self.folder_of(a), "AAI Junior Executive")
        self.w("cms_update_paper_subject", nmdc["id"], None, -5)
        self.assertEqual(list(self.subjects())[0], "NMDC")                       # sorted by sortOrder

    def test_move_is_version_checked_and_refuses_unknown_subject_or_non_paper(self):
        aai = self.w("cms_create_paper_subject", "AAI")
        a = self.paper()
        self.assertEqual(self.err("cms_set_paper_subject", a["id"], a["version"] + 9, aai["id"])[0], "PSU09")
        self.assertEqual(self.err("cms_set_paper_subject", a["id"], a["version"], str(uuid.uuid4()))[0], "PSU04")
        _, _, ch = self.outline()
        notes = self.resource("STUDY_PDF", chapter=ch)
        self.assertEqual(self.err("cms_set_paper_subject", notes["id"], notes["version"], aai["id"]), ("PSU09", "INVALID_KIND"))
        self.assertEqual(self.folder_of(a), "General")

    def test_delete_moves_papers_to_general_and_default_is_never_deleted(self):
        aai = self.w("cms_create_paper_subject", "AAI")
        n = self.row("SELECT count(*) FROM cms.assets WHERE kind = 'PAPER_PDF'")[0]
        a, b = self.paper("P1"), self.paper("P2")
        self.move(a, aai)
        self.move(b, aai)
        out = self.w("cms_delete_paper_subject", aai["id"])
        self.assertEqual(out["moved"], 2)
        self.assertEqual((self.folder_of(a), self.folder_of(b)), ("General", "General"))
        self.assertNotIn("AAI", self.subjects())
        self.assertEqual(self.err("cms_delete_paper_subject", self.subjects()["General"]["id"]), ("PSU09", "DEFAULT_PAPER_SUBJECT"))
        self.assertEqual(self.row("SELECT count(*) FROM cms.assets WHERE kind = 'PAPER_PDF'")[0], n + 2)

    def test_duplicate_and_blank_names_are_refused(self):
        self.w("cms_create_paper_subject", "AAI")
        self.assertEqual(self.err("cms_create_paper_subject", " aai ")[0], "23505")
        self.assertEqual(self.err("cms_create_paper_subject", "  ")[0], "23514")

    def test_only_the_owner(self):
        student = self.login()
        self.assertIsNotNone(self.err("cms_create_paper_subject", "X", who=student))
        aai = self.w("cms_create_paper_subject", "AAI")
        a = self.paper()
        self.assertIsNotNone(self.err("cms_set_paper_subject", a["id"], a["version"], aai["id"], who=student))
        self.assertIsNotNone(self.err("cms_delete_paper_subject", aai["id"], who=student))
        self.assertIsNotNone(self.err("cms_update_paper_subject", aai["id"], "Y", None, who=student))
        with self.assertRaises(psycopg.Error):
            with self.connect() as c, c.transaction():
                c.execute("SET LOCAL ROLE psu_worker")
                c.execute("SELECT * FROM cms.paper_subjects")

    def test_public_catalog_carries_the_subject_of_visible_papers(self):
        aai = self.w("cms_create_paper_subject", "AAI")
        a = self.publish(self.paper(), access="public")
        self.move(a, aai)
        pub = next(x for x in self.worker("cms_published_catalog") if x["id"] == a["id"])
        self.assertEqual((pub["paper"]["subjectId"], pub["paper"]["subjectTitle"]), (aai["id"], "AAI"))
        self.assertIn("subjectOrder", pub["paper"])


class LegacyPaperTests(PaperCase):
    def test_up_files_metadata_less_papers_under_general_and_down_up_round_trips_exactly(self):
        a = self.publish(self.paper("Legacy"), access="public")
        self.move(a, self.w("cms_create_paper_subject", "AAI"))
        before_prov = self.rows(PROVENANCE)
        self.run_as_owner(DOWN)
        pristine = self.rows(FINGERPRINT)
        self.assertIsNone(self.row("SELECT to_regclass('cms.paper_subjects')")[0])
        self.assertNotIn("subjectId", self.current(a)["paper"])
        self.assertEqual(self.rows(PROVENANCE), before_prov)
        # A paper with no metadata row at all (pre-0008 shape).
        with self.connect() as c:
            c.execute("DELETE FROM cms.paper_metadata WHERE asset_id = %s", (a["id"],))
        self.run_as_owner(UP)
        self.assertEqual(self.folder_of(a), "General")
        self.assertEqual(self.rows(PROVENANCE), before_prov)
        self.run_as_owner(DOWN)
        self.assertEqual(self.rows(FINGERPRINT), pristine)                   # every function body and ACL as before
        self.run_as_owner(UP)
        self.assertEqual(self.paper("After")["paper"]["subjectTitle"], "General")


if __name__ == "__main__":
    unittest.main()
