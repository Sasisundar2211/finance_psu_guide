"""SQL tests for migration 0017 — owner analytics, reviews, feedback, optional demographics (REQ-ANALYTICS-01, D38).

Same harness as 0008/0009: throwaway local PG 18, every migration applied as the non-superuser owner. Student
operations run the way the Data API does (`as_api`: authenticated role, verified claims, x-psu-session header);
Worker/owner functions run as psu_worker with the (user, session, nonce) proof.
"""
import json
import unittest
import uuid
from datetime import timedelta
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0008_cms_content import C0Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0017_owner_analytics.sql"
DOWN = DB / "rollback" / "0017_owner_analytics.down.sql"
COLLECTION_ON = DB / "activation" / "d38_collection_on.sql"


def sid():
    return str(uuid.uuid4())


def batch(s=None, events=None, dev="mobile", ref="search", auth=False):
    return {"sid": s or sid(), "events": events or [{"t": "page_view", "p": "/"}], "dev": dev, "ref": ref, "auth": auth}


class Case(C0Case):
    @classmethod
    def setUpClass(cls):
        # 0018 revokes the student collection RPCs until D38 activation; these tests cover the activated behaviour
        # (test_0018_d38_collection_gate.py covers the gate itself).
        super().setUpClass()
        with psycopg.connect(_dsn(cls.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(COLLECTION_ON.read_text(encoding="utf-8"))

    def setUp(self):
        super().setUp()
        with self.connect() as c:
            c.execute("TRUNCATE cms.analytics_daily, cms.analytics_sessions, cms.analytics_active_users, "
                      "cms.analytics_budget, cms.reviews, cms.feedback")
            c.execute("UPDATE public.profiles SET age_bracket = NULL, employment_status = NULL, exam_interest = NULL")

    def today(self):
        return self.row("SELECT app_private.analytics_today()")[0]

    def rpc(self, who, fn, *args):
        ph = ", ".join(["%s"] * len(args))
        return self.as_api(who[0], who[2], f"SELECT public.{fn}({ph})", args)[0][0]

    def rpc_err(self, who, fn, *args):
        with self.assertRaises(psycopg.Error) as ctx:
            self.rpc(who, fn, *args)
        return ctx.exception.sqlstate

    def worker_err(self, fn, *args):
        with self.assertRaises(psycopg.Error) as ctx:
            self.worker(fn, *args)
        return ctx.exception.sqlstate

    def ingest(self, b):
        return self.worker("cms_analytics_ingest", json.dumps(b))

    def stats(self, frm=None, to=None, who=None):
        t = self.today()
        return self.worker("cms_owner_analytics", *(who or self.owner), frm or t - timedelta(days=6), to or t)


class DemographicsTests(Case):
    def test_optional_set_read_clear_and_prefer_not_to_say(self):
        s = self.login()
        self.assertEqual(self.rpc(s, "my_demographics")["ageBracket"], None)
        out = self.rpc(s, "set_my_demographics", "AGE_25_34", "GOVT_EMPLOYEE", "  AAI Junior Executive ")
        self.assertEqual((out["ageBracket"], out["employmentStatus"], out["examInterest"]),
                         ("AGE_25_34", "GOVT_EMPLOYEE", "AAI Junior Executive"))
        out = self.rpc(s, "set_my_demographics", "PREFER_NOT_TO_SAY", "", None)
        self.assertEqual((out["ageBracket"], out["employmentStatus"], out["examInterest"]), ("PREFER_NOT_TO_SAY", None, None))

    def test_invalid_values_refused_and_session_required(self):
        s = self.login()
        self.assertEqual(self.rpc_err(s, "set_my_demographics", "AGE_99", None, None), "23514")
        self.assertEqual(self.rpc_err(s, "set_my_demographics", None, "ASTRONAUT", None), "23514")
        self.assertEqual(self.rpc_err(s, "set_my_demographics", None, None, "x" * 61), "23514")
        with self.assertRaises(psycopg.Error) as ctx:   # no x-psu-session nonce
            self.as_api(s[0], None, "SELECT public.set_my_demographics('AGE_18_24', NULL, NULL)")
        self.assertIn(ctx.exception.sqlstate, ("PSU01", "28000"))

    def test_owner_sees_only_buckets_of_five_or_more(self):
        self.assertEqual(self.stats()["demographics"]["age"], {"buckets": [], "suppressedBuckets": 0, "answered": None})
        for _ in range(6):
            self.rpc(self.login(), "set_my_demographics", "AGE_18_24", "STUDENT", None)
        for _ in range(2):
            self.rpc(self.login(), "set_my_demographics", "AGE_25_34", None, None)
        d = self.stats()["demographics"]
        self.assertEqual(d["age"], {"buckets": [{"k": "AGE_18_24", "n": 6}], "suppressedBuckets": 1, "answered": 8})
        self.assertEqual(d["employment"]["buckets"], [{"k": "STUDENT", "n": 6}])
        self.assertEqual(d["examInterest"], {"buckets": [], "suppressedBuckets": 0, "answered": None})


class ReviewTests(Case):
    def setUp(self):
        super().setUp()
        self.c, _, _ = self.outline()

    def public(self):
        return self.worker("cms_public_reviews", self.c["id"])

    def test_verified_student_review_is_pending_until_the_owner_publishes(self):
        s = self.login()
        r = self.rpc(s, "submit_review", self.c["id"], 5, "Clear <b>notes</b> & good MCQs")
        self.assertEqual((r["status"], r["rating"], r["body"]), ("pending", 5, "Clear <b>notes</b> & good MCQs"))
        self.assertEqual((self.public()["count"], self.public()["reviews"]), (0, []))
        self.assertEqual(self.stats()["reviews"]["pending"], 1)
        r = self.worker("cms_set_review_status", *self.owner, r["id"], r["version"], "published")
        p = self.public()
        self.assertEqual((p["count"], float(p["average"]), p["reviews"][0]["body"]), (1, 5.0, "Clear <b>notes</b> & good MCQs"))
        self.assertNotIn("userId", json.dumps(p))
        with self.connect() as c:
            self.assertEqual(c.execute("SELECT action FROM cms.audit WHERE target = 'review'").fetchone()[0], "status:published")

    def test_one_review_per_course_edit_returns_to_moderation_and_is_rate_limited(self):
        s = self.login()
        r = self.rpc(s, "submit_review", self.c["id"], 4, "")
        self.worker("cms_set_review_status", *self.owner, r["id"], r["version"], "published")
        self.assertEqual(self.rpc_err(s, "submit_review", self.c["id"], 3, "changed"), "PSU29")   # < 1 minute
        with self.connect() as c:
            c.execute("UPDATE cms.reviews SET updated_at = now() - interval '2 minutes'")
        r2 = self.rpc(s, "submit_review", self.c["id"], 3, "changed")
        self.assertEqual((r2["id"], r2["status"], r2["rating"]), (r["id"], "pending", 3))
        self.assertEqual(self.row("SELECT count(*) FROM cms.reviews")[0], 1)
        self.assertEqual(self.public()["count"], 0)

    def test_eligibility_and_validation(self):
        u = self.login()
        with self.connect() as c:   # a claimed session whose e-mail is (no longer) verified
            c.execute('UPDATE neon_auth."user" SET "emailVerified" = false WHERE id = %s', (u[0],))
        self.assertEqual(self.rpc_err(u, "submit_review", self.c["id"], 5, ""), "42501")
        hidden = self.course(title="Draft course")
        s = self.login()
        self.assertEqual(self.rpc_err(s, "submit_review", hidden["id"], 5, ""), "42501")
        for bad in (0, 6):
            self.assertEqual(self.rpc_err(s, "submit_review", self.c["id"], bad, ""), "22023")
        self.assertEqual(self.rpc_err(s, "submit_review", self.c["id"], 5, "x" * 2001), "23514")
        self.assertEqual(self.rpc_err(s, "submit_review", self.c["id"], 5, "bad\x07bell"), "23514")

    def test_only_the_owner_moderates(self):
        s = self.login()
        r = self.rpc(s, "submit_review", self.c["id"], 2, "meh")
        self.assertEqual(self.worker_err("cms_set_review_status", *s, r["id"], r["version"], "published"), "42501")
        self.assertEqual(self.worker_err("cms_set_review_status", *self.owner, r["id"], r["version"] + 1, "published"), "PSU09")
        self.assertEqual(self.worker_err("cms_set_review_status", *self.owner, r["id"], r["version"], "featured"), "22023")


class FeedbackTests(Case):
    def test_submit_validate_and_rate_limit(self):
        s = self.login()
        f = self.rpc(s, "submit_feedback", "CONTENT", "  Topic 9 PDF has a typo  ")
        self.assertEqual((f["category"], f["status"]), ("CONTENT", "NEW"))
        self.assertEqual(self.row("SELECT message FROM cms.feedback")[0], "Topic 9 PDF has a typo")
        self.assertEqual(self.rpc_err(s, "submit_feedback", "PRAISE", "x"), "23514")
        self.assertEqual(self.rpc_err(s, "submit_feedback", "OTHER", "   "), "23514")
        for _ in range(4):
            self.rpc(s, "submit_feedback", "WEBSITE", "ok")
        self.assertEqual(self.rpc_err(s, "submit_feedback", "WEBSITE", "sixth in an hour"), "PSU29")
        self.rpc(self.login(), "submit_feedback", "OTHER", "another student is not limited")

    def test_status_change_owner_only_and_audited(self):
        f = self.rpc(self.login(), "submit_feedback", "PAYMENT", "help")
        s = self.login()
        self.assertEqual(self.worker_err("cms_set_feedback_status", *s, f["id"], 1, "RESOLVED"), "42501")
        out = self.worker("cms_set_feedback_status", *self.owner, f["id"], 1, "REVIEWED")
        out = self.worker("cms_set_feedback_status", *self.owner, f["id"], out["version"], "RESOLVED")
        self.assertEqual(out["status"], "RESOLVED")
        fb = self.stats()["feedback"]
        self.assertEqual((fb["received"], fb["unresolved"], fb["categories"]), (1, 0, [{"k": "PAYMENT", "n": 1}]))
        with self.connect() as c:
            self.assertEqual([r[0] for r in c.execute("SELECT action FROM cms.audit WHERE target = 'feedback' ORDER BY at")],
                             ["status:REVIEWED", "status:RESOLVED"])


class IngestTests(Case):
    def test_counters_aggregate_and_sessions_are_unique(self):
        a, b = sid(), sid()
        self.assertEqual(self.ingest(batch(a, [{"t": "page_view", "p": "/"}, {"t": "page_view", "p": "/"}])), {"accepted": 2, "dropped": 0})
        self.ingest(batch(a, [{"t": "page_view", "p": "/courses/"}]))
        self.ingest(batch(b, [{"t": "page_view", "p": "/"}], dev="desktop", ref="direct"))
        self.assertEqual(self.row("SELECT n FROM cms.analytics_daily WHERE path = '/' AND device = 'mobile'")[0], 2)
        self.assertEqual(self.row("SELECT count(*) FROM cms.analytics_sessions")[0], 2)
        t = self.stats()["traffic"]
        self.assertEqual((t["pageViews"], t["uniqueSessions"]), (4, 2))
        self.assertEqual(t["topPages"][0], {"path": "/", "views": 3})
        self.assertEqual(self.stats()["kpis"]["visitorsToday"], 2)

    def test_returning_visitor(self):
        a = sid()
        with self.connect() as c:
            c.execute("INSERT INTO cms.analytics_sessions (day, session_hash, is_returning) VALUES (%s, sha256(convert_to(%s, 'UTF8')), false)",
                      (self.today() - timedelta(days=3), a))
        self.ingest(batch(a))
        self.ingest(batch())
        t = self.today()
        self.assertEqual(float(self.stats(t, t)["traffic"]["returningPct"]), 50.0)   # today: 1 of 2 returning

    def test_allow_list_refuses_everything_else(self):
        bad = [
            {**batch(), "ip": "1.2.3.4"},
            {**batch(), "sid": "not-a-uuid"},
            batch(dev="watch"), batch(ref="newsletter"),
            batch(events=[{"t": "click", "p": "/"}]),
            batch(events=[{"t": "page_view", "p": "/courses/?id=1"}]),
            batch(events=[{"t": "page_view", "p": "https://evil.test/"}]),
            batch(events=[{"t": "page_view", "p": "/", "ua": "Mozilla"}]),
            batch(events=[{"t": "course_view", "p": "/courses/detail/"}]),           # content id required
            batch(events=[{"t": "page_view", "p": "/"}] * 21),
            {**batch(), "auth": "yes"},
        ]
        for b in bad:
            self.assertEqual(self.worker_err("cms_analytics_ingest", json.dumps(b)), "22023", b)
        self.assertEqual(self.row("SELECT count(*) FROM cms.analytics_daily")[0], 0)

    def test_no_ip_or_fingerprint_columns(self):
        with self.connect() as c:
            cols = {(r[0], r[1]) for r in c.execute(
                "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'cms' "
                "AND table_name LIKE 'analytics%%'").fetchall()}
        self.assertEqual(cols, {
            ("analytics_daily", x) for x in ("day", "event", "path", "target", "device", "referrer", "signed_in", "n")} | {
            ("analytics_sessions", x) for x in ("day", "session_hash", "events", "is_returning")} | {
            ("analytics_active_users", x) for x in ("day", "user_id")} | {
            ("analytics_budget", x) for x in ("day", "shard", "events")})
        a = sid()
        self.ingest(batch(a))
        self.assertEqual(self.row("SELECT count(*) FROM cms.analytics_sessions WHERE session_hash = convert_to(%s, 'UTF8')", a)[0], 0)

    def test_session_and_global_caps_bound_writes(self):
        a = sid()
        self.ingest(batch(a))
        with self.connect() as c:
            c.execute("UPDATE cms.analytics_sessions SET events = 499")
        self.assertEqual(self.ingest(batch(a, [{"t": "page_view", "p": "/"}] * 3)), {"accepted": 1, "dropped": 2})
        self.assertEqual(self.ingest(batch(a)), {"accepted": 0, "dropped": 1})
        with self.connect() as c:
            c.execute("INSERT INTO cms.analytics_budget (day, shard, events) SELECT %s, g, 18750 FROM generate_series(0, 15) g "
                      "ON CONFLICT (day, shard) DO UPDATE SET events = 18750", (self.today(),))
        self.assertEqual(self.ingest(batch(sid()))["accepted"] + self.ingest(batch(sid()))["accepted"]
                         + self.ingest(batch(sid()))["accepted"], 0)

    def test_retention_prunes_on_the_first_event_of_a_day(self):
        t = self.today()
        with self.connect() as c:
            for d in (t - timedelta(days=91), t - timedelta(days=89)):
                c.execute("INSERT INTO cms.analytics_sessions (day, session_hash, is_returning) VALUES (%s, sha256(%s::bytea), false)", (d, str(d).encode()))
            c.execute("INSERT INTO cms.analytics_daily VALUES (%s, 'page_view', '/', DEFAULT, 'mobile', 'direct', false, 7)", (t - timedelta(days=800),))
            c.execute("INSERT INTO cms.analytics_daily VALUES (%s, 'page_view', '/', DEFAULT, 'mobile', 'direct', false, 3)", (t - timedelta(days=300),))
        self.ingest(batch())
        days = sorted(r[0] for r in self.connect().execute("SELECT day FROM cms.analytics_sessions").fetchall())
        self.assertEqual(days, [t - timedelta(days=89), t])
        self.assertEqual(self.row("SELECT sum(n) FROM cms.analytics_daily WHERE day < %s", t)[0], 3)

    def test_active_mark_needs_a_verified_session(self):
        s = self.login()
        self.assertTrue(self.worker("cms_analytics_mark_active", *s))
        self.assertTrue(self.worker("cms_analytics_mark_active", *s))
        self.assertEqual(self.stats()["users"]["dau"], 1)
        self.assertNotEqual(self.worker_err("cms_analytics_mark_active", s[0], s[1], str(uuid.uuid4())), None)


class OwnerAnalyticsTests(Case):
    def test_owner_only_and_bounded_ranges(self):
        s = self.login()
        self.assertEqual(self.worker_err("cms_owner_analytics", *s, self.today(), self.today()), "42501")
        t = self.today()
        self.assertEqual(self.worker_err("cms_owner_analytics", *self.owner, t, t - timedelta(days=1)), "22023")
        self.assertEqual(self.worker_err("cms_owner_analytics", *self.owner, t - timedelta(days=366), t), "22023")
        out = self.stats(t - timedelta(days=365), t)
        self.assertEqual(set(out), {"range", "collection", "kpis", "series", "traffic", "users", "content", "learning",
                                    "payments", "reviews", "feedback", "demographics", "summary"})   # summary: 0038 (D92)
        self.assertEqual(len(out["series"]), 366)
        self.assertFalse(out["collection"]["hasEvents"])

    def test_date_range_filters_counters(self):
        t = self.today()
        with self.connect() as c:
            c.execute("INSERT INTO cms.analytics_daily VALUES (%s, 'page_view', '/blog/', DEFAULT, 'desktop', 'social', false, 5)", (t - timedelta(days=10),))
            c.execute("INSERT INTO cms.analytics_daily VALUES (%s, 'page_view', '/blog/', DEFAULT, 'desktop', 'social', false, 2)", (t,))
        self.assertEqual(self.stats(t - timedelta(days=6), t)["traffic"]["pageViews"], 2)
        self.assertEqual(self.stats(t - timedelta(days=29), t)["traffic"]["pageViews"], 7)
        self.assertEqual(self.stats(t - timedelta(days=10), t - timedelta(days=10))["series"][0]["pageViews"], 5)

    def test_course_views_and_registrations_from_existing_data(self):
        c, _, _ = self.outline()
        self.ingest(batch(events=[{"t": "course_view", "p": "/courses/detail/", "id": c["id"]}] * 3))
        self.login()
        out = self.stats()
        self.assertEqual(out["content"]["topCourses"], [{"title": c["title"], "views": 3}])
        self.assertGreaterEqual(out["users"]["registrations"], 1)
        self.assertGreaterEqual(out["kpis"]["registrationsToday"], 1)

    def test_data_api_roles_cannot_reach_tables_or_worker_functions(self):
        s = self.login()
        for q in ("SELECT count(*) FROM cms.reviews", "SELECT count(*) FROM cms.analytics_daily",
                  "SELECT app_private.cms_analytics_ingest('{}'::jsonb)",
                  "SELECT app_private.cms_owner_analytics(NULL, NULL, NULL, current_date, current_date)"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=q):
                self.as_api(s[0], s[2], q)


class RollbackTests(Case):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def test_down_removes_0017_and_up_reapplies(self):
        self.rpc(self.login(), "submit_feedback", "OTHER", "before rollback")
        later = unwind(self.run_as_owner, "0017")  # 0018 first
        self.run_as_owner(DOWN)
        self.assertIsNone(self.row("SELECT to_regclass('cms.feedback')")[0])
        self.assertIsNone(self.row("SELECT to_regprocedure('app_private.cms_owner_analytics(uuid,uuid,uuid,date,date)')")[0])
        self.assertEqual(self.row("SELECT count(*) FROM information_schema.columns WHERE table_name = 'profiles' "
                                  "AND column_name = 'age_bracket'")[0], 0)
        self.run_as_owner(UP)
        rewind(self.run_as_owner, later)
        self.assertEqual(self.stats()["feedback"]["total"], 0)


if __name__ == "__main__":
    unittest.main()
