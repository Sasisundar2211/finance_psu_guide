"""SQL tests for migration 0003 (owner CMS): owner-only writes gated on the CURRENT
claimed session, fail-closed publication, private keys, student entitlement.

Same harness as test_profiles_session.py: a local throwaway PG 18, a non-superuser
owner applying 0001..0003, functions called as `psu_worker` (the Pages Functions role).
"""
import json
import threading
import unittest
import uuid

import psycopg

from test_profiles_session import MigrationTestCase

PDF_KEY = "dev/assets/{}.pdf"


class CmsTestCase(MigrationTestCase):
    # ---------------------------------------------------------------- fixtures
    def login(self, verified=True, owner=False):
        """A user with a claimed session: returns (user, session, nonce)."""
        u = self.make_user(verified=verified)
        s = self.make_session(u)
        status, nonce = self.claim(u, s)
        self.assertEqual(status, "ok")
        if owner:
            with self.connect() as c:
                c.execute("INSERT INTO cms.owners (user_id, granted_by) VALUES (%s, 'test')", (u,))
        return u, s, nonce

    def worker(self, fn, *args):
        """Call app_private.<fn>(args) exactly as the Worker role does."""
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            ph = ", ".join(["%s"] * len(args))
            return c.execute(f"SELECT app_private.{fn}({ph})", args).fetchone()[0]

    def draft(self, who, chapter=None, **extra):
        aid = uuid.uuid4()
        body = {"id": str(aid), "title": "Chapter 1 MCQs", "kind": "MCQ_PDF", "chapterId": str(chapter),
                "storageKey": PDF_KEY.format(aid), "byteSize": 1234, **extra}
        return self.worker("cms_create_draft", *who, json.dumps(body))

    def tree(self, who):
        subject = self.published_subject(self.worker("cms_create_subject", *who, "Financial Accounting", ""))
        chapter = self.worker("cms_create_chapter", *who, subject["id"], "Partnership", "")
        return subject, chapter

    def published(self, who, access="authenticated-free"):
        _, chapter = self.tree(who)
        a = self.draft(who, chapter["id"])
        a = self.worker("cms_clear_draft", *who, a["id"], a["version"], "owned",
                        "Written by our faculty, file ref F-001", access)
        return self.worker("cms_publish", *who, a["id"], a["version"])


class OwnerGateTests(CmsTestCase):
    def test_owner_creates_course_subject_chapter(self):
        owner = self.login(owner=True)
        course = self.worker("cms_create_course", *owner, "Finance PSU Complete", "", "generic", "")
        subject, chapter = self.tree(owner)
        self.assertEqual((course["status"], course["offeringKind"]), ("draft", "generic"))
        self.assertEqual(chapter["subjectId"], subject["id"])

    def test_non_owner_student_is_refused(self):
        student = self.login()
        self.assertRefused(lambda: self.worker("cms_create_subject", *student, "X", ""), "42501")

    def test_owner_with_wrong_or_missing_nonce_is_refused(self):
        u, s, _ = self.login(owner=True)
        self.assertRefused(lambda: self.worker("cms_create_subject", u, s, uuid.uuid4(), "X", ""), "PSU01")
        self.assertRefused(lambda: self.worker("cms_create_subject", u, s, None, "X", ""), "PSU01")

    def test_displaced_owner_session_is_refused(self):
        u, s1, n1 = self.login(owner=True)
        s2 = self.make_session(u)
        status, _ = self.claim(u, s2)
        self.assertEqual(status, "ok")
        self.assertRefused(lambda: self.worker("cms_create_subject", u, s1, n1, "X", ""), "PSU01")

    def test_expired_or_foreign_session_is_refused(self):
        u, _, n = self.login(owner=True)
        expired = self.make_session(u, expired=True)
        self.assertRefused(lambda: self.worker("cms_create_subject", u, expired, n, "X", ""), "28000")
        other, other_s, _ = self.login()
        self.assertRefused(lambda: self.worker("cms_create_subject", u, other_s, n, "X", ""), "28000")

    def test_forged_user_with_owners_nonce_is_refused(self):
        owner_u, owner_s, owner_n = self.login(owner=True)
        student_u, student_s, _ = self.login()
        self.assertRefused(lambda: self.worker("cms_create_subject", student_u, student_s, owner_n, "X", ""), "PSU01")

    def test_data_api_roles_cannot_touch_cms(self):
        owner = self.login(owner=True)
        self.tree(owner)
        for q in ("SELECT * FROM cms.assets", "SELECT app_private.cms_published_catalog()",
                  "SELECT app_private.cms_create_subject(NULL, NULL, NULL, 'x', '')"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=q):
                self.as_api(owner[0], owner[2], q)

    def test_worker_role_cannot_read_tables_directly(self):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT * FROM cms.owners")

    def test_owner_rows_are_audited(self):
        owner = self.login(owner=True)
        subject, _ = self.tree(owner)
        with self.connect() as c:
            actions = c.execute("SELECT action, target FROM cms.audit WHERE actor=%s ORDER BY id", (owner[0],)).fetchall()
        self.assertEqual(actions, [("create", "subject"), ("create", "chapter")])


class PublicationTests(CmsTestCase):
    def setUp(self):
        self.owner = self.login(owner=True)
        _, self.chapter = self.tree(self.owner)

    def test_upload_is_private_draft_pending_rights(self):
        a = self.draft(self.owner, self.chapter["id"])
        # Default access for a new upload is Entitled since 0008 (D25.2 item 3); it is still an unpublished draft.
        self.assertEqual((a["state"], a["rightsStatus"], a["accessPolicy"]), ("draft", "pending", "entitled"))
        self.assertNotIn("storageKey", a, "draft response must not echo the private key")

    def test_storage_key_must_be_generated_from_row_id(self):
        aid = uuid.uuid4()
        bad = {"id": str(aid), "title": "x", "kind": "MCQ_PDF", "chapterId": self.chapter["id"],
               "storageKey": "dev/assets/../../prod/secret.pdf", "byteSize": 10}
        self.assertRefused(lambda: self.worker("cms_create_draft", *self.owner, json.dumps(bad)), "23514")

    def test_publish_refused_before_clearance(self):
        a = self.draft(self.owner, self.chapter["id"])
        with self.assertRaises(psycopg.Error) as ctx:
            self.worker("cms_publish", *self.owner, a["id"], a["version"])
        self.assertEqual((ctx.exception.sqlstate, ctx.exception.diag.message_primary), ("PSU09", "NOT_APPROVED"))

    def test_private_preview_policy_cannot_publish(self):
        a = self.draft(self.owner, self.chapter["id"])
        a = self.worker("cms_clear_draft", *self.owner, a["id"], a["version"], "owned", "Our own notes, ref N-2", "private-preview")
        with self.assertRaises(psycopg.Error) as ctx:
            self.worker("cms_publish", *self.owner, a["id"], a["version"])
        self.assertEqual(ctx.exception.diag.message_primary, "ACCESS_POLICY_PENDING")

    def test_stale_version_conflicts(self):
        a = self.draft(self.owner, self.chapter["id"])
        self.worker("cms_clear_draft", *self.owner, a["id"], a["version"], "owned", "Our own notes, ref N-2", "authenticated-free")
        with self.assertRaises(psycopg.Error) as ctx:  # still holding version 1
            self.worker("cms_publish", *self.owner, a["id"], a["version"])
        self.assertEqual(ctx.exception.diag.message_primary, "CONFLICT")

    def test_edit_after_clearance_resets_approval(self):
        a = self.draft(self.owner, self.chapter["id"])
        a = self.worker("cms_clear_draft", *self.owner, a["id"], a["version"], "owned", "Our own notes, ref N-2", "authenticated-free")
        a = self.worker("cms_update_draft", *self.owner, a["id"], a["version"],
                        json.dumps({"title": "Renamed", "chapterId": self.chapter["id"]}))
        self.assertEqual((a["rightsStatus"], a["editorialApproved"], a["accessPolicy"], a["rightsEvidence"]),
                         ("pending", False, "private-preview", None))

    def test_database_rejects_direct_publication_of_uncleared_row(self):
        a = self.draft(self.owner, self.chapter["id"])
        with self.connect() as c:  # even the migration owner cannot bypass the CHECK
            with self.assertRaises(psycopg.errors.CheckViolation):
                c.execute("UPDATE cms.assets SET state='published', published_by=created_by, published_at=now() "
                          "WHERE id=%s", (a["id"],))

    def test_parallel_publish_exactly_one_wins(self):
        a = self.draft(self.owner, self.chapter["id"])
        a = self.worker("cms_clear_draft", *self.owner, a["id"], a["version"], "owned", "Our own notes, ref N-2", "authenticated-free")
        results, barrier = [], threading.Barrier(4)

        def go():
            barrier.wait()
            try:
                results.append(self.worker("cms_publish", *self.owner, a["id"], a["version"])["state"])
            except psycopg.Error as e:
                results.append(e.diag.message_primary)
        threads = [threading.Thread(target=go) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results), ["CONFLICT", "CONFLICT", "CONFLICT", "published"])

    def test_published_catalog_hides_drafts_keys_and_evidence(self):
        pub = self.published(self.owner)
        hidden = self.draft(self.owner, self.chapter["id"], title="Still a draft")
        rows = self.worker("cms_published_catalog")  # the class shares one database
        ids = [r["id"] for r in rows]
        self.assertIn(pub["id"], ids)
        self.assertNotIn(hidden["id"], ids)
        self.assertTrue(all(r["accessPolicy"] in ("authenticated-free", "entitled") for r in rows))
        text = json.dumps(rows)
        for secret in ("storageKey", "dev/assets", "rightsEvidence", "F-001", str(self.owner[0])):
            self.assertNotIn(secret, text)

    def test_unpublish_removes_from_catalog(self):
        pub = self.published(self.owner)
        self.assertIn(pub["id"], [r["id"] for r in self.worker("cms_published_catalog")])
        self.worker("cms_unpublish", *self.owner, pub["id"], pub["version"])
        self.assertNotIn(pub["id"], [r["id"] for r in self.worker("cms_published_catalog")])


class StudentAccessTests(CmsTestCase):
    def setUp(self):
        self.owner = self.login(owner=True)

    def key(self, who, asset_id):
        return self.worker("cms_student_asset_key", *who, asset_id)

    def test_free_published_asset_readable_by_any_current_student(self):
        pub = self.published(self.owner)
        self.assertEqual(self.key(self.login(), pub["id"]), PDF_KEY.format(pub["id"]))

    def test_draft_is_never_readable(self):
        _, chapter = self.tree(self.owner)
        a = self.draft(self.owner, chapter["id"])
        self.assertIsNone(self.key(self.login(), a["id"]))
        self.assertIsNone(self.key(self.owner, a["id"]), "owners read drafts via preview, not the student path")

    def test_entitled_asset_needs_active_course_grant(self):
        pub = self.published(self.owner, access="entitled")
        course = self.worker("cms_create_course", *self.owner, "Finance PSU Complete", "", "generic", "")
        self.worker("cms_link", *self.owner, course["id"], pub["id"])
        student = self.login()
        self.assertIsNone(self.key(student, pub["id"]), "no grant → no access")
        with self.connect() as c:
            c.execute("INSERT INTO cms.entitlements (user_id, course_id, source) VALUES (%s, %s, 'dev-grant')",
                      (student[0], course["id"]))
        self.assertEqual(self.key(student, pub["id"]), PDF_KEY.format(pub["id"]))
        self.assertIsNone(self.key(self.login(), pub["id"]), "another student's grant does not apply")
        with self.connect() as c:
            c.execute("UPDATE cms.entitlements SET revoked_at=now() WHERE user_id=%s", (student[0],))
        self.assertIsNone(self.key(student, pub["id"]), "revoked grant → no access")

    def test_displaced_student_session_is_refused(self):
        pub = self.published(self.owner)
        u, s1, n1 = self.login()
        self.claim(u, self.make_session(u))
        self.assertRefused(lambda: self.key((u, s1, n1), pub["id"]), "PSU01")

    def test_unverified_user_never_gets_a_session(self):
        u = self.make_user(verified=False)
        status, nonce = self.claim(u, self.make_session(u))
        self.assertEqual((status, nonce), ("unverified", None))


if __name__ == "__main__":
    unittest.main()
