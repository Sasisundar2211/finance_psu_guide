"""SQL tests for migration 0016 — public catalogue counts per content category (D36-3 amendment, RC6.2).

Same harness as test_0015. Proves: MCQ_PDF, notes (STUDY/SUMMARY/MIND_MAP) and PAPER_PDF are counted separately; drafts
are never counted; studyPdfs keeps its 0015 meaning (STUDY_PDF only); every 0015 key is still present; the function's
grants are unchanged; rollback down/up.
"""
import json
import unittest
from pathlib import Path

import psycopg

from test_0015_announcements_public_metadata import AnnCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0016_catalog_category_counts.sql"
DOWN = DB / "rollback" / "0016_catalog_category_counts.down.sql"
OLD_COUNT_KEYS = {"subjects", "chapters", "resources", "studyPdfs", "practiceQuestions", "mocks"}
GRANTS = """SELECT CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, a.privilege_type
            FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            WHERE p.oid = 'app_private.cms_public_catalog()'::regprocedure ORDER BY 1, 2"""


class CategoryCase(AnnCase):
    def entry(self, course):
        return next(x for x in self.worker("cms_public_catalog")["courses"] if x["id"] == course["id"])


class CategoryCountTests(CategoryCase):
    def test_mcq_notes_and_papers_are_separate_and_drafts_are_never_counted(self):
        c, s, ch = self.outline()
        self.publish(self.resource(kind="MCQ_PDF", chapter=ch, title="Topic 3 — Income Tax"))
        self.publish(self.resource(kind="MCQ_PDF", chapter=ch, title="Topic 4 — Auditing"))
        self.resource(kind="MCQ_PDF", chapter=ch, title="Draft MCQ e-book")              # draft: never counted
        self.publish(self.resource(kind="STUDY_PDF", chapter=ch, title="Notes"))
        self.publish(self.resource(kind="SUMMARY_PDF", chapter=ch, title="Summary"))
        self.resource(kind="MIND_MAP_PDF", chapter=ch, title="Draft mind map")           # draft: never counted
        k = self.entry(c)["counts"]
        self.assertEqual({x: k[x] for x in ("mcqPdfs", "notesPdfs", "studyPdfs", "previousPapers")},
                         {"mcqPdfs": 2, "notesPdfs": 2, "studyPdfs": 1, "previousPapers": 0})
        self.assertEqual(self.entry(c)["subjects"][0]["chapters"][0]["mcqPdfs"], 2)
        self.assertTrue(OLD_COUNT_KEYS <= set(k))

    def test_all_drafts_count_zero_and_name_nothing(self):
        c, _, ch = self.outline()
        for n in range(3):
            self.resource(kind="MCQ_PDF", chapter=ch, title=f"Draft {n}")
        e = self.entry(c)
        self.assertEqual((e["counts"]["mcqPdfs"], e["counts"]["resources"]), (0, 0))
        self.assertEqual(e["subjects"][0]["chapters"][0]["mcqPdfs"], 0)
        self.assertNotIn("Draft", json.dumps(e))

    def test_previous_papers_counted_only_when_published_and_linked(self):
        c, s, _ = self.outline()
        paper = self.resource(kind="PAPER_PDF", title="AAI 2023 paper", subjectId=s["id"])
        self.assertEqual(self.entry(c)["counts"]["previousPapers"], 0)                   # draft
        self.publish(paper)
        k = self.entry(c)["counts"]
        self.assertEqual((k["previousPapers"], k["mcqPdfs"], k["notesPdfs"]), (1, 0, 0))

    def test_only_psu_worker_may_execute(self):
        with self.connect() as c:
            grantees = {r[0] for r in c.execute(GRANTS).fetchall()}
        self.assertIn("psu_worker", grantees)
        self.assertFalse(grantees & {"PUBLIC", "anonymous", "authenticated"}, grantees)


class RollbackTests(CategoryCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_restores_the_0015_contract_and_up_reapplies(self):
        c, _, ch = self.outline()
        self.publish(self.resource(kind="MCQ_PDF", chapter=ch, title="Topic 3 — Income Tax"))
        with self.connect() as conn:
            grants_before = conn.execute(GRANTS).fetchall()
        self.run_as_owner(DOWN)
        k = self.entry(c)["counts"]
        self.assertEqual(set(k), OLD_COUNT_KEYS)
        self.assertNotIn("mcqPdfs", self.entry(c)["subjects"][0]["chapters"][0])
        self.run_as_owner(UP)
        self.assertEqual(self.entry(c)["counts"]["mcqPdfs"], 1)
        with self.connect() as conn:
            self.assertEqual(conn.execute(GRANTS).fetchall(), grants_before)


if __name__ == "__main__":
    unittest.main()
