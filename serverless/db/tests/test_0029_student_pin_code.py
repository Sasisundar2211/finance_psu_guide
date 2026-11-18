"""SQL tests for migration 0029 — PIN Code on the student profile form (issue #47, DECISIONS.md D67).

Same harness as 0028 (every migration applied, Data API emulated). Proves: the PIN is required for new students and
validated server-side (six digits, first digit 1–9, stored as text); an invalid PIN saves nothing; existing students
who completed 0028 are asked only for the PIN and keep every other answer, entitlement, order and session; the D66
contract ("required" and the 4-argument save) is unchanged, so migrate-then-deploy and app rollback both work; owners
are never asked; only the current session writes its own row; the owner list and audited record show the PIN; the
rollback refuses once PINs exist and otherwise returns to the exact 0028 shapes.
"""
from pathlib import Path

import psycopg

from test_0028_student_profile_completion import GOOD, P as P28

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0029_student_pin_code.sql"
DOWN = DB / "rollback" / "0029_student_pin_code.down.sql"
PIN = "600001"


class P(P28):
    def save(self, who, pin=PIN, *args):
        return self.rpc(who, "complete_my_profile", *(args or GOOD), pin)

    def pin(self, uid):
        return self.row("SELECT pin_code FROM public.profiles WHERE user_id = %s", uid)[0]


class PinFormTests(P):
    def test_a_new_student_is_asked_for_the_pin(self):
        me = self.me(self.google_student())
        self.assertEqual((me["required"], me["pinCodeRequired"], me["pinCode"]), (True, True, None))

    def test_saving_stores_the_pin_as_text_and_clears_both_flags(self):
        s = self.login()
        self.assertEqual(self.save(s, " 110 001 "), "ok")                     # spaces ignored
        self.assertEqual(self.pin(s[0]), "110001")
        self.assertEqual(self.row("SELECT pg_typeof(pin_code)::text FROM public.profiles WHERE user_id = %s", s[0])[0], "text")
        me = self.me(s)
        self.assertEqual((me["required"], me["pinCodeRequired"], me["pinCode"]), (False, False, "110001"))
        self.assertIsInstance(me["pinCode"], str)

    def test_invalid_pins_are_refused_and_nothing_at_all_is_saved(self):
        s = self.login()
        for bad in ("012345", "000000", "60000", "6000011", "6000O1", "60-0001", "", None, "１２３４５６", "600001\n1"):
            with self.subTest(pin=bad):
                self.assertEqual(self.save(s, bad), "invalid_pin_code")
        self.assertEqual(self.stored(s[0]), (None,) * 5)                       # 0028 answers not written either
        self.assertIsNone(self.pin(s[0]))

    def test_a_valid_pin_with_another_bad_field_saves_nothing(self):
        s = self.login()
        self.assertEqual(self.save(s, PIN, "A", *GOOD[1:]), "invalid_name")
        self.assertEqual(self.save(s, PIN, GOOD[0], "12345", *GOOD[2:]), "invalid_mobile")
        self.assertIsNone(self.pin(s[0]))
        self.assertEqual(self.stored(s[0]), (None,) * 5)

    def test_the_table_rejects_a_bad_or_leading_zero_pin_even_without_the_function(self):
        s = self.login()
        for bad in ("012345", "60000", "abcdef"):
            with self.subTest(pin=bad), self.assertRaises(psycopg.errors.CheckViolation), self.connect() as c:
                c.execute("UPDATE public.profiles SET pin_code = %s WHERE user_id = %s", (bad, s[0]))

    def test_editing_later_changes_the_pin(self):
        s = self.login()
        self.save(s)
        self.assertEqual(self.save(s, "560034"), "ok")
        self.assertEqual(self.pin(s[0]), "560034")


class ExistingStudentTests(P):
    def test_a_student_who_completed_0028_is_asked_only_for_the_pin_and_keeps_everything(self):
        s = self.login()
        with self.connect() as c:
            c.execute("UPDATE public.profiles SET username = 'old_student' WHERE user_id = %s", (s[0],))
        self.assertEqual(self.complete(s, "Asha Verma", "9876543210", "CA", "YOUTUBE"), "ok")   # the D66 save
        course = self.course(title="AAI Finance Course Bundle")
        self.grant(s, course)
        before, answers = self.detail(s[0]), self.stored(s[0])
        nonce = self.row("SELECT active_session_nonce FROM public.profiles WHERE user_id = %s", s[0])[0]
        me = self.me(s)
        self.assertEqual((me["required"], me["pinCodeRequired"]), (False, True))   # D66 pages not asked; new pages ask
        self.assertEqual((me["fullName"], me["mobile"], me["qualification"], me["referralSource"]),
                         ("Asha Verma", "+919876543210", "CA", "YOUTUBE"))          # prefill for the PIN-only visit
        self.assertEqual(self.save(s, "400001", *answers[:2], *answers[2:4]), "ok")
        after = self.detail(s[0])
        self.assertEqual(self.stored(s[0]), answers)                                # first completion time kept
        self.assertEqual((after["username"], after["courses"], after["orders"]),
                         (before["username"], before["courses"], before["orders"]))
        self.assertEqual(self.row("SELECT active_session_nonce FROM public.profiles WHERE user_id = %s", s[0])[0], nonce)
        self.assertEqual((after["pinCode"], self.me(s)["pinCodeRequired"]), ("400001", False))


class BackwardCompatibilityTests(P):
    """The D66 pages keep working on a database that already has 0029 (migrate first, then deploy; or app rollback)."""

    def test_the_d66_save_and_required_flag_are_unchanged(self):
        s = self.login()
        self.assertTrue(self.me(s)["required"])
        self.assertEqual(self.complete(s), "ok")                    # 4-argument save, as D66 calls it
        me = self.me(s)
        self.assertFalse(me["required"])                            # so D66 never loops back to the form
        self.assertIsNone(self.pin(s[0]))
        self.assertEqual(self.complete(s, "Asha Verma", "7012345678", "CMA", "OTHER"), "ok")
        self.save(s)
        self.assertEqual(self.complete(s), "ok")                    # a D66 edit never clears a saved PIN
        self.assertEqual(self.pin(s[0]), PIN)

    def test_both_signatures_are_exposed_and_the_email_still_cannot_be_supplied(self):
        with self.connect() as c:
            sigs = sorted(r[0] for r in c.execute(
                "SELECT pg_get_function_identity_arguments(oid) FROM pg_proc "
                "WHERE proname = 'complete_my_profile' AND pronamespace = 'public'::regnamespace"))
        self.assertEqual(sigs, ["p_full_name text, p_mobile text, p_qualification text, p_referral text",
                                "p_full_name text, p_mobile text, p_qualification text, p_referral text, p_pin_code text"])


class AuthorizationTests(P):
    def test_only_the_current_session_may_save_a_pin(self):
        s = self.login()
        self.assertEqual(self.claim(s[0], self.make_session(s[0]))[0], "ok")
        self.assertEqual(self.rpc_err(s, "complete_my_profile", *GOOD, PIN), "PSU01")
        self.assertIsNone(self.pin(s[0]))

    def test_no_jwt_anonymous_and_worker_are_refused(self):
        s = self.login()
        self.assertEqual(self.rpc_err((None, None, s[2]), "complete_my_profile", *GOOD, PIN), "28000")
        self.assertEqual(self.rpc_err((None, None, None), "complete_my_profile", *GOOD, PIN, role="anonymous"), "42501")
        for schema in ("public", "app_private"):
            fn = f"{schema}.complete_my_profile(text, text, text, text, text)"
            for role in ("psu_worker", "anonymous"):
                with self.subTest(fn=fn, role=role):
                    self.assertFalse(self.row("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, fn)[0])

    def test_a_student_only_writes_their_own_pin(self):
        a, b = self.login(), self.login()
        self.save(b, "682001")
        self.save(a, "110001")
        self.assertEqual((self.pin(a[0]), self.pin(b[0])), ("110001", "682001"))
        self.assertEqual(self.rpc_err((a[0], a[1], b[2]), "complete_my_profile", *GOOD, "999999"), "PSU01")
        self.assertEqual(self.pin(b[0]), "682001")

    def test_owners_are_never_asked(self):
        me = self.me(self.owner)
        self.assertEqual((me["required"], me["pinCodeRequired"]), (False, False))


class OwnerDirectoryTests(P):
    def test_the_list_and_audited_record_show_the_pin(self):
        s = self.google_student("Asha", "pin-a@example.com")
        self.save(s, "600001")
        self.google_student("Bala", "pin-b@example.com")
        items = {i["email"]: i for i in self.listing("all", "pin-")["items"]}
        self.assertEqual((items["pin-a@example.com"]["pinCode"], items["pin-b@example.com"]["pinCode"]), ("600001", None))
        audits = lambda: self.row("SELECT count(*) FROM cms.audit WHERE target = 'student' AND target_id = %s", s[0])[0]
        before = audits()
        self.assertEqual(self.detail(s[0])["pinCode"], "600001")
        self.assertEqual(audits(), before + 1)

    def test_a_student_cannot_read_the_directory_or_a_record(self):
        s = self.login()
        self.assertEqual(self.err("cms_student_list", "all", None, 0, who=s)[0], "42501")
        self.assertEqual(self.err("cms_student_detail", self.owner[0], who=s)[0], "42501")


class RollbackRefusesWithPinsTests(P):
    def test_down_refuses_while_pins_exist_and_keeps_them(self):
        s = self.login()
        self.save(s)
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("rollback refused", ctx.exception.diag.message_primary)
        self.assertEqual(self.pin(s[0]), PIN)


class RollbackTests(P):
    def test_down_restores_0028_and_keeps_0028_answers_then_up_reapplies(self):
        s = self.login()
        self.assertEqual(self.complete(s), "ok")                    # 0028 answers survive a 0029 rollback
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('public.complete_my_profile(text, text, text, text, text)')")[0])
        self.assertIsNone(self.row("SELECT 1 FROM information_schema.columns WHERE table_name = 'profiles' AND column_name = 'pin_code'"))
        self.assertNotIn("pinCodeRequired", self.me(s))
        self.assertNotIn("pinCode", self.detail(s[0]))
        self.assertNotIn("pinCode", self.listing("all")["items"][0])
        self.assertEqual(self.stored(s[0])[:4], ("Asha Verma", "+919876543210", "CA", "YOUTUBE"))
        self.run_as_owner(UP)
        self.assertEqual(self.save(s), "ok")
        self.assertEqual(self.detail(s[0])["pinCode"], PIN)


if __name__ == "__main__":
    import unittest
    unittest.main()
