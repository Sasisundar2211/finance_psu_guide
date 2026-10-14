"""SQL tests for migration 0019 — owner student directory filters and read-only student details (D44).

Same harness as 0008/0017: throwaway local PG 18, every migration applied as the non-superuser owner; owner functions
run as psu_worker with the (user, session, nonce) proof, exactly like the Worker.
"""
import json
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0008_cms_content import C0Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0019_owner_student_details.sql"
DOWN = DB / "rollback" / "0019_owner_student_details.down.sql"
SECRET_KEYS = {"password", "token", "accessToken", "refreshToken", "idToken", "sessionId", "nonce",
               "active_session_nonce", "activeSessionNonce", "ipAddress", "userAgent", "razorpay_order_id",
               "razorpay_payment_id", "razorpayOrderId", "razorpayPaymentId"}


def keys(obj):
    """Every key anywhere in a JSON value."""
    if isinstance(obj, dict):
        return set(obj) | set().union(*(keys(v) for v in obj.values()))
    if isinstance(obj, list):
        return set().union(*(keys(v) for v in obj)) if obj else set()
    return set()


class Case(C0Case):
    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("DELETE FROM cms.audit WHERE target = 'student'")

    def student(self, email, name="Student", verified=True, created=None):
        with self.connect() as c:
            return c.execute('INSERT INTO neon_auth."user" (email, name, "emailVerified", "createdAt") '
                             "VALUES (%s, %s, %s, %s) RETURNING id",
                             (email, name, verified, created or datetime.now(timezone.utc))).fetchone()[0]

    def listing(self, flt="all", q=None, offset=0, who=None):
        return self.w("cms_student_list", flt, q, offset, who=who)

    def emails(self, out):
        return [i["email"] for i in out["items"]]

    def detail(self, sid, who=None):
        return self.w("cms_student_detail", sid, who=who)


class ListTests(Case):
    def test_verified_filter_matches_the_analytics_tile_exactly(self):
        tag = "vf" + self.id()[-6:]
        a = self.student(f"{tag}-a@example.com", verified=True)
        self.student(f"{tag}-b@example.com", verified=False)
        out = self.listing("verified", tag)
        self.assertEqual(self.emails(out), [f"{tag}-a@example.com"])
        self.assertTrue(all(i["emailVerified"] and not i["isOwner"] for i in self.listing("verified")["items"]))
        today = self.row("SELECT app_private.analytics_today()")[0]
        tile = self.w("cms_owner_analytics", today, today)["kpis"]["verifiedStudents"]
        self.assertEqual(self.listing("verified")["total"], tile)
        self.assertNotIn(str(self.owner[0]), [i["id"] for i in self.listing("verified")["items"]])   # owners excluded
        self.assertIn(str(a), [i["id"] for i in out["items"]])

    def test_today_filter_is_the_ist_calendar_day_and_matches_the_tile(self):
        tag = "td" + self.id()[-6:]
        today = self.row("SELECT app_private.analytics_today()")[0]
        start = self.row("SELECT %s::date::timestamp AT TIME ZONE 'Asia/Kolkata'", today)[0]
        self.student(f"{tag}-start@example.com", created=start)                          # 00:00 IST today
        self.student(f"{tag}-before@example.com", created=start - timedelta(seconds=1))  # 23:59:59 IST yesterday
        self.student(f"{tag}-unverified@example.com", verified=False, created=start + timedelta(hours=1))
        self.assertEqual(sorted(self.emails(self.listing("today", tag))),
                         [f"{tag}-start@example.com", f"{tag}-unverified@example.com"])
        tile = self.w("cms_owner_analytics", today, today)["kpis"]["registrationsToday"]
        self.assertEqual(self.listing("today")["total"], tile)

    def test_search_by_email_or_name_case_insensitive_with_literal_wildcards(self):
        tag = "se" + self.id()[-6:]
        self.student(f"{tag}-x@example.com", name="Priya Sharma")
        self.student(f"{tag}-y@example.com", name="Arun")
        self.assertEqual(self.emails(self.listing("all", f"{tag}-X")), [f"{tag}-x@example.com"])
        self.assertEqual(self.emails(self.listing("all", "PRIYA SHAR")), [f"{tag}-x@example.com"])
        self.assertEqual(self.listing("all", "%_%")["items"], [])      # % and _ are literal, not wildcards

    def test_newest_first_pagination_with_a_stable_total(self):
        tag = "pg" + self.id()[-6:]
        base = datetime.now(timezone.utc) - timedelta(days=3)
        for n in range(30):
            self.student(f"{tag}-{n:02d}@example.com", created=base + timedelta(minutes=n))
        p1, p2 = self.listing("all", tag, 0), self.listing("all", tag, 25)
        self.assertEqual((p1["total"], p2["total"], p1["limit"]), (30, 30, 25))
        self.assertEqual(len(p1["items"]) + len(p2["items"]), 30)
        self.assertEqual(self.emails(p1)[0], f"{tag}-29@example.com")
        self.assertEqual(self.emails(p2)[-1], f"{tag}-00@example.com")

    def test_invalid_input_refused(self):
        for args in (("everyone", None, 0), ("all", "x", 0), ("all", "y" * 255, 0), ("all", None, -1), ("all", None, None)):
            with self.subTest(args=args):
                self.assertEqual(self.err("cms_student_list", *args)[0], "PSU09")


class DetailTests(Case):
    def test_detail_shows_recorded_fields_and_not_recorded_ones_as_null(self):
        sid = self.student("detail@example.com", name="  Meera Iyer  ", verified=False)
        d = self.detail(sid)
        self.assertEqual((d["email"], d["name"], d["emailVerified"]), ("detail@example.com", "Meera Iyer", False))
        # This auth schema has no phone column (D35 plugin not enabled): reported as not recorded, never invented.
        self.assertEqual((d["phoneRecorded"], d["phone"], d["phoneVerified"]), (False, None, None))
        self.assertIsNone(d["lastSignInAt"])            # never signed in → no claimed session
        self.assertEqual((d["suspended"], d["isOwner"], d["courses"], d["mocks"], d["orders"]), (False, False, [], [], []))

    def test_phone_is_shown_exactly_when_the_auth_schema_records_it(self):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:   # what D35's plugin adds
            c.execute('ALTER TABLE neon_auth."user" ADD COLUMN "phoneNumber" text, ADD COLUMN "phoneNumberVerified" boolean')
        try:
            a = self.student("phone-a@example.com")
            b = self.student("phone-b@example.com")
            with self.connect() as c:
                c.execute('UPDATE neon_auth."user" SET "phoneNumber" = %s, "phoneNumberVerified" = false WHERE id = %s',
                          ("+919876543210", a))
            da, db = self.detail(a), self.detail(b)
            self.assertEqual((da["phoneRecorded"], da["phone"], da["phoneVerified"]), (True, "+919876543210", False))
            self.assertEqual((db["phoneRecorded"], db["phone"]), (True, None))             # no number → None, not b's
            self.assertEqual(self.emails(self.listing("all", "98765432")), ["phone-a@example.com"])
        finally:
            with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
                c.execute('ALTER TABLE neon_auth."user" DROP COLUMN "phoneNumber", DROP COLUMN "phoneNumberVerified"')

    def test_courses_mocks_orders_and_last_sign_in_from_the_existing_records(self):
        s = self.login()
        c = self.course(title="AAI Finance Course Bundle")
        self.grant(s, c, expires=datetime.now(timezone.utc) + timedelta(days=30))
        plan = self.w("cms_create_plan", c["id"], json.dumps({"validityDays": 30, "pricePaise": 49900, "onSale": True}))
        with self.connect() as conn:
            conn.execute("INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, product_title, "
                         "validity_days, amount_paise, currency, status, razorpay_order_id) "
                         "VALUES (%s, 'course', %s, %s, 'AAI Finance Course Bundle', 30, 49900, 'INR', 'created', 'order_SECRETX')",
                         (s[0], c["id"], plan["id"]))
        d = self.detail(s[0])
        self.assertEqual([x["courseTitle"] for x in d["courses"]], ["AAI Finance Course Bundle"])
        self.assertTrue(d["courses"][0]["active"] and d["courses"][0]["expiresAt"])
        self.assertEqual([(o["product"], o["amountPaise"], o["status"]) for o in d["orders"]],
                         [("AAI Finance Course Bundle", 49900, "created")])
        self.assertIsNotNone(d["lastSignInAt"])         # login() claims a session
        self.assertNotIn("order_SECRETX", json.dumps(d))

    def test_no_secret_or_session_material_in_any_response(self):
        s = self.login()
        out = json.dumps(self.detail(s[0])) + json.dumps(self.listing("all"))
        self.assertFalse(keys(json.loads(json.dumps(self.detail(s[0])))) & SECRET_KEYS)
        self.assertFalse(keys(self.listing("all")) & SECRET_KEYS)
        self.assertNotIn(str(s[2]), out)                 # the student's session nonce
        self.assertNotIn(str(s[1]), out)                 # the student's session id

    def test_every_view_is_audited_for_the_owner(self):
        sid = self.student("audited@example.com")
        self.detail(sid)
        self.detail(sid)
        rows = self.row("SELECT count(*), min(action), min(actor::text) FROM cms.audit WHERE target = 'student' AND target_id = %s", sid)
        self.assertEqual(rows, (2, "view", str(self.owner[0])))

    def test_unknown_student_is_not_found(self):
        self.assertEqual(self.err("cms_student_detail", "00000000-0000-4000-8000-000000000000")[0], "PSU04")


class AuthorizationTests(Case):
    def test_ordinary_student_is_refused_both_functions(self):
        student = self.login()
        other = self.student("victim@example.com")
        for fn, args in (("cms_student_list", ("all", None, 0)), ("cms_student_detail", (other,))):
            with self.subTest(fn=fn):
                code, _ = self.err(fn, *args, who=student)
                self.assertNotEqual(code, None)
                self.assertIn(code, ("PSU03", "PSU01", "42501"))
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'student'")[0], 0)   # nothing viewed

    def test_stale_owner_session_is_refused(self):
        stale = (self.owner[0], self.owner[1], "00000000-0000-4000-8000-000000000001")
        code, _ = self.err("cms_student_list", "all", None, 0, who=stale)
        self.assertIn(code, ("PSU01", "PSU03"))

    def test_only_the_worker_role_may_execute(self):
        for role in ("anonymous", "authenticated"):
            for fn in ("app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)",
                       "app_private.cms_student_detail(uuid,uuid,uuid,uuid)"):
                self.assertFalse(self.row("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, fn)[0], (role, fn))
        self.assertTrue(self.row("SELECT has_function_privilege('psu_worker', "
                                 "'app_private.cms_student_detail(uuid,uuid,uuid,uuid)', 'EXECUTE')")[0])
        self.assertFalse(self.row("SELECT has_function_privilege('psu_worker', "
                                  "'app_private.cms_student_matches(neon_auth.\"user\",text,text,date)', 'EXECUTE')")[0])

    def test_existing_student_tab_functions_unchanged(self):
        sid = self.student("legacy@example.com", name="Legacy")
        self.assertEqual([s["email"] for s in self.w("cms_student_search", "legacy@")], ["legacy@example.com"])
        self.assertEqual(self.w("cms_student_access", sid)["user"]["email"], "legacy@example.com")


class RollbackTests(Case):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_keeps_audit_history_and_up_reapplies(self):
        sid = self.student("rollback@example.com")
        self.detail(sid)
        later = unwind(self.run_as_owner, "0019")
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_student_detail(uuid,uuid,uuid,uuid)')")[0])
        self.assertEqual(self.row("SELECT count(*) FROM cms.audit WHERE target = 'student'")[0], 1)   # history kept
        self.run_as_owner(UP)
        rewind(self.run_as_owner, later)
        self.assertEqual(self.detail(sid)["email"], "rollback@example.com")


if __name__ == "__main__":
    unittest.main()
