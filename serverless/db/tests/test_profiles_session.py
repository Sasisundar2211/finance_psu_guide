"""SQL tests for migration 0001 (REQ-ACC-01..04, D19, D20, D31.2, D31.3).

Runs against a LOCAL throwaway Postgres only (refuses any other host). Each test
class gets a fresh database owned by a NON-superuser owner role modelled on Neon's
neondb_owner (CREATEROLE, BYPASSRLS, member of neon_auth/authenticated/anonymous).
A superuser applies local_stubs.sql (Neon Auth + Data API emulation); the owner
then applies the real migration, exactly as scripts/neon_dev.py does live.
Data API calls are emulated as PostgREST runs them: SET ROLE authenticated with
request.jwt.claims / request.headers settings.

    PSU_TEST_PG_DSN=postgresql://postgres:postgres@127.0.0.1:55432/postgres \
        python -m unittest discover -s serverless/db/tests -v
"""
import json
import os
import threading
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg
from psycopg import conninfo, sql

HERE = Path(__file__).resolve().parent
MIGRATIONS = sorted((HERE.parent / "migrations").glob("*.sql"))
MIGRATION = MIGRATIONS[0]  # 0001 (precondition tests)
API_ROLE, API_PW = "authenticator", "authenticator-local-only"  # emulates the Data API login role
STUBS = HERE / "local_stubs.sql"
ADMIN_DSN = os.environ.get("PSU_TEST_PG_DSN", "postgresql://postgres:postgres@127.0.0.1:55432/postgres")
OWNER, OWNER_PW = "psu_test_owner", "owner-local-only"

if conninfo.conninfo_to_dict(ADMIN_DSN).get("host") not in ("127.0.0.1", "localhost"):
    raise SystemExit("refusing to run SQL tests against a non-local database")


def _dsn(dbname, user=None, password=None):
    params = conninfo.conninfo_to_dict(ADMIN_DSN)
    params["dbname"] = dbname
    if user:
        params.update(user=user, password=password)
    return conninfo.make_conninfo(**params)


def _cluster_roles(c):
    """Cluster-wide roles, created once per cluster (idempotent)."""
    exists = lambda r: c.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (r,)).fetchone()
    for role in ("neon_auth", "authenticated", "anonymous"):
        if not exists(role):
            c.execute(sql.SQL("CREATE ROLE {} NOLOGIN").format(sql.Identifier(role)))
    if not exists(OWNER):
        c.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} NOSUPERUSER CREATEROLE BYPASSRLS").format(
            sql.Identifier(OWNER), sql.Literal(OWNER_PW)))
    c.execute(sql.SQL("GRANT neon_auth, authenticated, anonymous TO {}").format(sql.Identifier(OWNER)))
    if not exists(API_ROLE):
        c.execute(sql.SQL("CREATE ROLE {} LOGIN NOINHERIT PASSWORD {}").format(sql.Identifier(API_ROLE), sql.Literal(API_PW)))
    c.execute(sql.SQL("GRANT authenticated, anonymous TO {}").format(sql.Identifier(API_ROLE)))


def _create_db(pre_migration_sql=None):
    name = f"psu9b_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
        _cluster_roles(c)
        # psu_worker is cluster-wide: drop it so every class exercises the migration's
        # CREATE path (earlier test databases, and their grants, are already dropped).
        c.execute("DROP ROLE IF EXISTS psu_worker")
        c.execute(sql.SQL("CREATE DATABASE {} OWNER {}").format(sql.Identifier(name), sql.Identifier(OWNER)))
    with psycopg.connect(_dsn(name), autocommit=True) as c:
        c.execute(STUBS.read_text(encoding="utf-8"))
    if pre_migration_sql:
        with psycopg.connect(_dsn(name, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(pre_migration_sql)
    return name


def _apply_migration(name, files=None):
    with psycopg.connect(_dsn(name, OWNER, OWNER_PW), autocommit=True) as c:
        for f in files or [MIGRATION]:
            c.execute(f.read_text(encoding="utf-8"))


# After migrating, any call into pg_session_jwt's auth.* functions must fail the suite:
# the E8 root cause was loading that extension inside SECURITY DEFINER code.
HAZARD_SQL = """
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'auth.uid() must not be called (pg_session_jwt init hazard)'; END $$;
CREATE OR REPLACE FUNCTION auth.user_id() RETURNS text LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'auth.user_id() must not be called (pg_session_jwt init hazard)'; END $$;
"""


def _drop_db(name):
    with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
        c.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


class MigrationTestCase(unittest.TestCase):
    PRE_MIGRATION_SQL = None

    @classmethod
    def setUpClass(cls):
        cls.dbname = _create_db(cls.PRE_MIGRATION_SQL)
        try:
            _apply_migration(cls.dbname, MIGRATIONS)
            cls.dsn = _dsn(cls.dbname)
            cls.api_dsn = _dsn(cls.dbname, API_ROLE, API_PW)
            with psycopg.connect(cls.dsn, autocommit=True) as c:
                c.execute(HAZARD_SQL)
        except Exception:
            _drop_db(cls.dbname)  # tearDownClass does not run after a setUpClass failure
            raise

    @classmethod
    def tearDownClass(cls):
        _drop_db(cls.dbname)

    # ---------------------------------------------------------------- fixtures
    def connect(self):
        return psycopg.connect(self.dsn, autocommit=True)

    def published_subject(self, subject):
        """0036 (D88): a new subject starts unpublished; fixtures that expect its documents visible publish it."""
        with self.connect() as c:
            c.execute("""DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'cms'
                AND table_name = 'subjects' AND column_name = 'published_at') THEN
                EXECUTE 'UPDATE cms.subjects SET published_at = now() WHERE published_at IS NULL'; END IF; END $$""")
        return subject

    def make_user(self, verified=True, name="student"):
        with self.connect() as c:
            return c.execute(
                'INSERT INTO neon_auth."user" (email, name, "emailVerified") VALUES (%s, %s, %s) RETURNING id',
                (f"{uuid.uuid4().hex[:8]}@example.com", name, verified),
            ).fetchone()[0]

    def make_session(self, user_id, age_seconds=0, expired=False, created=None, session_id=None):
        now = datetime.now(timezone.utc)
        created = created or now - timedelta(seconds=age_seconds)
        expires = now - timedelta(minutes=1) if expired else now + timedelta(days=7)
        with self.connect() as c:
            return c.execute(
                'INSERT INTO neon_auth.session (id, token, "userId", "createdAt", "expiresAt") '
                "VALUES (%s, %s, %s, %s, %s) RETURNING id",
                (session_id or uuid.uuid4(), uuid.uuid4().hex, user_id, created, expires),
            ).fetchone()[0]

    def tied_sessions(self, user_id):
        """Two sessions with IDENTICAL createdAt; returns (lower_id, higher_id)."""
        created = datetime.now(timezone.utc).replace(microsecond=123000)
        lo, hi = sorted([uuid.uuid4(), uuid.uuid4()])
        return (self.make_session(user_id, created=created, session_id=lo),
                self.make_session(user_id, created=created, session_id=hi))

    def claim(self, user_id, session_id, username=None, conn=None):
        """Call claim_session exactly as the Worker role does."""
        own = conn is None
        conn = conn or self.connect()
        try:
            with conn.transaction():
                conn.execute("SET LOCAL ROLE psu_worker")
                return conn.execute(
                    "SELECT status, nonce FROM app_private.claim_session(%s, %s, %s)",
                    (user_id, session_id, username),
                ).fetchone()
        finally:
            if own:
                conn.close()

    def as_api(self, user_id, nonce, query, params=None, role="authenticated", claims=None):
        """Run a query the way the Data API does: login as authenticator, SET ROLE, verified claims."""
        with psycopg.connect(self.api_dsn, autocommit=True) as c, c.transaction():
            c.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(role)))
            if claims is None:
                exp = int(datetime.now(timezone.utc).timestamp()) + 900
                claims = json.dumps({"sub": str(user_id), "role": role, "exp": exp}) if user_id else ""
            headers = json.dumps({"x-psu-session": str(nonce)} if nonce else {})
            c.execute("SELECT set_config('request.jwt.claims', %s, true)", (claims,))
            c.execute("SELECT set_config('request.headers', %s, true)", (headers,))
            return c.execute(query, params).fetchall()

    def assertRefused(self, fn, sqlstate):
        with self.assertRaises(psycopg.Error) as ctx:
            fn()
        self.assertEqual(ctx.exception.sqlstate, sqlstate)

    def profile(self, user_id):
        with self.connect() as c:
            return c.execute("SELECT username, active_session_id, active_session_nonce FROM profiles "
                             "WHERE user_id=%s", (user_id,)).fetchone()


class ClaimSessionTests(MigrationTestCase):
    def test_first_claim_creates_profile_and_nonce(self):
        u = self.make_user(name="Arun_1")
        status, nonce = self.claim(u, self.make_session(u), "Arun_1")
        self.assertEqual(status, "ok")
        self.assertIsNotNone(nonce)
        self.assertEqual(self.profile(u)[0::2], ("Arun_1", nonce))

    def test_same_session_reclaim_keeps_nonce(self):
        u = self.make_user()
        s = self.make_session(u)
        _, n1 = self.claim(u, s)
        _, n2 = self.claim(u, s)
        self.assertEqual(n1, n2, "a second tab of the same login must not displace the first")

    def test_newer_login_wins_and_displaced_session_cannot_reclaim(self):
        u = self.make_user()
        old = self.make_session(u, age_seconds=60)
        new = self.make_session(u)
        _, n_old = self.claim(u, old)
        status, n_new = self.claim(u, new)
        self.assertEqual(status, "ok")
        self.assertNotEqual(n_old, n_new)
        self.assertEqual(self.claim(u, old), ("session_conflict", None))

    def test_displaced_session_cannot_reclaim_after_newest_is_gone(self):
        u = self.make_user()
        old, new = self.make_session(u, age_seconds=60), self.make_session(u)
        self.claim(u, old)
        self.claim(u, new)
        with self.connect() as c:  # the newest device signs out / its session is revoked
            c.execute("DELETE FROM neon_auth.session WHERE id=%s", (new,))
        self.assertEqual(self.claim(u, old), ("session_conflict", None))

    def test_identical_timestamps_have_one_deterministic_winner(self):
        for first_is_lo in (True, False):
            with self.subTest(first_is_lo=first_is_lo):
                u = self.make_user()
                lo, hi = self.tied_sessions(u)
                order = (lo, hi) if first_is_lo else (hi, lo)
                self.assertEqual(self.claim(u, order[0])[0], "ok")
                second = self.claim(u, order[1])
                self.assertEqual(second[0], "ok" if order[1] == hi else "session_conflict")
                self.assertEqual(self.profile(u)[1], hi)
                # No ping-pong: the tie loser can never re-claim; the winner keeps its nonce.
                self.assertEqual(self.claim(u, lo), ("session_conflict", None))
                nonce = self.profile(u)[2]
                self.assertEqual(self.claim(u, hi), ("ok", nonce))

    def test_concurrent_claims_with_identical_timestamps(self):
        for _ in range(5):
            u = self.make_user()
            lo, hi = self.tied_sessions(u)
            results, barrier = {}, threading.Barrier(2)

            def run(label, sid):
                with self.connect() as c:
                    barrier.wait()
                    results[label] = self.claim(u, sid, conn=c)

            threads = [threading.Thread(target=run, args=a) for a in (("lo", lo), ("hi", hi))]
            for t in threads:
                t.start()
            for t in threads:
                t.join(30)
            self.assertEqual(results["hi"][0], "ok")
            self.assertEqual(self.profile(u)[1], hi)
            self.assertEqual(self.claim(u, lo), ("session_conflict", None))

    def test_claim_locks_before_deciding(self):
        """A claim racing an uncommitted newer claim must wait for it, then lose."""
        u = self.make_user()
        base = self.make_session(u, age_seconds=120)
        older, newer = self.make_session(u, age_seconds=60), self.make_session(u)
        self.claim(u, base)

        holder = psycopg.connect(self.dsn)  # not autocommit: keeps the transaction open
        holder.execute("SET ROLE psu_worker")
        self.assertEqual(holder.execute(
            "SELECT status FROM app_private.claim_session(%s, %s, NULL)", (u, newer)).fetchone()[0], "ok")

        result = {}
        with self.connect() as racer:
            racer_pid = racer.info.backend_pid
            t = threading.Thread(target=lambda: result.setdefault("older", self.claim(u, older, conn=racer)))
            t.start()
            with self.connect() as watch:
                for _ in range(200):
                    waiting = watch.execute(
                        "SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = %s", (racer_pid,)).fetchone()
                    if waiting and waiting[0]:
                        break
                    threading.Event().wait(0.05)
                else:
                    self.fail("older claim never blocked on the newer claim's row lock")
            holder.commit()
            holder.close()
            t.join(30)

        self.assertEqual(result["older"], ("session_conflict", None))
        self.assertEqual(self.profile(u)[1], newer)

    def test_unknown_foreign_or_expired_session_is_refused(self):
        u, other = self.make_user(), self.make_user()
        self.assertEqual(self.claim(u, uuid.uuid4()), ("invalid_session", None))
        self.assertEqual(self.claim(u, self.make_session(other)), ("invalid_session", None))
        self.assertEqual(self.claim(u, self.make_session(u, expired=True)), ("invalid_session", None))

    def test_unverified_user_cannot_claim(self):
        u = self.make_user(verified=False)
        self.assertEqual(self.claim(u, self.make_session(u)), ("unverified", None))

    def test_deleting_the_auth_user_removes_the_profile(self):
        u = self.make_user()
        self.claim(u, self.make_session(u))
        with self.connect() as c:
            c.execute('DELETE FROM neon_auth."user" WHERE id=%s', (u,))
            self.assertIsNone(c.execute("SELECT 1 FROM profiles WHERE user_id=%s", (u,)).fetchone())

    def test_neon_auth_role_can_delete_a_user_despite_the_foreign_key(self):
        """Live, Neon Auth deletes users as its own role (which owns neon_auth). The
        FK's cascade must not block it, even though that role has no rights on profiles."""
        u = self.make_user()
        self.claim(u, self.make_session(u))
        with self.connect() as c:
            self.assertFalse(c.execute(
                "SELECT has_table_privilege('neon_auth', 'public.profiles', 'SELECT,DELETE')").fetchone()[0])
            with c.transaction():
                c.execute("SET LOCAL ROLE neon_auth")
                c.execute('DELETE FROM neon_auth."user" WHERE id=%s', (u,))
        self.assertIsNone(self.profile(u))


class UsernameTests(MigrationTestCase):
    def login(self, signup_name):
        u = self.make_user(name=signup_name)
        _, nonce = self.claim(u, self.make_session(u), signup_name)
        return u, nonce

    def set_username(self, u, nonce, name):
        return self.as_api(u, nonce, "SELECT public.set_username(%s)", (name,))[0][0]

    def test_taken_or_invalid_signup_name_leaves_a_working_account(self):
        a, _ = self.login("Priya")
        b, b_nonce = self.login("priya")         # case-insensitive clash
        c, c_nonce = self.login("Priya Sharma")  # e.g. a Google display name with a space
        self.assertEqual(self.profile(a)[0], "Priya")
        for u, nonce in ((b, b_nonce), (c, c_nonce)):
            self.assertIsNone(self.profile(u)[0])
            rows = self.as_api(u, nonce, "SELECT username, email FROM public.my_profile()")
            self.assertEqual(len(rows), 1, "account must stay fully usable without a username")

    def test_student_chooses_another_available_username(self):
        self.login("Kiran")
        u, nonce = self.login("KIRAN")
        self.assertEqual(self.set_username(u, nonce, "kiran"), "taken")
        self.assertEqual(self.set_username(u, nonce, "bad name"), "invalid")
        self.assertEqual(self.set_username(u, nonce, "x" * 151), "invalid")
        self.assertEqual(self.set_username(u, nonce, "Kiran.2"), "ok")
        self.assertEqual(self.profile(u)[0], "Kiran.2")
        self.assertEqual(self.set_username(u, nonce, "Kiran.3"), "already_set", "display identity is set once")

    def test_set_username_requires_the_current_session(self):
        self.login("dup_a")       # someone else holds the name
        u2, _ = self.login("dup_a")
        self.assertRefused(lambda: self.set_username(u2, uuid.uuid4(), "fresh_name"), "PSU01")
        self.assertRefused(lambda: self.as_api(None, None, "SELECT public.set_username('x')"), "28000")
        self.assertRefused(lambda: self.as_api(None, None, "SELECT public.set_username('x')", role="anonymous"), "42501")

    def test_concurrent_choice_of_the_same_name_has_one_winner(self):
        users = [self.login(f"clash_{uuid.uuid4().hex[:6]}")[0] for _ in range(2)]
        with self.connect() as c:  # both start without a username
            c.execute("UPDATE profiles SET username = NULL WHERE user_id = ANY(%s)", (users,))
        nonces = {u: self.profile(u)[2] for u in users}
        results, barrier = [], threading.Barrier(2)

        def run(u):
            barrier.wait()
            results.append(self.set_username(u, nonces[u], "SameName"))

        threads = [threading.Thread(target=run, args=(u,)) for u in users]
        for t in threads:
            t.start()
        for t in threads:
            t.join(30)
        self.assertEqual(sorted(results), ["ok", "taken"])
        with self.connect() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM profiles WHERE lower(username)='samename'").fetchone()[0], 1)

    def test_uniqueness_is_enforced_by_postgres_itself(self):
        a, _ = self.login("Unique_1")
        b, _ = self.login("other_1")
        with self.connect() as c, self.assertRaises(psycopg.errors.UniqueViolation):
            c.execute("UPDATE profiles SET username='UNIQUE_1' WHERE user_id=%s", (b,))


class DataApiAuthorizationTests(MigrationTestCase):
    def setUp(self):
        self.name = f"Meena_{uuid.uuid4().hex[:6]}"  # usernames are unique per DB
        self.u = self.make_user(name=self.name)
        self.s = self.make_session(self.u)
        _, self.nonce = self.claim(self.u, self.s, self.name)

    def test_current_session_reads_own_profile(self):
        rows = self.as_api(self.u, self.nonce, "SELECT username FROM public.my_profile()")
        self.assertEqual(rows, [(self.name,)])

    def test_missing_or_stale_nonce_gets_session_conflict(self):
        q = "SELECT * FROM public.my_profile()"
        self.assertRefused(lambda: self.as_api(self.u, None, q), "PSU01")
        self.assertRefused(lambda: self.as_api(self.u, uuid.uuid4(), q), "PSU01")
        _, fresh = self.claim(self.u, self.make_session(self.u))
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, q), "PSU01")
        self.assertEqual(len(self.as_api(self.u, fresh, q)), 1)

    def test_another_students_nonce_does_not_work(self):
        v = self.make_user()
        _, v_nonce = self.claim(v, self.make_session(v))
        self.assertRefused(lambda: self.as_api(self.u, v_nonce, "SELECT * FROM public.my_profile()"), "PSU01")

    def test_no_jwt_is_not_authenticated(self):
        self.assertRefused(lambda: self.as_api(None, None, "SELECT * FROM public.my_profile()"), "28000")

    def test_anonymous_role_cannot_call_rpcs(self):
        for q in ("SELECT * FROM public.my_profile()", "SELECT public.set_username('x')"):
            self.assertRefused(lambda: self.as_api(None, None, q, role="anonymous"), "42501")

    def test_students_cannot_touch_profiles_table_or_internals(self):
        for q in ("SELECT * FROM public.profiles", "UPDATE public.profiles SET username='x'",
                  f"SELECT * FROM app_private.claim_session('{self.u}', '{self.s}', null)",
                  f"SELECT app_private.try_set_username('{self.u}', 'x')",
                  "SELECT app_private.require_current_session()",
                  'SELECT * FROM neon_auth.session'):
            with self.subTest(q=q):
                self.assertRefused(lambda: self.as_api(self.u, self.nonce, q), "42501")

    def test_worker_role_has_only_claim(self):
        def as_worker(q):
            with self.connect() as c, c.transaction():
                c.execute("SET LOCAL ROLE psu_worker")
                return c.execute(q).fetchall()
        for q in ("SELECT * FROM public.profiles", 'SELECT * FROM neon_auth."user"',
                  "SELECT * FROM public.my_profile()", "SELECT public.set_username('x')",
                  f"SELECT app_private.try_set_username('{self.u}', 'x')"):
            with self.subTest(q=q):
                self.assertRefused(lambda: as_worker(q), "42501")


class StructureTests(MigrationTestCase):
    def rows(self, q):
        with self.connect() as c:
            return c.execute(q).fetchall()

    def test_security_definer_only_in_app_private_with_pinned_search_path(self):
        defs = self.rows("""SELECT n.nspname, p.proname, p.proconfig, pg_get_userbyid(p.proowner)
                            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                            WHERE p.prosecdef AND n.nspname IN ('public', 'app_private')""")
        self.assertTrue(defs)
        for schema, name, config, owner in defs:
            with self.subTest(fn=name):
                self.assertEqual(schema, "app_private", "SECURITY DEFINER must not be in an exposed schema")
                self.assertIn("search_path=pg_catalog, pg_temp", config or [])
                self.assertEqual(owner, OWNER, "owned by the migration owner, not a superuser")

    def test_public_wrappers_are_security_invoker(self):
        wrappers = self.rows("""SELECT p.proname, p.prosecdef FROM pg_proc p
                                WHERE p.pronamespace = 'public'::regnamespace""")
        # The exposed Data API surface is an explicit allow-list; 0007 adds my_courses (REQ-DASH-02);
        # 0009 adds practice and the mock-test attempt functions (REQ-COURSE-05, REQ-MOCK-*, D18.2/D21);
        # 0010 adds my_order (own order status for the checkout 'confirming' screen; never grants).
        # 0017 adds the student's own optional demographics, own course review and feedback (REQ-ANALYTICS-01, D38).
        # 0028 adds the student's own profile-completion read and save (D63); 0029 adds the PIN-code save overload (D67).
        self.assertEqual(sorted(wrappers), [
            ("complete_my_profile", False), ("complete_my_profile", False),
            ("mock_attempt", False), ("mock_checkpoint", False), ("mock_start", False), ("mock_submit", False),
            ("mock_test_detail", False), ("my_courses", False), ("my_demographics", False), ("my_mock_tests", False),
            ("my_order", False), ("my_profile", False), ("my_review", False), ("my_student_profile", False),
            ("practice_questions", False),
            ("set_my_demographics", False), ("set_username", False), ("submit_feedback", False), ("submit_review", False)])

    def test_worker_role_attributes(self):
        attrs = self.rows("""SELECT rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication
                             FROM pg_roles WHERE rolname = 'psu_worker'""")
        self.assertEqual(attrs, [(False, False, False, False, False, False)])

    def test_profiles_has_rls_enabled(self):
        self.assertEqual(self.rows("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.profiles'::regclass"),
                         [(True,)])


class HostileDefaultPrivilegesTests(MigrationTestCase):
    """Even if the owner had default privileges granting everything to the Data API
    roles, the migration's explicit revokes must leave students with no extra access."""
    PRE_MIGRATION_SQL = """
        ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO authenticated, anonymous;
        ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO authenticated, anonymous;
        ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO anonymous;
    """

    def test_no_access_leaks_through_default_privileges(self):
        u = self.make_user()
        s = self.make_session(u)
        _, nonce = self.claim(u, s)
        for role in ("anonymous", "authenticated"):
            for q in ("SELECT * FROM public.profiles",
                      f"SELECT * FROM app_private.claim_session('{u}', '{s}', null)",
                      f"SELECT app_private.try_set_username('{u}', 'x')"):
                with self.subTest(role=role, q=q):
                    self.assertRefused(lambda: self.as_api(u, nonce, q, role=role), "42501")
        self.assertRefused(lambda: self.as_api(None, None, "SELECT * FROM public.my_profile()", role="anonymous"),
                           "42501")


class RequestUidTests(MigrationTestCase):
    """Migration 0002: identity from the Data API's verified claims, trusted only on
    the Data API's own login role, never loading pg_session_jwt (E8 root cause)."""

    def setUp(self):
        self.name = f"Uid_{uuid.uuid4().hex[:6]}"
        self.u = self.make_user(name=self.name)
        _, self.nonce = self.claim(self.u, self.make_session(self.u), self.name)
        self.exp = int(datetime.now(timezone.utc).timestamp()) + 900

    def uid_with(self, claims, role="authenticated"):
        return self.as_api(self.u, self.nonce, "SELECT app_private.request_uid()", role=role, claims=claims)[0][0]

    def test_valid_claims_identify_the_student(self):
        self.assertEqual(self.uid_with(json.dumps({"sub": str(self.u), "role": "authenticated", "exp": self.exp})), self.u)
        upper = json.dumps({"sub": str(self.u).upper(), "role": "authenticated", "exp": self.exp})
        self.assertEqual(self.uid_with(upper), self.u, "UUID case must not matter")

    def test_missing_malformed_or_expired_claims_fail_closed(self):
        past = int(datetime.now(timezone.utc).timestamp()) - 1
        good = {"sub": str(self.u), "role": "authenticated", "exp": self.exp}
        bad = {
            "missing": "", "not json": "not-json{", "json array": "[1,2]", "json string": '"x"', "json null": "null",
            "no sub": json.dumps({k: v for k, v in good.items() if k != "sub"}),
            "sub not uuid": json.dumps({**good, "sub": "not-a-uuid"}),
            "sub sql text": json.dumps({**good, "sub": "x' OR '1'='1"}),
            "sub number": json.dumps({**good, "sub": 12345}),
            "sub uuid with junk": json.dumps({**good, "sub": str(self.u) + "x"}),
            "no role": json.dumps({k: v for k, v in good.items() if k != "role"}),
            "role anonymous": json.dumps({**good, "role": "anonymous"}),
            "role service": json.dumps({**good, "role": "service_role"}),
            "no exp": json.dumps({k: v for k, v in good.items() if k != "exp"}),
            "exp past": json.dumps({**good, "exp": past}),
            "exp string": json.dumps({**good, "exp": str(self.exp)}),
        }
        for label, claims in bad.items():
            with self.subTest(claims=label):
                self.assertIsNone(self.uid_with(claims))
                self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT * FROM public.my_profile()",
                                                       claims=claims), "28000")
                self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT public.set_username('zz')",
                                                       claims=claims), "28000")

    def test_direct_connection_cannot_impersonate_a_student(self):
        """The owner IS a member of `authenticated` and can set any claims plus the victim's
        nonce header, yet must get no identity: claims are trusted only when session_user is
        'authenticator' (the Data API's login role)."""
        claims = json.dumps({"sub": str(self.u), "role": "authenticated", "exp": self.exp})
        headers = json.dumps({"x-psu-session": str(self.nonce)})
        for label, dsn in (("owner", _dsn(self.dbname, OWNER, OWNER_PW)), ("superuser", self.dsn)):
            with self.subTest(connection=label):
                with psycopg.connect(dsn, autocommit=True) as c, c.transaction():
                    c.execute("SET LOCAL ROLE authenticated")
                    c.execute("SELECT set_config('request.jwt.claims', %s, true)", (claims,))
                    c.execute("SELECT set_config('request.headers', %s, true)", (headers,))
                    self.assertIsNone(c.execute("SELECT app_private.request_uid()").fetchone()[0])
                    with self.assertRaises(psycopg.Error) as ctx, c.transaction():
                        c.execute("SELECT * FROM public.my_profile()")
                    self.assertEqual(ctx.exception.sqlstate, "28000")
                    with self.assertRaises(psycopg.Error) as ctx, c.transaction():
                        c.execute("SELECT public.set_username('Hijack_1')")
                    self.assertEqual(ctx.exception.sqlstate, "28000")
        self.assertEqual(self.profile(self.u)[0], self.name, "victim's profile unchanged")

    def test_worker_cannot_reach_identity_or_student_rpcs(self):
        """Logged in AS psu_worker (as the Worker is live): SET ROLE is checked against the
        session user, so this must be a real psu_worker login, not a superuser SET ROLE."""
        with self.connect() as c:  # test-only password on the local cluster's psu_worker
            c.execute("ALTER ROLE psu_worker LOGIN PASSWORD 'worker-local-only'")
        claims = json.dumps({"sub": str(self.u), "role": "authenticated", "exp": self.exp})
        with psycopg.connect(_dsn(self.dbname, "psu_worker", "worker-local-only"), autocommit=True) as c:
            c.execute("SELECT set_config('request.jwt.claims', %s, false)", (claims,))
            for q in ("SET ROLE authenticated", "SELECT app_private.request_uid()",
                      "SELECT * FROM public.my_profile()", "SELECT app_private.session_ok()",
                      "SELECT * FROM public.profiles"):
                with self.subTest(q=q):
                    with self.assertRaises(psycopg.Error) as ctx:
                        c.execute(q)
                    self.assertEqual(ctx.exception.sqlstate, "42501")

    def test_api_login_role_itself_has_no_access_without_set_role(self):
        with psycopg.connect(self.api_dsn, autocommit=True) as c:
            with self.assertRaises(psycopg.Error) as ctx:
                c.execute("SELECT * FROM public.my_profile()")
            self.assertEqual(ctx.exception.sqlstate, "42501", "authenticator is NOINHERIT: no rights until SET ROLE")

    def test_anonymous_role_gets_nothing_even_with_authenticated_claims(self):
        claims = json.dumps({"sub": str(self.u), "role": "authenticated", "exp": self.exp})
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT app_private.request_uid()",
                                               role="anonymous", claims=claims), "42501")
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT * FROM public.my_profile()",
                                               role="anonymous", claims=claims), "42501")

    def test_extension_init_hazard_is_never_triggered(self):
        # Sanity: the hazard stub is live, so any auth.* call would raise ...
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT auth.uid()"), "P0001")
        # ... yet the full protected path works, so nothing on it calls pg_session_jwt.
        self.assertEqual(self.as_api(self.u, self.nonce, "SELECT username FROM public.my_profile()"), [(self.name,)])
        self.assertEqual(self.as_api(self.u, self.nonce, "SELECT public.set_username('Other_1')")[0][0], "already_set")

    def test_structure_no_auth_calls_no_setting_writes(self):
        with self.connect() as c:
            fns = c.execute("""SELECT p.oid::regprocedure::text, p.prosrc FROM pg_proc p
                               WHERE p.pronamespace IN ('public'::regnamespace, 'app_private'::regnamespace)""").fetchall()
            for name, src in fns:
                with self.subTest(fn=name):
                    self.assertNotRegex(src, r"\bauth\.", "must not call pg_session_jwt")
                    self.assertNotRegex(src.lower(), r"set_config|\bset\s+(local\s+)?request", "must not write settings")
            qual = c.execute("SELECT qual FROM pg_policies WHERE policyname = 'profiles_self_current_session'").fetchone()[0]
            self.assertIn("request_uid()", qual)
            self.assertNotIn("auth.", qual)
            secdef, config, acl = c.execute("""SELECT prosecdef, proconfig, proacl::text FROM pg_proc
                                               WHERE oid = 'app_private.request_uid()'::regprocedure""").fetchone()
            self.assertFalse(secdef, "request_uid must be SECURITY INVOKER")
            self.assertIn("search_path=pg_catalog, pg_temp", config)
            self.assertEqual(sorted(g.split("=")[0] for g in acl.strip("{}").split(",")), sorted([OWNER, "authenticated"]))


class PreconditionTests(unittest.TestCase):
    def test_0002_refuses_a_database_without_0001(self):
        name = _create_db()
        try:
            with self.assertRaisesRegex(psycopg.Error, "apply 0001 first"):
                _apply_migration(name, [MIGRATIONS[1]])
        finally:
            _drop_db(name)

    def test_migration_refuses_an_unsafe_preexisting_worker_role(self):
        name = _create_db()
        try:
            with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
                c.execute("CREATE ROLE psu_worker NOLOGIN INHERIT")  # unsafe: inherits
            with self.assertRaisesRegex(psycopg.Error, "unsafe attributes"):
                _apply_migration(name)
        finally:
            _drop_db(name)
            with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
                c.execute("DROP ROLE IF EXISTS psu_worker")

    def test_migration_refuses_a_branch_without_the_data_api(self):
        name = _create_db()
        try:
            with psycopg.connect(_dsn(name), autocommit=True) as c:
                c.execute("DROP FUNCTION auth.uid()")
            with self.assertRaisesRegex(psycopg.Error, "Data API is not enabled"):
                _apply_migration(name)
        finally:
            _drop_db(name)


if __name__ == "__main__":
    unittest.main()
