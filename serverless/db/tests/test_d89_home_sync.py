"""D89 — the homepage follows publishing (DECISIONS.md D89). No migration: this proves the existing reads the homepage
counts from (/api/catalog = cms_published_catalog) already follow a standalone subject and its file, in the production
order: "Accounting" created and published with no course, its file uploaded but a draft (nothing for students or the
homepage), the file published (listed at once, counted as Study Material), then unpublished again (gone at once).
"""
import unittest

from test_0036_subject_publish_paid_lock import D88Case


class HomeSyncTests(D88Case):
    def listed(self, asset):
        return [r for r in self.worker("cms_published_catalog") if r["id"] == asset["id"]]

    def test_standalone_subject_and_file_reach_the_public_catalogue_at_once(self):
        s = self.raw_subject("Accounting")                      # no course link anywhere
        ch = self.chapter(s, "leases")
        draft = self.resource("SUMMARY_PDF", chapter=ch, title="Leases summary")
        self.set_published("subject", s)
        self.assertEqual(self.listed(draft), [])               # published subject, draft file: nothing to count
        live = self.publish(draft, "authenticated-free")
        [row] = self.listed(live)
        self.assertEqual((row["kind"], row["subjectTitle"], row["chapterTitle"]), ("SUMMARY_PDF", "Accounting", "leases"))
        self.set_published("subject", s, False)
        self.assertEqual(self.listed(live), [])                # unpublishing the subject hides it on the next read
        self.set_published("subject", s)
        self.assertEqual(len(self.listed(live)), 1)
        self.w("cms_unpublish", live["id"], live["version"])
        self.assertEqual(self.listed(live), [])                # unpublishing the file hides it too


if __name__ == "__main__":
    unittest.main()
