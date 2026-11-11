"""SQL tests for the PROPOSED migration 0026 (D62: Auth0 identities beside Neon Auth). It lives in db/proposed/ and is
applied here explicitly on a throwaway PG 18, never by neon_dev.py / neon_prod.py.

Proves: existing rows and ids are untouched and the rollback restores every foreign key and cms_actor exactly; a phone-only
student gets an account with no e-mail, a session, the free AAI entitlement and the published PDFs; a returning login is the
same account and displaces the older session; a phone or Google identity never merges into another account without a verified
e-mail on both sides; sign-out and expiry end access; a phone user is never an owner; the Worker role cannot read the tables.
"""
import os
import re
import threading
import unittest
import uuid
from pathlib import Path

import psycopg

from test_0023_free_course_access import FreeCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "proposed" / "0026_auth0_identity.sql"
DOWN = DB / "proposed" / "0026_auth0_identity.down.sql"
PHONE = "+919812345678"

FKS = """SELECT c.conrelid::regclass::text, c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c
          JOIN pg_namespace n ON n.oid = (SELECT relnamespace FROM pg_class WHERE oid = c.conrelid)
         WHERE c.contype = 'f' AND n.nspname <> 'neon_auth' ORDER BY 1, 2"""
# Every pre-existing table, as content digests (the new 0026 tables are excluded by name).
DIGESTS = """SELECT n.nspname || '.' || c.relname,
                    (xpath('/row/h/text()', query_to_xml(format('SELECT md5(coalesce(string_agg(t::text, ''|'' ORDER BY t::text), '''')) AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE c.relkind = 'r' AND n.nspname IN ('public', 'cms', 'app_private', 'neon_auth')
                AND c.relname NOT IN ('principal', 'identity_link', 'ext_session', 'd62_saved', 'suspension')
              ORDER BY 1"""

REPLACED = """SELECT p.oid::regprocedure::text, pg_get_functiondef(p.oid) FROM pg_proc p
               WHERE p.oid = ANY (ARRAY['app_private.claim_session(uuid,uuid,text)', 'app_private.my_profile()',
                     'app_private.review_eligible(uuid,uuid)', 'app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)',
                     'app_private.cms_student_detail(uuid,uuid,uuid,uuid)', 'app_private.cms_student_search(uuid,uuid,uuid,text)',
                     'app_private.cms_student_access(uuid,uuid,uuid,uuid)',
                     'app_private.cms_grant_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)',
                     'app_private.cms_grant_mock_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)']::regprocedure[])
               ORDER BY 1"""


def h():
    return os.urandom(32)


class Base(FreeCase):
    def rows(self, q, *params):
        with self.connect() as c:
            return c.execute(q, params or None).fetchall()

    def owner_run(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def applied(self):
        return self.row("SELECT to_regclass('public.principal') IS NOT NULL")[0]

    def sign_in(self, subject, phone=None, token=None):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            return c.execute("SELECT status, user_id, session_id, nonce, created FROM app_private.a0_sign_in(%s, %s, %s)",
                             (subject, phone, token or h())).fetchone()

    def as_worker(self, q, *args):
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            return c.execute(q, args).fetchall()

    def actor(self, who, owner=False):
        return self.worker("cms_actor", *who, owner)

    def existing(self, verified=True, providers=("credential",)):
        u = self.make_user(verified=verified)
        with self.connect() as c:
            for p in providers:
                c.execute('INSERT INTO neon_auth.account ("accountId", "providerId", "userId") VALUES (%s, %s, %s)', (str(u), p, u))
        return u


class PreservationAndRollbackTests(Base):
    """Runs on its own database: 0026 goes up and down around real pre-existing data."""

    def test_existing_ids_and_rows_unchanged_and_rollback_restores_everything(self):
        if self.applied():
            self.owner_run(DOWN)
        course, _, (a, b), *_ = self.library()
        self.make_free(course)
        student = self.login()
        owner = self.login(owner=True)
        # A RESTRICT key must stay RESTRICT: 0026 keeps each key's original delete rule (no blanket CASCADE).
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute('CREATE TABLE public.d62_fk_probe (user_id uuid REFERENCES neon_auth."user" (id) ON DELETE RESTRICT)')
        self.addCleanup(lambda: psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True).execute("DROP TABLE IF EXISTS public.d62_fk_probe"))
        fks_before, digests_before = self.rows(FKS), self.rows(DIGESTS)
        cms_actor_before = self.row("SELECT pg_get_functiondef('app_private.cms_actor(uuid,uuid,uuid,boolean)'::regprocedure)")
        funcs_before = self.rows(REPLACED)
        self.assertTrue(any("neon_auth.\"user\"" in d for _, _, d in fks_before))

        self.owner_run(UP)
        self.assertEqual(self.rows(DIGESTS), digests_before, "0026 changed a pre-existing row")
        self.assertEqual(self.row('SELECT count(*) FROM public.principal')[0], self.row('SELECT count(*) FROM neon_auth."user"')[0])
        self.assertFalse(any("neon_auth.\"user\"" in d for _, _, d in self.rows(FKS)), "a foreign key still points at neon_auth.user")
        target = lambda rows: [(t, n, re.sub(r"REFERENCES \S+\(id\)", "REFERENCES <target>(id)", d)) for t, n, d in rows]
        before_names = {(t, n) for t, n, _ in fks_before}
        after = [r for r in self.rows(FKS) if (r[0], r[1]) in before_names]
        self.assertEqual(target(after), target(fks_before), "0026 changed a foreign key beyond its target table")
        # The same student, same session, same nonce keeps working; the owner is still the owner.
        self.assertEqual(self.actor(student), student[0])
        self.assertEqual(self.readable(student), {a["id"], b["id"]})
        self.assertEqual(self.actor(owner, True), owner[0])
        self.assertRefused(lambda: self.actor(student, True), "42501")

        self.owner_run(DOWN)
        self.assertEqual(self.rows(FKS), fks_before)
        self.assertEqual(self.rows(DIGESTS), digests_before)
        self.assertEqual(self.row("SELECT pg_get_functiondef('app_private.cms_actor(uuid,uuid,uuid,boolean)'::regprocedure)"), cms_actor_before)
        self.assertEqual(self.rows(REPLACED), funcs_before, "rollback did not restore every replaced function")
        self.assertIsNone(self.row("SELECT to_regclass('public.principal')")[0])
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.d62_students()')")[0])
        self.owner_run(UP)  # re-apply after rollback succeeds
        self.assertTrue(self.applied())


class Auth0IdentityTests(Base):
    def setUp(self):
        super().setUp()
        if not self.applied():
            self.owner_run(UP)
        with self.connect() as c:
            c.execute("DELETE FROM app_private.identity_link")
            c.execute("DELETE FROM app_private.ext_session")
        self.course, _, (self.a, self.b), self.draft_pdf, _ = self.library()
        self.make_free(self.course)

    # ---------------------------------------------------------------- phone-only
    def test_phone_only_signup_has_no_email_and_gets_session_and_free_aai(self):
        st, uid, sid, nonce, created = self.sign_in("sms|abc123", PHONE)
        self.assertEqual((st, created), ("ok", True))
        self.assertIsNone(self.row('SELECT id FROM neon_auth."user" WHERE id = %s', uid), "no Neon Auth (e-mail) identity is made")
        who = (uid, sid, nonce)
        self.assertEqual(self.actor(who), uid)
        self.assertEqual(self.held(who, self.course), ("free-registered", None, None))
        self.assertEqual(self.readable(who), {self.a["id"], self.b["id"]})
        self.assertTrue(self.key(who, self.a))
        self.assertIsNone(self.key(who, self.draft_pdf))
        # Data API emulation (JWT sub = principal id + x-psu-session): the dashboard's my_courses sees the free course.
        self.assertEqual([c["id"] for c in self.mine(who)], [self.course["id"]])

    def test_returning_login_is_the_same_account_and_displaces_the_older_session(self):
        t1 = h()
        _, uid, sid1, n1, _ = self.sign_in("sms|abc123", PHONE, token=t1)
        st, uid2, sid2, n2, created = self.sign_in("sms|abc123", PHONE)
        self.assertEqual((st, uid2, created), ("ok", uid, False))
        self.assertNotEqual(sid1, sid2)
        self.assertEqual(self.actor((uid, sid2, n2)), uid)
        self.assertRefused(lambda: self.actor((uid, sid1, n1)), "PSU01")
        self.assertTrue(self.worker("cms_nonce_superseded", n1))
        self.assertEqual(self.as_worker("SELECT nonce FROM app_private.a0_session(%s)", t1), [(None,)], "displaced: no nonce")
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id = %s", uid)[0], 1, "no duplicate grant")

    def test_a_second_subject_with_the_same_phone_is_refused_not_merged(self):
        self.sign_in("sms|abc123", PHONE)
        before = self.row("SELECT count(*) FROM public.principal")[0]
        self.assertEqual(self.sign_in("sms|other999", PHONE)[0], "conflict")
        self.assertEqual(self.row("SELECT count(*) FROM public.principal")[0], before)

    def test_concurrent_first_logins_make_one_account(self):
        out = []

        def go():
            out.append(self.sign_in("sms|race1", "+919800000001"))
        ts = [threading.Thread(target=go) for _ in range(4)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual({r[1] for r in out}, {out[0][1]})
        self.assertEqual(sum(1 for r in out if r[4]), 1)

    def test_malformed_input_is_invalid_and_creates_nothing(self):
        before = self.row("SELECT count(*) FROM public.principal")[0]
        for args in [("sms|abc", "+14155550100"), ("sms|abc", "9812345678"), ("sms|abc", None), ("email|abc", PHONE),
                     ("sms|a b", PHONE), ("google-oauth2|g1", PHONE), ("google-oauth2|g1", None)]:
            self.assertEqual(self.sign_in(*args)[0], "invalid", args)
        self.assertEqual(self.sign_in("sms|abc", PHONE, token=b"short")[0], "invalid")
        self.assertEqual(self.row("SELECT count(*) FROM public.principal")[0], before)

    # ---------------------------------------------------------------- sessions
    def test_sign_out_and_expiry_end_access(self):
        t = h()
        _, uid, sid, nonce, _ = self.sign_in("sms|abc123", PHONE, token=t)
        self.assertEqual(self.as_worker("SELECT * FROM app_private.a0_session(%s)", t), [(uid, sid, nonce)])
        self.assertTrue(self.as_worker("SELECT app_private.a0_sign_out(%s)", t)[0][0])
        self.assertEqual(self.as_worker("SELECT * FROM app_private.a0_session(%s)", t), [])
        self.assertRefused(lambda: self.actor((uid, sid, nonce)), "28000")
        self.assertFalse(self.as_worker("SELECT app_private.a0_sign_out(%s)", t)[0][0], "second sign-out revokes nothing")

        t2 = h()
        _, uid, sid, nonce, _ = self.sign_in("sms|abc123", PHONE, token=t2)
        with self.connect() as c:
            c.execute("UPDATE app_private.ext_session SET expires_at = now() - interval '1 second' WHERE id = %s", (sid,))
        self.assertEqual(self.as_worker("SELECT * FROM app_private.a0_session(%s)", t2), [])
        self.assertRefused(lambda: self.actor((uid, sid, nonce)), "28000")

    def test_a_session_of_one_account_cannot_be_used_for_another(self):
        _, u1, s1, n1, _ = self.sign_in("sms|abc123", PHONE)
        _, u2, s2, n2, _ = self.sign_in("sms|def456", "+919811111111")
        self.assertRefused(lambda: self.actor((u2, s1, n1)), "28000")
        self.assertRefused(lambda: self.actor((u1, s1, n2)), "PSU01")

    # ---------------------------------------------------------------- authorization
    def test_phone_user_is_never_an_owner_and_worker_cannot_read_identity_tables(self):
        _, uid, sid, nonce, _ = self.sign_in("sms|abc123", PHONE)
        self.assertRefused(lambda: self.actor((uid, sid, nonce), True), "42501")
        for t in ("app_private.identity_link", "app_private.ext_session", "public.principal"):
            self.assertRefused(lambda t=t: self.as_worker(f"SELECT * FROM {t}"), "42501")
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE authenticated")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT * FROM app_private.a0_sign_in('sms|x', %s, %s)", (PHONE, h()))

    # ---------------------------------------------------------------- existing accounts (Google/e-mail stay on Neon Auth)
    def test_auth0_never_touches_an_existing_google_or_email_account(self):
        u = self.existing(providers=("credential", "google"))
        s = self.make_session(u)
        self.claim(u, s)
        st, uid, *_ = self.sign_in("sms|abc123", PHONE)
        self.assertEqual(st, "ok")
        self.assertNotEqual(uid, u, "a phone sign-up is always its own account")
        self.assertIsNone(self.row("SELECT 1 FROM app_private.identity_link WHERE principal_id = %s", u))
        self.assertEqual(self.held((u, s, None), self.course), ("free-registered", None, None))

    def test_neon_auth_signups_after_0026_still_work(self):
        who = self.login()  # make_user + claim_session: the autofill trigger supplies the principal
        self.assertEqual(self.actor(who), who[0])
        self.assertEqual(self.held(who, self.course), ("free-registered", None, None))

    def test_rollback_is_refused_while_a_phone_only_student_exists(self):
        self.sign_in("sms|abc123", PHONE)
        with self.assertRaises(psycopg.errors.RaiseException):
            self.owner_run(DOWN)
        self.assertTrue(self.applied())


class D62ApprovedTests(Base):
    """DECISIONS.md D62-5/6/7: directory, own identity, suspension, unlinking, deletion request, owner grants."""

    def setUp(self):
        super().setUp()
        if not self.applied():
            self.owner_run(UP)
        with self.connect() as c:
            for t in ("app_private.suspension", "app_private.identity_link", "app_private.ext_session"):
                c.execute(f"DELETE FROM {t}")
        self.free, *_ = self.library()
        self.make_free(self.free)
        self.owner = self.login(owner=True)
        st, self.uid, sid, nonce, _ = self.sign_in("sms|phone1", PHONE)
        self.assertEqual(st, "ok")
        self.who = (self.uid, sid, nonce)

    def audits(self, action, target_id):
        return self.row("SELECT count(*) FROM cms.audit WHERE action = %s AND target_id = %s", action, target_id)[0]

    def listing(self, flt="all", q=""):
        return self.worker("cms_student_list", *self.owner, flt, q, 0)

    def item(self, listing, uid):
        return next((i for i in listing["items"] if i["id"] == str(uid)), None)

    # ---------------------------------------------------------------- directory (D62-5)
    def test_directory_lists_phone_only_and_existing_students_with_methods_and_masked_numbers(self):
        u = self.existing(providers=("credential", "google"))
        self.claim(u, self.make_session(u))
        unclaimed = self.make_user(verified=False)  # registered, never signed in: still listed, as before 0026
        lst = self.listing()
        phone = self.item(lst, self.uid)
        self.assertEqual((phone["email"], phone["emailVerified"], phone["phoneVerified"], phone["methods"]),
                         (None, None, True, ["phone-otp"]))
        self.assertEqual(phone["phone"], "\u2022" * 9 + PHONE[-4:], "masked in the list")
        self.assertIsNotNone(phone["lastSignInAt"])
        neon = self.item(lst, u)
        self.assertEqual((neon["methods"], neon["phone"], neon["phoneVerified"]), (["email-password", "google"], None, False))
        self.assertIsNotNone(self.item(lst, unclaimed))
        self.assertEqual({i["id"] for i in self.listing("phone-verified")["items"]}, {str(self.uid)})
        self.assertIn(str(self.uid), {i["id"] for i in self.listing("verified")["items"]}, "a verified phone is a verified student")

    def test_phone_search_and_phone_filter_are_audited(self):
        before = self.audits("phone-directory-view", self.owner[0])
        self.assertEqual([i["id"] for i in self.listing("all", PHONE[-6:])["items"]], [str(self.uid)])
        self.listing("phone-verified")
        self.assertEqual(self.audits("phone-directory-view", self.owner[0]), before + 2)

    def test_full_number_only_in_the_owner_record_and_every_view_is_audited(self):
        d = self.worker("cms_student_detail", *self.owner, self.uid)
        self.assertEqual((d["phone"], d["phoneVerified"], d["methods"], d["email"]), (PHONE, True, ["phone-otp"], None))
        self.assertEqual(self.audits("view", self.uid), 1)
        self.assertRefused(lambda: self.worker("cms_student_detail", *self.who, self.uid), "42501")
        self.assertRefused(lambda: self.worker("cms_student_list", *self.who, "all", "", 0), "42501")

    def test_student_sees_own_profile_and_verified_number_through_the_data_api(self):
        prof = self.as_api(self.uid, self.who[2], "SELECT username, email FROM public.my_profile()")
        self.assertEqual(len(prof), 1, "a phone-only student has a profile row")
        self.assertIsNone(prof[0][1])
        me = self.as_api(self.uid, self.who[2], "SELECT public.my_identity()")[0][0]
        self.assertEqual((me["phone"], me["phoneVerified"], me["methods"], me["email"]), (PHONE, True, ["phone-otp"], None))
        self.assertRefused(lambda: self.as_api(self.uid, uuid.uuid4(), "SELECT public.my_identity()"), "PSU01")

    # ---------------------------------------------------------------- suspension (D62-6)
    def test_owner_suspension_locks_out_phone_and_neon_accounts_and_unsuspend_restores(self):
        self.assertRefused(lambda: self.worker("cms_student_suspend", *self.owner, self.uid, "x"), "PSU09")
        d = self.worker("cms_student_suspend", *self.owner, self.uid, "Chargeback under review")
        self.assertEqual((d["suspended"], d["suspension"]["kind"]), (True, "owner"))
        self.assertRefused(lambda: self.actor(self.who), "28000")  # its Auth0 session is revoked
        self.assertRefused(lambda: self.as_api(self.uid, self.who[2], "SELECT public.my_identity()"), "PSU01")
        self.assertEqual(self.sign_in("sms|phone1", PHONE)[0], "suspended")
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id = %s", self.uid)[0], 1, "nothing erased")

        u = self.existing()
        self.worker("cms_student_suspend", *self.owner, u, "Duplicate account")
        self.assertEqual(self.claim(u, self.make_session(u))[0], "suspended")

        self.worker("cms_student_unsuspend", *self.owner, self.uid, "Resolved with student")
        self.assertEqual(self.sign_in("sms|phone1", PHONE)[0], "ok")
        self.assertEqual((self.audits("suspend", self.uid), self.audits("unsuspend", self.uid)), (1, 1))

    def test_owner_cannot_be_suspended_and_students_cannot_suspend(self):
        self.assertRefused(lambda: self.worker("cms_student_suspend", *self.owner, self.owner[0], "test reason"), "PSU09")
        self.assertRefused(lambda: self.worker("cms_student_suspend", *self.who, self.uid, "test reason"), "42501")
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE authenticated")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT app_private.cms_student_suspend(%s, %s, %s, %s, 'x y z')", (*self.who, self.uid))

    def test_unlink_frees_the_number_ends_sessions_and_audits_a_masked_number(self):
        self.worker("cms_student_unlink_phone", *self.owner, self.uid, "Number reassigned by carrier")
        self.assertRefused(lambda: self.actor(self.who), "28000")
        details = self.row("SELECT details FROM cms.audit WHERE action = 'unlink-phone' AND target_id = %s", self.uid)[0]
        self.assertNotIn(PHONE, str(details))
        st, other, *_ = self.sign_in("sms|newowner", PHONE)
        self.assertEqual(st, "ok")
        self.assertNotEqual(other, self.uid, "the freed number never reaches the old account")
        self.assertRefused(lambda: self.worker("cms_student_unlink_phone", *self.owner, self.uid, "again please"), "PSU09")

    def test_student_deletion_request_suspends_revokes_unlinks_and_erases_nothing(self):
        r = self.as_api(self.uid, self.who[2], "SELECT public.request_account_deletion(%s)", ("please delete me",))[0][0]
        self.assertEqual(r, {"status": "suspended"})
        self.assertRefused(lambda: self.actor(self.who), "28000")
        self.assertIsNone(self.row("SELECT 1 FROM app_private.identity_link WHERE principal_id = %s", self.uid))
        self.assertEqual(self.row("SELECT kind FROM app_private.suspension WHERE principal_id = %s", self.uid)[0], "deletion-request")
        self.assertEqual(self.row("SELECT count(*) FROM cms.entitlements WHERE user_id = %s", self.uid)[0], 1)
        self.assertEqual(self.worker("cms_student_detail", *self.owner, self.uid)["suspension"]["kind"], "deletion-request")
        self.assertRefused(lambda: self.as_api(self.owner[0], self.owner[2], "SELECT public.request_account_deletion(NULL)"), "PSU09")

    # ---------------------------------------------------------------- course access and checkout data (D62-7)
    def test_owner_can_find_and_grant_access_to_a_phone_only_student(self):
        found = self.worker("cms_student_search", *self.owner, PHONE[-6:])
        self.assertEqual([f["id"] for f in found], [str(self.uid)])
        self.assertEqual(self.worker("cms_student_access", *self.owner, self.uid)["user"]["email"], None)
        paid = self.library()[0]
        self.worker("cms_grant_access", *self.owner, self.uid, paid["id"], None, "Scholarship approved")
        self.assertEqual(self.held(self.who, paid)[0], "owner-grant")
        self.assertIs(self.row("SELECT app_private.review_eligible(%s, %s)", self.uid, self.free["id"])[0], True)


if __name__ == "__main__":
    unittest.main()
