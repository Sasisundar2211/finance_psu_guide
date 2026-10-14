"""Real-PG tests for scripts/reclassify_aai_mcq.py (RC6.2 decisions 1a + 3a).

Builds the AAI course exactly as import_aai_topics.py does (course, subject, 30 chapters, 28 STUDY_PDF resources) plus
decoys that must never change, then drives the script's plan()/apply() as the non-superuser database owner (the
production role). Proves: exactly the 28 importer resources become MCQ_PDF (version +1, state/access unchanged),
only "Topic 4" is renamed, Topics 1/2/10 and every other asset/chapter are untouched, one audit row per change, a
wrong confirmation or a re-run changes nothing.
"""
import json
import sys
import unittest
from pathlib import Path

import psycopg

from test_0008_cms_content import C0Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import import_aai_topics as aai  # noqa: E402
import reclassify_aai_mcq as rx  # noqa: E402

LINE = "APPLY AAI 28 MCQ + 1 RENAME TO test-project"


class ReclassifyTests(C0Case):
    def setUp(self):
        super().setUp()
        with self.connect() as c:          # one owner, as in production (the audit actor)
            c.execute("DELETE FROM cms.owners WHERE user_id <> %s", (self.owner[0],))
        course = self.w("cms_create_course", aai.COURSE["title"], "", "exam-specific", "AAI")
        subject = self.subject(aai.LEGACY_SUBJECT)
        self.w("cms_link_subject", course["id"], subject["id"])
        self.chapters = {}
        for n, chapter_title, files in aai.legacy_plan():
            chapter_title = "Topic 4" if n == 4 else chapter_title   # production before RC6.2 (pre-rename importer)
            ch = self.chapter(subject, chapter_title)
            self.chapters[chapter_title] = ch
            for _f, title in files:
                self.resource(kind="STUDY_PDF", chapter=ch, title=title)
        self.extra = self.resource(kind="STUDY_PDF", chapter=self.chapters["Topic 3 — Income Tax"], title="Extra notes")
        other = self.subject("Other subject")
        self.other_topic4 = self.chapter(other, "Topic 4")
        self.decoy = self.resource(kind="STUDY_PDF", chapter=self.other_topic4, title="Topic 3 — Income Tax")

    def tearDown(self):
        with self.connect() as c:          # the class shares one throwaway database: remove this test's content
            c.execute("TRUNCATE cms.audit, cms.asset_objects, cms.course_assets, cms.assets, cms.chapters, "
                      "cms.course_subjects, cms.subjects, cms.courses CASCADE")

    def owner_conn(self, autocommit):
        return psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=autocommit)

    def kinds(self):
        with self.connect() as c:
            return dict(c.execute("SELECT kind, count(*) FROM cms.assets GROUP BY kind").fetchall())

    def test_dry_run_lists_exactly_the_28_importer_resources_and_topic_4(self):
        with self.owner_conn(True) as c:
            c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
            p = rx.plan(c)
        self.assertEqual(len(p["assets"]), 28)
        self.assertEqual(sorted(a["title"] for a in p["assets"]), rx.expected_titles())
        self.assertEqual(str(p["chapter"]), str(self.chapters["Topic 4"]["id"]))
        self.assertEqual(self.kinds(), {"STUDY_PDF": 30})

    def test_apply_changes_only_the_29_intended_rows(self):
        with self.owner_conn(True) as c:
            p = rx.plan(c)
        before = {str(a["id"]): a for a in p["assets"]}
        with self.owner_conn(False) as c:
            out = rx.apply(c, p, LINE, LINE)
            c.commit()
        self.assertEqual((out["assets"], out["chapters"], out["audit"]), (28, 1, 29))
        self.assertEqual(self.kinds(), {"MCQ_PDF": 28, "STUDY_PDF": 2})
        with self.connect() as c:
            rows = c.execute("SELECT id, kind, version, state, access_policy FROM cms.assets WHERE id = ANY(%s)",
                             (list(before),)).fetchall()
            for i, kind, ver, state, access in ((str(r[0]), *r[1:]) for r in rows):
                self.assertEqual((kind, ver, state, access),
                                 ("MCQ_PDF", before[i]["version"] + 1, before[i]["state"], before[i]["access"]))
            self.assertEqual(c.execute("SELECT kind, title FROM cms.assets WHERE id = %s", (self.decoy["id"],)).fetchone(),
                             ("STUDY_PDF", "Topic 3 — Income Tax"))
            self.assertEqual(c.execute("SELECT kind FROM cms.assets WHERE id = %s", (self.extra["id"],)).fetchone()[0], "STUDY_PDF")
            titles = {str(r[0]): r[1] for r in c.execute("SELECT id, title FROM cms.chapters").fetchall()}
            self.assertEqual(titles[str(self.chapters["Topic 4"]["id"])], "Topic 4 — Auditing + Overheads")
            self.assertEqual(titles[str(self.other_topic4["id"])], "Topic 4")
            for t in ("Topic 1 — Not specified", "Topic 2 — Not specified", "Topic 10 — Not specified"):
                self.assertEqual(titles[str(self.chapters[t]["id"])], t)
            audit = c.execute("SELECT action, target, count(*) FROM cms.audit WHERE details ->> 'by' = 'reclassify_aai_mcq.py' "
                              "GROUP BY 1, 2 ORDER BY 1").fetchall()
            self.assertEqual(audit, [("reclassify", "asset", 28), ("rename", "chapter", 1)])
            self.assertEqual(c.execute("SELECT count(*) FROM cms.audit WHERE details ->> 'by' = 'reclassify_aai_mcq.py' "
                                       "AND actor = %s", (self.owner[0],)).fetchone()[0], 29)
        with self.owner_conn(True) as c, self.assertRaises(rx.Refused):     # a re-run refuses: nothing left to change
            rx.plan(c)

    def test_wrong_confirmation_changes_nothing(self):
        with self.owner_conn(True) as c:
            p = rx.plan(c)
        with self.owner_conn(False) as c, self.assertRaises(rx.Refused):
            rx.apply(c, p, "APPLY", LINE)
        self.assertEqual(self.kinds(), {"STUDY_PDF": 30})
        with self.connect() as c:
            self.assertEqual(c.execute("SELECT title FROM cms.chapters WHERE id = %s",
                                       (self.chapters["Topic 4"]["id"],)).fetchone()[0], "Topic 4")

    def test_refuses_when_the_expected_set_is_not_exact(self):
        with self.connect() as c:
            c.execute("UPDATE cms.assets SET title = 'Renamed by someone' WHERE title = 'Topic 9 — BRS'")
        with self.owner_conn(True) as c, self.assertRaises(rx.Refused):
            rx.plan(c)

    def test_a_concurrent_change_after_the_dry_run_rolls_back(self):
        with self.owner_conn(True) as c:
            p = rx.plan(c)
        with self.connect() as c:
            c.execute("UPDATE cms.assets SET version = version + 1 WHERE title = 'Topic 9 — BRS'")
        with self.owner_conn(False) as c, self.assertRaises(rx.Refused):
            rx.apply(c, p, LINE, LINE)
        self.assertEqual(self.kinds(), {"STUDY_PDF": 30})


if __name__ == "__main__":
    unittest.main()
