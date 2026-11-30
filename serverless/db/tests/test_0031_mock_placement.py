"""SQL tests for migration 0031 — mock tests placed under Subject -> Chapter (DECISIONS.md D76-5).

Proves: the owner places, moves and clears a test; the public list shows the subject and chapter (never archived ones) and
the admin view the ids; a chapter of another subject or an archived one is refused; deleting a chapter or subject that holds
a placed test still works (the test becomes unplaced, never blocked); an import places the test in the same transaction and a
bad chapter leaves nothing; only the owner may place; rollback restores the earlier bodies and re-applies.
"""
import json
import unittest
from pathlib import Path

from test_0009_practice_mocks_blog import RULES, q
from test_0030_mock_import import IMPORT_RULES, ImportCase

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0031_mock_placement.sql"
DOWN = DB / "rollback" / "0031_mock_placement.down.sql"


class PlaceCase(ImportCase):
    def tree(self):
        acc = self.subject("Accounts")
        return acc, self.chapter(acc, "Chapter 1"), self.chapter(acc, "Chapter 2"), self.subject("Taxation")

    def place(self, m, subject=None, chapter=None, who=None):
        return self.w("cms_set_mock_placement", m["id"], subject and subject["id"], chapter and chapter["id"], who=who)

    def public(self, m):
        return next(x for x in self.worker("cms_public_mocks")["mocks"] if x["id"] == m["id"])

    def placed(self, m):
        return self.row("SELECT subject_id::text, chapter_id::text FROM cms.mock_tests WHERE id = %s", m["id"])


class PlacementTests(PlaceCase):
    def test_place_move_clear_and_what_each_side_sees(self):
        acc, ch1, ch2, tax = self.tree()
        m = self.mock(publish=True)
        self.assertEqual(self.public(m)["subject"], None)                          # existing tests start unplaced
        out = self.place(m, acc, ch1)
        self.assertEqual((out["subjectId"], out["chapterId"]), (acc["id"], ch1["id"]))
        pub = self.public(m)
        self.assertEqual((pub["subject"]["title"], pub["chapter"]["title"]), ("Accounts", "Chapter 1"))
        self.place(m, None, ch2)                                                   # a chapter alone implies its subject
        self.assertEqual(self.placed(m), (acc["id"], ch2["id"]))
        self.place(m, tax)                                                         # subject only
        self.assertEqual((self.public(m)["subject"]["title"], self.public(m)["chapter"]), ("Taxation", None))
        self.place(m)                                                              # cleared
        self.assertEqual(self.placed(m), (None, None))

    def test_wrong_or_archived_targets_are_refused(self):
        acc, ch1, _, tax = self.tree()
        m = self.mock()
        self.assertEqual(self.err("cms_set_mock_placement", m["id"], tax["id"], ch1["id"]), ("22023", "INVALID_PLACEMENT"))
        self.w("cms_set_node_archived", "chapter", ch1["id"], True)
        self.assertEqual(self.err("cms_set_mock_placement", m["id"], acc["id"], ch1["id"]), ("22023", "INVALID_PLACEMENT"))
        self.assertEqual(self.err("cms_set_mock_placement", m["id"], "00000000-0000-4000-8000-000000000001", None)[0], "PSU04")
        self.assertEqual(self.placed(m), (None, None))

    def test_archiving_hides_the_title_publicly_but_keeps_the_test(self):
        acc, ch1, _, _ = self.tree()
        m = self.mock(publish=True)
        self.place(m, acc, ch1)
        self.w("cms_set_node_archived", "chapter", ch1["id"], True)
        self.assertEqual((self.public(m)["subject"]["title"], self.public(m)["chapter"]), ("Accounts", None))
        self.w("cms_set_node_archived", "subject", acc["id"], True)
        self.assertEqual(self.public(m)["subject"], None)

    def test_deleting_a_chapter_or_subject_holding_a_placed_test_still_works(self):
        acc, ch1, ch2, _ = self.tree()
        m = self.mock()
        self.place(m, acc, ch1)
        self.w("cms_delete_node", "chapter", ch1["id"])
        self.assertEqual(self.placed(m), (acc["id"], None))
        self.w("cms_delete_node", "chapter", ch2["id"])
        self.w("cms_delete_node", "subject", acc["id"])
        self.assertEqual(self.placed(m), (None, None))

    def test_only_the_owner_may_place(self):
        acc, ch1, _, _ = self.tree()
        m = self.mock()
        self.assertIsNotNone(self.err("cms_set_mock_placement", m["id"], acc["id"], ch1["id"], who=self.login()))
        self.assertEqual(self.placed(m), (None, None))


class ImportPlacementTests(PlaceCase):
    def test_import_places_in_the_same_transaction_and_a_bad_chapter_leaves_nothing(self):
        acc, ch1, _, tax = self.tree()
        course = self.free_course()
        body = lambda **p: json.dumps({**IMPORT_RULES, "courseIds": [course["id"]], "questions": [q("A"), q("B")], **p})
        m = self.w("cms_import_mock", body(subjectId=acc["id"], chapterId=ch1["id"]), True)
        self.assertEqual((m["subjectId"], m["chapterId"]), (acc["id"], ch1["id"]))
        before = self.footprint()
        self.assertEqual(self.err("cms_import_mock", body(subjectId=tax["id"], chapterId=ch1["id"]), True), ("22023", "INVALID_PLACEMENT"))
        self.assertEqual(self.footprint(), before)
        self.assertEqual(self.w("cms_import_mock", body(), False)["subjectId"], None)   # placement stays optional


class RollbackTests(PlaceCase):
    def test_down_restores_earlier_bodies_keeps_tests_then_up_reapplies(self):
        acc, ch1, _, _ = self.tree()
        m = self.mock(publish=True)
        self.place(m, acc, ch1)
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT 1 FROM information_schema.columns WHERE table_schema = 'cms' AND table_name = 'mock_tests' AND column_name = 'subject_id'"))
        self.assertNotIn("subject", self.public(m))
        self.assertNotIn("subjectId", self.w("cms_admin_mock", m["id"]))
        self.assertEqual(self.w("cms_import_mock", json.dumps({**IMPORT_RULES, "courseIds": [], "questions": [q("X")]}), False)["status"], "draft")
        self.run_as_owner(UP)
        self.assertIsNone(self.public(m)["subject"])
        self.place(m, acc, ch1)
        self.assertEqual(self.public(m)["chapter"]["title"], "Chapter 1")


if __name__ == "__main__":
    unittest.main()
