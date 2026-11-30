"""SQL tests for migration 0030 — one-transaction mock import (DECISIONS.md D76-1).

Proves: an import creates the test, every question in order and the course links, and publishes it, in one call; one bad
question or an unknown course leaves nothing behind (no test, question, link or audit row); only the owner may import;
a registered student of the linked free course can take the imported test, sees right/wrong answers with explanations on
submit (no score is required), and can start again without limit; the published test is in the public list; rollback.
"""
import json
import unittest
from pathlib import Path

from test_0009_practice_mocks_blog import RULES, q
from test_0023_free_course_access import FreeCase

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0030_mock_import.sql"
DOWN = DB / "rollback" / "0030_mock_import.down.sql"
IMPORT_RULES = {**RULES, "title": "Auditing — imported", "maxAttempts": None,
                "resultVisibility": "on_submit", "solutionVisibility": "on_submit"}


class ImportCase(FreeCase):
    def free_course(self):
        c = self.course("AAI Finance Course Bundle", publish=True)
        self.make_free(c)
        return c

    def payload(self, courses, questions):
        return json.dumps({**IMPORT_RULES, "courseIds": [c["id"] for c in courses], "questions": questions})

    def footprint(self):
        return self.row("SELECT (SELECT count(*) FROM cms.mock_tests), (SELECT count(*) FROM cms.mock_questions), "
                        "(SELECT count(*) FROM cms.course_mocks), (SELECT count(*) FROM cms.audit)")


class ImportTests(ImportCase):
    def test_one_call_creates_publishes_and_links_in_order(self):
        course = self.free_course()
        qs = [q(f"Q{i}", correct=i % 4) for i in range(1, 101)]
        m = self.w("cms_import_mock", self.payload([course], qs), True)
        self.assertEqual((m["status"], m["maxAttempts"], m["resultVisibility"], m["solutionVisibility"]),
                         ("published", None, "on_submit", "on_submit"))
        stems = self.row("SELECT array_agg(stem ORDER BY sort_order) FROM cms.mock_questions WHERE mock_id = %s", m["id"])[0]
        self.assertEqual(stems, [f"Q{i}" for i in range(1, 101)])
        self.assertEqual(str(self.row("SELECT course_id FROM cms.course_mocks WHERE mock_id = %s", m["id"])[0]), course["id"])
        self.assertIn(m["id"], [x["id"] for x in self.worker("cms_public_mocks")["mocks"]])
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target_id = %s AND action = 'import'", m["id"])[0], 1)

    def test_draft_import_is_not_public(self):
        m = self.w("cms_import_mock", self.payload([self.free_course()], [q("Only")]), False)
        self.assertEqual(m["status"], "draft")
        self.assertNotIn(m["id"], [x["id"] for x in self.worker("cms_public_mocks")["mocks"]])

    def test_one_bad_question_or_unknown_course_leaves_nothing(self):
        course = self.free_course()
        before = self.footprint()
        bad = [q("Good 1"), {**q("Bad"), "correctIndex": 7}, q("Good 2")]
        self.assertIsNotNone(self.err("cms_import_mock", self.payload([course], bad), True))
        ghost = {"id": "00000000-0000-4000-8000-000000000009"}
        self.assertIsNotNone(self.err("cms_import_mock", self.payload([ghost], [q("Good")]), True))
        self.assertEqual(self.err("cms_import_mock", self.payload([course], []), True), ("22023", "INVALID_QUESTIONS"))
        self.assertEqual(self.footprint(), before)

    def test_only_the_owner_may_import(self):
        s, course = self.login(), self.free_course()
        before = self.footprint()
        self.assertIsNotNone(self.err("cms_import_mock", self.payload([course], [q("X")]), True, who=s))
        self.assertEqual(self.footprint(), before)

    def test_registered_student_takes_it_sees_answers_and_practises_again_without_limit(self):
        course = self.free_course()
        m = self.w("cms_import_mock", self.payload([course], [q("A", correct=0), q("B", correct=2)]), True)
        s = self.login()   # a new registered student: the free course is granted at sign-up (0023)
        for attempt in range(1, 4):
            a = self.api(s, "mock_start", p_mock=m["id"])
            self.assertEqual(a["attemptNo"], attempt)
            ids = [x["id"] for x in a["questions"]]
            r = self.api(s, "mock_submit", p_attempt=a["attemptId"], p_seq=1, p_answers=json.dumps({ids[0]: 0, ids[1]: 1}))
            self.assertTrue(r["solutionsVisible"])
            marks = [(x["yourAnswer"], x["correctIndex"]) for x in r["review"]]
            self.assertEqual(sorted(marks), sorted([(0, 0), (1, 2)]))
        self.assertEqual(self.api(s, "mock_test_detail", p_mock=m["id"])["attemptsUsed"], 3)


class RollbackTests(ImportCase):
    def test_down_drops_the_function_keeps_imported_tests_then_up_reapplies(self):
        m = self.w("cms_import_mock", self.payload([self.free_course()], [q("Kept")]), True)
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean)')")[0])
        self.assertEqual(self.row("SELECT status FROM cms.mock_tests WHERE id = %s", m["id"])[0], "published")
        self.run_as_owner(UP)
        self.assertEqual(self.w("cms_import_mock", self.payload([self.free_course()], [q("Again")]), False)["status"], "draft")


if __name__ == "__main__":
    unittest.main()
