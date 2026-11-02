"""SQL tests for migration 0024 — owner-only verified-phone directory (DECISIONS.md D57).

Proves, with and without the plugin's columns: only verified numbers are listed; rows are masked in the database; a view is audited;
students and the worker without an owner proof are refused; a malformed number never leaks; the record stays the audited way to a
full number; rollback.
"""
import unittest
from pathlib import Path

import psycopg

from test_0019_owner_student_details import Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0024_owner_phone_directory.sql"
DOWN = DB / "rollback" / "0024_owner_phone_directory.down.sql"
FLT = "phone-verified"


class Phones(Case):
    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute('ALTER TABLE neon_auth."user" ADD COLUMN IF NOT EXISTS "phoneNumber" text, ADD COLUMN IF NOT EXISTS "phoneNumberVerified" boolean')
            c.execute('UPDATE neon_auth."user" SET "phoneNumber" = NULL, "phoneNumberVerified" = NULL')

    def tearDown(self):
        with self.connect() as c:
            c.execute('ALTER TABLE neon_auth."user" DROP COLUMN IF EXISTS "phoneNumber", DROP COLUMN IF EXISTS "phoneNumberVerified"')

    def phone(self, sid, number, verified):
        with self.connect() as c:
            c.execute('UPDATE neon_auth."user" SET "phoneNumber" = %s, "phoneNumberVerified" = %s WHERE id = %s', (number, verified, sid))

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_only_verified_numbers_are_listed_and_every_row_is_masked_in_the_database(self):
        yes = self.student("pv-yes@example.com")
        no = self.student("pv-no@example.com")
        self.phone(yes, "+919876543210", True)
        self.phone(no, "+919876500000", False)
        out = self.listing(FLT)
        self.assertEqual(self.emails(out), ["pv-yes@example.com"])
        self.assertEqual(out["items"][0]["phone"], "•••••••••3210")
        self.assertTrue(out["items"][0]["phoneVerified"])
        everyone = {i["email"]: i for i in self.listing("all", "pv-")["items"]}
        self.assertEqual(everyone["pv-no@example.com"]["phone"], "•••••••••0000")
        self.assertFalse(everyone["pv-no@example.com"]["phoneVerified"])
        self.assertNotIn("9876543210", str(self.listing("all", "pv-")))

    def test_a_malformed_number_never_leaks(self):
        s = self.student("pv-bad@example.com")
        self.phone(s, "9876543210", True)
        self.assertEqual(self.listing(FLT)["items"][0]["phone"], "••••")

    def test_a_view_is_audited_and_a_plain_list_is_not(self):
        count = lambda: self.row("SELECT count(*) FROM cms.audit WHERE action = 'phone-directory-view'")[0]
        before = count()
        self.listing("all")
        self.assertEqual(count(), before)
        self.listing(FLT)
        self.assertEqual(count(), before + 1)
        self.listing("all", "+9198")
        self.assertEqual(count(), before + 2)
        details = self.row("SELECT details::text FROM cms.audit WHERE action = 'phone-directory-view' ORDER BY id DESC LIMIT 1")[0]
        self.assertNotIn("9198", details)

    def test_a_student_is_refused(self):
        student = self.login()
        self.assertEqual(self.err("cms_student_list", FLT, None, 0, who=student)[0], "42501")

    def test_the_mask_function_is_not_callable_by_any_role_directly(self):
        for role in ("anonymous", "authenticated", "psu_worker"):
            self.assertFalse(self.row("SELECT has_function_privilege(%s, 'app_private.cms_mask_phone(text)', 'EXECUTE')", role)[0], role)

    def test_the_full_number_is_only_in_the_audited_record(self):
        s = self.student("pv-record@example.com")
        self.phone(s, "+919812345678", True)
        before = self.row("SELECT count(*) FROM cms.audit WHERE target = 'student' AND target_id = %s", s)[0]
        self.assertEqual(self.detail(s)["phone"], "+919812345678")
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'student' AND target_id = %s", s)[0], before + 1)

    def test_without_the_plugin_columns_the_filter_is_empty_not_an_error(self):
        self.tearDown()
        out = self.listing(FLT)
        self.assertEqual((out["total"], out["items"]), (0, []))
        self.assertIsNone(self.listing("all")["items"][0]["phone"])

    def test_down_restores_the_0019_listing_and_up_reapplies(self):
        self.run_as_owner(DOWN)
        self.assertEqual(self.err("cms_student_list", FLT, None, 0)[1], "INVALID_FILTER")
        self.run_as_owner(UP)
        self.assertEqual(self.listing(FLT)["filter"], FLT)


if __name__ == "__main__":
    unittest.main()
