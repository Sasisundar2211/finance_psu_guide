"""SQL tests for migration 0018 — the D38 collection gate in the database (REQ-ANALYTICS-01; D38-3, D38-13).

Same harness as 0017: every migration applied, student calls made the way the Data API makes them. After 0018 the
optional About-you answers, course reviews and feedback are refused with 42501 permission denied (not by a check
inside the function); db/activation/d38_collection_on.sql re-grants exactly those three RPCs and
d38_collection_off.sql revokes them again without touching stored data.
"""
import unittest
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0017_owner_analytics import Case as Activated
from test_0008_cms_content import C0Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0018_d38_collection_gate.sql"
DOWN = DB / "rollback" / "0018_d38_collection_gate.down.sql"
ON = DB / "activation" / "d38_collection_on.sql"
OFF = DB / "activation" / "d38_collection_off.sql"
WRITES = ("public.set_my_demographics(text,text,text)", "public.submit_review(uuid,integer,text)",
          "public.submit_feedback(text,text)", "app_private.set_my_demographics(text,text,text)",
          "app_private.submit_review(uuid,integer,text)", "app_private.submit_feedback(text,text)")


class GateTests(C0Case):
    rpc = Activated.rpc

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def tearDown(self):
        self.run_as_owner(OFF)   # every test starts and ends in the shipped (gated) state
        super().tearDown()

    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("TRUNCATE cms.reviews, cms.feedback")
            c.execute("UPDATE public.profiles SET age_bracket = NULL, employment_status = NULL, exam_interest = NULL")
        self.c, _, _ = self.outline()

    def can_execute(self):
        return {fn: self.row("SELECT has_function_privilege('authenticated', %s, 'EXECUTE')", fn)[0] for fn in WRITES}

    def denied(self, who, fn, *args):
        with self.assertRaises(psycopg.Error) as ctx:
            self.rpc(who, fn, *args)
        self.assertEqual(ctx.exception.sqlstate, "42501")
        self.assertIn("permission denied for function", ctx.exception.diag.message_primary)

    def submit_all(self, s):
        self.rpc(s, "set_my_demographics", "AGE_18_24", "STUDENT", None)
        self.rpc(s, "submit_review", self.c["id"], 5, "Useful")
        self.rpc(s, "submit_feedback", "CONTENT", "Topic 9 typo")

    def test_shipped_state_refuses_the_three_writes_for_a_valid_verified_student(self):
        self.assertEqual(set(self.can_execute().values()), {False})
        s = self.login()
        self.denied(s, "set_my_demographics", "AGE_18_24", None, None)
        self.denied(s, "submit_review", self.c["id"], 5, "")
        self.denied(s, "submit_feedback", "OTHER", "hello")
        self.assertEqual(self.row("SELECT count(*) FROM cms.reviews")[0] + self.row("SELECT count(*) FROM cms.feedback")[0], 0)

    def test_reads_owner_reporting_and_moderation_stay_available(self):
        s = self.login()
        self.assertIsNone(self.rpc(s, "my_demographics")["ageBracket"])
        self.assertIsNone(self.rpc(s, "my_review", self.c["id"]))
        self.assertTrue(self.row("SELECT has_function_privilege('psu_worker', "
                                 "'app_private.cms_owner_analytics(uuid,uuid,uuid,date,date)', 'EXECUTE')")[0])
        self.assertEqual(self.worker("cms_public_reviews", self.c["id"])["count"], 0)

    def test_activation_allows_them_and_deactivation_refuses_again_keeping_data(self):
        self.run_as_owner(ON)
        self.assertEqual(set(self.can_execute().values()), {True})
        s = self.login()
        self.submit_all(s)
        self.run_as_owner(OFF)
        self.denied(s, "submit_feedback", "OTHER", "again")
        self.assertEqual(self.row("SELECT count(*) FROM cms.feedback")[0], 1)
        self.assertEqual(self.row("SELECT count(*) FROM cms.reviews")[0], 1)
        self.assertEqual(self.rpc(s, "my_demographics")["ageBracket"], "AGE_18_24")

    def test_activation_files_are_idempotent_and_match_the_rollback(self):
        for path in (ON, ON, OFF, OFF):
            self.run_as_owner(path)
        grant = ON.read_text(encoding="utf-8").split("GRANT", 1)[1]
        self.assertIn(grant.strip(), DOWN.read_text(encoding="utf-8"))
        revoke = OFF.read_text(encoding="utf-8").split("REVOKE", 1)[1]
        self.assertIn(revoke.strip(), UP.read_text(encoding="utf-8"))

    def test_down_restores_0017_grants_and_up_gates_again(self):
        later = unwind(self.run_as_owner, "0018")
        self.run_as_owner(DOWN)
        self.assertEqual(set(self.can_execute().values()), {True})
        self.run_as_owner(UP)
        rewind(self.run_as_owner, later)
        self.assertEqual(set(self.can_execute().values()), {False})


if __name__ == "__main__":
    unittest.main()
