"""SQL tests for migration 0028 — student profile completion after sign-up (DECISIONS.md D63).

Same harness as 0019/0024: throwaway local PG 18, every migration applied as the non-superuser owner. Student RPCs run
the way the Data API runs them (authenticator → SET ROLE authenticated, JWT claims + x-psu-session header); owner
functions run as psu_worker with the (user, session, nonce) proof, like the Worker.

Proves: prefill and read-only e-mail; server-side validation of every field; mobile normalised to E.164; current session
only (stale nonce, no JWT, anonymous, worker all refused); students only ever touch their own row; existing students keep
username, entitlements, orders and session; owners are never asked; the owner list shows the fields with the mobile
masked and the audited record shows it in full; rollback refuses to drop given answers and otherwise down/up cleanly.
"""
import json
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg

from test_0019_owner_student_details import Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0028_student_profile_completion.sql"
DOWN = DB / "rollback" / "0028_student_profile_completion.down.sql"
GOOD = ("Asha Verma", "98765 43210", "CA", "YOUTUBE")


class P(Case):
    def rpc(self, who, fn, *args):
        ph = ", ".join(["%s"] * len(args))
        return self.as_api(who[0], who[2], f"SELECT public.{fn}({ph})", args)[0][0]

    def rpc_err(self, who, fn, *args, role="authenticated"):
        ph = ", ".join(["%s"] * len(args))
        with self.assertRaises(psycopg.Error) as ctx:
            self.as_api(who[0], who[2], f"SELECT public.{fn}({ph})", args, role=role)
        return ctx.exception.sqlstate

    def me(self, who):
        return self.rpc(who, "my_student_profile")

    def complete(self, who, *args):
        return self.rpc(who, "complete_my_profile", *(args or GOOD))

    def stored(self, uid):
        return self.row("SELECT full_name, mobile, qualification, referral_source, profile_completed_at "
                        "FROM public.profiles WHERE user_id = %s", uid)

    def google_student(self, name="Asha Verma", email=None):
        """A Google-created account: Neon Auth stores Google's profile name and a verified e-mail."""
        who = self.login()
        with self.connect() as c:
            c.execute('UPDATE neon_auth."user" SET name = %s, email = coalesce(%s, email) WHERE id = %s',
                      (name, email, who[0]))
        return who

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))


class StudentFormTests(P):
    def test_a_new_google_student_is_asked_with_name_prefilled_and_email_from_the_identity(self):
        s = self.google_student("  Asha Verma ", "asha.g@example.com")
        me = self.me(s)
        self.assertEqual((me["fullName"], me["email"], me["required"]), ("Asha Verma", "asha.g@example.com", True))
        self.assertEqual((me["mobile"], me["qualification"], me["referralSource"], me["completedAt"]), (None,) * 4)

    def test_completing_stores_every_field_and_the_mobile_as_e164(self):
        s = self.google_student()
        self.assertEqual(self.complete(s, "  Asha   K  Verma ", "098765-43210", "MBA_FINANCE", "FRIEND"), "ok")
        full_name, mobile, qual, ref, at = self.stored(s[0])
        self.assertEqual((full_name, mobile, qual, ref), ("Asha K Verma", "+919876543210", "MBA_FINANCE", "FRIEND"))
        self.assertIsNotNone(at)
        me = self.me(s)
        self.assertFalse(me["required"])
        self.assertEqual((me["fullName"], me["mobile"]), ("Asha K Verma", "+919876543210"))

    def test_every_accepted_mobile_form_normalises_to_the_same_number(self):
        s = self.login()
        for raw in ("9876543210", "09876543210", "919876543210", "+91 98765 43210", "+91-98765-43210"):
            with self.subTest(raw=raw):
                self.assertEqual(self.complete(s, "Ravi", raw, "BCOM", "GOOGLE"), "ok")
                self.assertEqual(self.stored(s[0])[1], "+919876543210")

    def test_invalid_fields_are_refused_by_the_server_and_nothing_is_saved(self):
        s = self.login()
        cases = [
            (("", *GOOD[1:]), "invalid_name"), (("A", *GOOD[1:]), "invalid_name"), (("   ", *GOOD[1:]), "invalid_name"),
            (("12345", *GOOD[1:]), "invalid_name"), (("x" * 101, *GOOD[1:]), "invalid_name"),
            (("Asha\u0007V", *GOOD[1:]), "invalid_name"), ((None, *GOOD[1:]), "invalid_name"),
            ((GOOD[0], "12345", *GOOD[2:]), "invalid_mobile"), ((GOOD[0], "5876543210", *GOOD[2:]), "invalid_mobile"),
            ((GOOD[0], "+14155550100", *GOOD[2:]), "invalid_mobile"), ((GOOD[0], "98765432100", *GOOD[2:]), "invalid_mobile"),
            ((GOOD[0], "abcdefghij", *GOOD[2:]), "invalid_mobile"), ((GOOD[0], None, *GOOD[2:]), "invalid_mobile"),
            ((*GOOD[:2], "PHD", GOOD[3]), "invalid_qualification"), ((*GOOD[:2], None, GOOD[3]), "invalid_qualification"),
            ((*GOOD[:2], "ca", GOOD[3]), "invalid_qualification"),
            ((*GOOD[:3], "TV"), "invalid_referral"), ((*GOOD[:3], None), "invalid_referral"),
        ]
        for args, code in cases:
            with self.subTest(args=args):
                self.assertEqual(self.complete(s, *args), code)
        self.assertEqual(self.stored(s[0]), (None,) * 5)
        self.assertTrue(self.me(s)["required"])

    def test_editing_later_updates_answers_and_keeps_the_first_completion_time(self):
        s = self.login()
        self.complete(s)
        first = self.stored(s[0])[4]
        self.assertEqual(self.complete(s, "Asha Verma", "7012345678", "CMA", "OTHER"), "ok")
        self.assertEqual(self.stored(s[0]), ("Asha Verma", "+917012345678", "CMA", "OTHER", first))

    def test_the_table_itself_rejects_bad_values_even_without_the_function(self):
        s = self.login()
        for col, val in (("mobile", "9876543210"), ("qualification", "PHD"), ("referral_source", "TV"), ("full_name", "A")):
            with self.subTest(col=col), self.assertRaises(psycopg.errors.CheckViolation):
                with self.connect() as c:
                    c.execute(f"UPDATE public.profiles SET {col} = %s WHERE user_id = %s", (val, s[0]))
        with self.assertRaises(psycopg.errors.CheckViolation), self.connect() as c:   # complete needs all four
            c.execute("UPDATE public.profiles SET profile_completed_at = now() WHERE user_id = %s", (s[0],))

    def test_the_email_cannot_be_supplied_or_changed_through_the_form(self):
        sig = self.row("SELECT pg_get_function_identity_arguments('public.complete_my_profile(text, text, text, text)'::regprocedure)")[0]
        self.assertEqual(sig, "p_full_name text, p_mobile text, p_qualification text, p_referral text")
        s = self.google_student(email="fixed@example.com")
        self.complete(s, "fixed@example.com", "9876543210", "CA", "GOOGLE")   # an e-mail typed as a name is just a name
        self.assertEqual(self.row('SELECT email FROM neon_auth."user" WHERE id = %s', s[0])[0], "fixed@example.com")


class AuthorizationTests(P):
    def test_only_the_current_session_may_read_or_save(self):
        s = self.login()
        newer = self.make_session(s[0])
        self.assertEqual(self.claim(s[0], newer)[0], "ok")                 # signed in elsewhere: s is displaced
        self.assertEqual(self.rpc_err(s, "my_student_profile"), "PSU01")
        self.assertEqual(self.rpc_err(s, "complete_my_profile", *GOOD), "PSU01")
        self.assertEqual(self.stored(s[0]), (None,) * 5)

    def test_no_jwt_anonymous_and_worker_are_refused(self):
        s = self.login()
        self.assertEqual(self.rpc_err((None, None, s[2]), "my_student_profile"), "28000")
        self.assertEqual(self.rpc_err((None, None, None), "complete_my_profile", *GOOD, role="anonymous"), "42501")
        for fn in ("my_student_profile()", "complete_my_profile(text, text, text, text)"):
            for schema in ("public", "app_private"):
                with self.subTest(fn=fn, schema=schema):
                    self.assertFalse(self.row("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE')", f"{schema}.{fn}")[0])
                    self.assertFalse(self.row("SELECT has_function_privilege('anonymous', %s, 'EXECUTE')", f"{schema}.{fn}")[0])

    def test_a_student_only_ever_reads_and_writes_their_own_row(self):
        a, b = self.google_student("Asha", "a-iso@example.com"), self.google_student("Bala", "b-iso@example.com")
        self.complete(b, "Bala R", "9123456789", "CS", "TELEGRAM")
        self.assertEqual(self.me(a)["email"], "a-iso@example.com")
        self.assertIsNone(self.me(a)["mobile"])
        self.assertEqual(self.complete(a), "ok")
        self.assertEqual(self.stored(b[0])[:4], ("Bala R", "+919123456789", "CS", "TELEGRAM"))   # untouched by a
        # a's JWT with b's nonce is not b's session (0001): refused, b unchanged.
        self.assertEqual(self.rpc_err((a[0], a[1], b[2]), "complete_my_profile", *GOOD), "PSU01")
        self.assertEqual(self.stored(b[0])[:4], ("Bala R", "+919123456789", "CS", "TELEGRAM"))

    def test_students_have_no_direct_table_access(self):
        s = self.login()
        with self.assertRaises(psycopg.Error) as ctx:
            self.as_api(s[0], s[2], "UPDATE public.profiles SET mobile = '+919876543210' WHERE user_id = %s", (s[0],))
        self.assertEqual(ctx.exception.sqlstate, "42501")

    def test_owners_are_never_asked(self):
        me = self.me(self.owner)
        self.assertFalse(me["required"])
        self.assertIsNone(me["completedAt"])


class ExistingStudentTests(P):
    def test_an_existing_student_keeps_username_access_orders_and_session(self):
        s = self.login()
        with self.connect() as c:
            c.execute("UPDATE public.profiles SET username = 'old_student' WHERE user_id = %s", (s[0],))
        course = self.course(title="AAI Finance Course Bundle")
        self.grant(s, course, expires=datetime.now(timezone.utc) + timedelta(days=30))
        plan = self.w("cms_create_plan", course["id"], json.dumps({"validityDays": 30, "pricePaise": 49900, "onSale": True}))
        with self.connect() as c:
            c.execute("INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, product_title, "
                      "validity_days, amount_paise, currency, status, razorpay_order_id) "
                      "VALUES (%s, 'course', %s, %s, 'Bundle', 30, 49900, 'INR', 'created', 'order_TEST0028')",
                      (s[0], course["id"], plan["id"]))
        before = self.detail(s[0])
        nonce = self.row("SELECT active_session_nonce FROM public.profiles WHERE user_id = %s", s[0])[0]
        self.assertTrue(self.me(s)["required"])                              # prompted for the missing answers
        self.assertEqual(self.complete(s), "ok")
        after = self.detail(s[0])
        self.assertEqual((after["username"], after["courses"], after["orders"]),
                         (before["username"], before["courses"], before["orders"]))
        self.assertTrue(after["courses"][0]["active"])
        self.assertEqual([o["status"] for o in after["orders"]], ["created"])   # order history intact
        self.assertEqual(self.row("SELECT active_session_nonce FROM public.profiles WHERE user_id = %s", s[0])[0], nonce)
        self.assertEqual(self.row("SELECT count(*) FROM public.profiles WHERE user_id = %s", s[0])[0], 1)   # no duplicate


class OwnerDirectoryTests(P):
    def test_the_list_shows_all_five_fields_with_the_mobile_masked(self):
        s = self.google_student("Asha", "dir-a@example.com")
        self.complete(s, "Asha Verma", "9876543210", "CA", "YOUTUBE")
        self.google_student("Bala", "dir-b@example.com")                    # not completed yet
        items = {i["email"]: i for i in self.listing("all", "dir-")["items"]}
        a, b = items["dir-a@example.com"], items["dir-b@example.com"]
        self.assertEqual((a["fullName"], a["mobile"], a["qualification"], a["referralSource"], a["profileComplete"]),
                         ("Asha Verma", "•••••••••3210", "CA", "YOUTUBE", True))
        self.assertEqual((b["fullName"], b["mobile"], b["profileComplete"]), (None, None, False))
        self.assertNotIn("9876543210", str(self.listing("all", "dir-")))

    def test_search_matches_the_profile_name_and_mobile_and_is_audited(self):
        s = self.google_student("G Name", "srch@example.com")
        self.complete(s, "Kavya Iyer", "9988776655", "CMA", "LINKEDIN")
        count = lambda: self.row("SELECT count(*) FROM cms.audit WHERE action = 'phone-directory-view'")[0]
        before = count()
        self.assertEqual(self.emails(self.listing("all", "kavya")), ["srch@example.com"])
        self.assertEqual(self.emails(self.listing("all", "88776655")), ["srch@example.com"])
        self.assertEqual(count(), before + 2)

    def test_the_audited_record_shows_the_full_mobile_and_every_field(self):
        s = self.google_student("Asha", "rec@example.com")
        self.complete(s, "Asha Verma", "9876543210", "PURSUING", "INSTAGRAM")
        audits = lambda: self.row("SELECT count(*) FROM cms.audit WHERE target = 'student' AND target_id = %s", s[0])[0]
        before = audits()
        d = self.detail(s[0])
        self.assertEqual((d["fullName"], d["email"], d["mobile"], d["qualification"], d["referralSource"]),
                         ("Asha Verma", "rec@example.com", "+919876543210", "PURSUING", "INSTAGRAM"))
        self.assertIsNotNone(d["profileCompletedAt"])
        self.assertEqual(audits(), before + 1)

    def test_a_student_cannot_read_the_directory_or_a_record(self):
        s = self.login()
        self.assertEqual(self.err("cms_student_list", "all", None, 0, who=s)[0], "42501")
        self.assertEqual(self.err("cms_student_detail", self.owner[0], who=s)[0], "42501")


class RollbackRefusesWithAnswersTests(P):
    def test_down_refuses_while_answers_exist_and_keeps_them(self):
        s = self.login()
        self.complete(s)
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("rollback refused", ctx.exception.diag.message_primary)
        self.assertEqual(self.stored(s[0])[:4], ("Asha Verma", "+919876543210", "CA", "YOUTUBE"))
        self.assertEqual(self.complete(s), "ok")                            # still fully applied


class RollbackTests(P):
    def test_down_restores_the_0024_directory_and_up_reapplies(self):
        s = self.login()
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('public.my_student_profile()')")[0])
        self.assertIsNone(self.row("SELECT 1 FROM information_schema.columns WHERE table_name = 'profiles' AND column_name = 'mobile'"))
        item = self.listing("all")["items"][0]
        self.assertNotIn("fullName", item)
        self.assertIn("phone", item)                                        # 0024 shape
        self.assertNotIn("mobile", self.detail(s[0]))
        self.run_as_owner(UP)
        self.assertEqual(self.complete(s), "ok")
        self.assertEqual(self.listing("all", self.row('SELECT email FROM neon_auth."user" WHERE id = %s', s[0])[0])["items"][0]["mobile"],
                         "•••••••••3210")


if __name__ == "__main__":
    unittest.main()
