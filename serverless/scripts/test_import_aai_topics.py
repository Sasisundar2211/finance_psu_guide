"""The AAI module plan: topics 1–30, supplied files only, missing topics marked "Not specified" (no invention)."""
import unittest

import import_aai_topics as aai


class AaiPlanTests(unittest.TestCase):
    def setUp(self):
        self.plan = aai.plan()

    def test_thirty_modules_in_order(self):
        self.assertEqual([n for n, _, _ in self.plan], list(range(1, 31)))

    def test_missing_topics_are_not_specified_and_have_no_file(self):
        missing = {n: (title, files) for n, title, files in self.plan if not files}
        self.assertEqual(sorted(missing), [1, 2, 10])
        for n, (title, _) in missing.items():
            self.assertEqual(title, f"Topic {n} — Not specified")

    def test_topic_4_holds_both_supplied_papers(self):
        _, title, files = self.plan[3]
        self.assertEqual(title, "Topic 4")
        self.assertEqual([t for _, t in files], ["Topic 4 — Auditing", "Topic 4 — Overheads"])

    def test_exactly_the_28_supplied_files_each_once(self):
        files = [f for _, _, fs in self.plan for f, _ in fs]
        self.assertEqual(len(files), 28)
        self.assertEqual(sorted(files), sorted(aai.TITLES))
        for f, (n, _) in aai.TITLES.items():
            self.assertTrue(f.startswith(f"AAI_Topic_{n}_") or f.startswith(f"AAI_Topic_{n} "), f)

    def test_titles_come_from_the_file_names(self):
        for f, (_, title) in aai.TITLES.items():
            first = title.split(" — ")[0].split(" / ")[0].split()[0].lower().replace("-", "_")
            self.assertIn(first.split("_")[0], f.lower(), f"{title!r} not derived from {f!r}")

    def test_production_is_refused(self):
        self.assertIsNone(aai.PREVIEW_APP.fullmatch("https://financepsuguide.com"))
        self.assertIsNone(aai.PREVIEW_APP.fullmatch("https://finance-psu-guide.pages.dev"))
        self.assertIsNotNone(aai.PREVIEW_APP.fullmatch("https://cms-dev.finance-psu-guide.pages.dev"))


if __name__ == "__main__":
    unittest.main()
