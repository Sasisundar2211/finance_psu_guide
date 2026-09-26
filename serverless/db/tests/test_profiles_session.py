"""SQL tests for migration 0001 (REQ-ACC-01..04, D19, D20, D31.2, D31.3).

Runs against a LOCAL throwaway Postgres only (refuses any other host). Each test
class gets a fresh database: local_stubs.sql (Neon Auth + Data API emulation),
then the real migration file. Data API calls are emulated the way PostgREST runs
them: SET ROLE authenticated with request.jwt.claims / request.headers settings.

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
MIGRATION = HERE.parent / "migrations" / "0001_profiles_session.sql"
STUBS = HERE / "local_stubs.sql"
ADMIN_DSN = os.environ.get("PSU_TEST_PG_DSN", "postgresql://postgres:postgres@127.0.0.1:55432/postgres")

if conninfo.conninfo_to_dict(ADMIN_DSN).get("host") not in ("127.0.0.1", "localhost"):
    raise SystemExit("refusing to run SQL tests against a non-local database")


def _db_dsn(name):
    params = conninfo.conninfo_to_dict(ADMIN_DSN)
    params["dbname"] = name
    return conninfo.make_conninfo(**params)


class MigrationTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dbname = f"psu9b_{uuid.uuid4().hex[:10]}"
        with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
            c.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(cls.dbname)))
        cls.dsn = _db_dsn(cls.dbname)
        with psycopg.connect(cls.dsn, autocommit=True) as c:
            # Roles are cluster-wide: a previous class may already have created them.
            for role in ("authenticated", "anonymous"):
                if not c.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)).fetchone():
                    c.execute(sql.SQL("CREATE ROLE {} NOLOGIN").format(sql.Identifier(role)))
            stubs = STUBS.read_text(encoding="utf-8")
            stubs = "\n".join(l for l in stubs.splitlines() if not l.startswith("CREATE ROLE"))
            c.execute(stubs)
            c.execute(MIGRATION.read_text(encoding="utf-8"))

    @classmethod
    def tearDownClass(cls):
        with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
            c.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(cls.dbname)))

    # ---------------------------------------------------------------- fixtures
    def connect(self):
        return psycopg.connect(self.dsn, autocommit=True)

    def make_user(self, verified=True, name="student"):
        with self.connect() as c:
            return c.execute(
                'INSERT INTO neon_auth."user" (email, name, "emailVerified") VALUES (%s, %s, %s) RETURNING id',
                (f"{uuid.uuid4().hex[:8]}@example.com", name, verified),
            ).fetchone()[0]

    def make_session(self, user_id, age_seconds=0, expired=False):
        now = datetime.now(timezone.utc)
        created = now - timedelta(seconds=age_seconds)
        expires = now - timedelta(minutes=1) if expired else now + timedelta(days=7)
        with self.connect() as c:
            return c.execute(
                'INSERT INTO neon_auth.session (token, "userId", "createdAt", "expiresAt") '
                "VALUES (%s, %s, %s, %s) RETURNING id",
                (uuid.uuid4().hex, user_id, created, expires),
            ).fetchone()[0]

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

    def as_api(self, user_id, nonce, query, role="authenticated"):
        """Run a query the way the Data API would for this JWT subject and header."""
        with self.connect() as c, c.transaction():
            c.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(role)))
            claims = json.dumps({"sub": str(user_id), "role": role}) if user_id else ""
            headers = json.dumps({"x-psu-session": str(nonce)} if nonce else {})
            c.execute("SELECT set_config('request.jwt.claims', %s, true)", (claims,))
            c.execute("SELECT set_config('request.headers', %s, true)", (headers,))
            return c.execute(query).fetchall()


class ClaimSessionTests(MigrationTestCase):
    def test_first_claim_creates_profile_and_nonce(self):
        u = self.make_user(name="Arun_1")
        status, nonce = self.claim(u, self.make_session(u), "Arun_1")
        self.assertEqual(status, "ok")
        self.assertIsNotNone(nonce)
        with self.connect() as c:
            row = c.execute("SELECT username, active_session_nonce FROM profiles WHERE user_id=%s", (u,)).fetchone()
        self.assertEqual(row, ("Arun_1", nonce))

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

    def test_unknown_foreign_or_expired_session_is_refused(self):
        u, other = self.make_user(), self.make_user()
        self.assertEqual(self.claim(u, uuid.uuid4()), ("invalid_session", None))
        self.assertEqual(self.claim(u, self.make_session(other)), ("invalid_session", None))
        self.assertEqual(self.claim(u, self.make_session(u, expired=True)), ("invalid_session", None))

    def test_unverified_user_cannot_claim(self):
        u = self.make_user(verified=False)
        self.assertEqual(self.claim(u, self.make_session(u)), ("unverified", None))

    def test_claim_locks_before_deciding(self):
        """A claim racing an uncommitted newer claim must wait for it, then lose.

        Deterministic: the newer claim holds the profile row lock in an open
        transaction; the older session's claim runs in a thread and must block
        (seen in pg_stat_activity) before we commit. Without FOR UPDATE the older
        claim decides on a stale row and overwrites the newer session.
        """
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
        with self.connect() as c:
            active = c.execute("SELECT active_session_id FROM profiles WHERE user_id=%s", (u,)).fetchone()[0]
        self.assertEqual(active, newer)

    def test_username_rules(self):
        a, b, c_ = self.make_user(), self.make_user(), self.make_user()
        self.claim(a, self.make_session(a), "Priya")
        self.assertEqual(self.claim(b, self.make_session(b), "priya")[0], "ok", "taken name never blocks login")
        self.claim(c_, self.make_session(c_), "bad name!")
        with self.connect() as c:
            names = dict(c.execute("SELECT user_id, username FROM profiles WHERE user_id IN (%s,%s,%s)", (a, b, c_)).fetchall())
        self.assertEqual(names, {a: "Priya", b: None, c_: None})

    def test_deleting_the_auth_user_removes_the_profile(self):
        u = self.make_user()
        self.claim(u, self.make_session(u))
        with self.connect() as c:
            c.execute('DELETE FROM neon_auth."user" WHERE id=%s', (u,))
            self.assertIsNone(c.execute("SELECT 1 FROM profiles WHERE user_id=%s", (u,)).fetchone())


class DataApiAuthorizationTests(MigrationTestCase):
    def setUp(self):
        self.name = f"Meena_{uuid.uuid4().hex[:6]}"  # usernames are unique per DB
        self.u = self.make_user(name=self.name)
        self.s = self.make_session(self.u)
        _, self.nonce = self.claim(self.u, self.s, self.name)

    def assertRefused(self, fn, sqlstate):
        with self.assertRaises(psycopg.Error) as ctx:
            fn()
        self.assertEqual(ctx.exception.sqlstate, sqlstate)

    def test_current_session_reads_own_profile(self):
        rows = self.as_api(self.u, self.nonce, "SELECT username FROM public.my_profile()")
        self.assertEqual(rows, [(self.name,)])

    def test_missing_or_stale_nonce_gets_session_conflict(self):
        self.assertRefused(lambda: self.as_api(self.u, None, "SELECT * FROM public.my_profile()"), "PSU01")
        self.assertRefused(lambda: self.as_api(self.u, uuid.uuid4(), "SELECT * FROM public.my_profile()"), "PSU01")
        newer = self.make_session(self.u)
        _, fresh = self.claim(self.u, newer)
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT * FROM public.my_profile()"), "PSU01")
        self.assertEqual(len(self.as_api(self.u, fresh, "SELECT * FROM public.my_profile()")), 1)

    def test_another_students_nonce_does_not_work(self):
        v = self.make_user()
        _, v_nonce = self.claim(v, self.make_session(v))
        self.assertRefused(lambda: self.as_api(self.u, v_nonce, "SELECT * FROM public.my_profile()"), "PSU01")

    def test_no_jwt_is_not_authenticated(self):
        self.assertRefused(lambda: self.as_api(None, None, "SELECT * FROM public.my_profile()"), "28000")

    def test_anonymous_role_cannot_call_my_profile(self):
        self.assertRefused(
            lambda: self.as_api(None, None, "SELECT * FROM public.my_profile()", role="anonymous"), "42501")

    def test_students_cannot_touch_profiles_table_or_claim(self):
        self.assertRefused(lambda: self.as_api(self.u, self.nonce, "SELECT * FROM public.profiles"), "42501")
        self.assertRefused(lambda: self.as_api(
            self.u, self.nonce, f"SELECT * FROM app_private.claim_session('{self.u}', '{self.s}', null)"), "42501")
        self.assertRefused(lambda: self.as_api(
            self.u, self.nonce, "UPDATE public.profiles SET username='x'"), "42501")

    def test_worker_role_has_only_claim(self):
        def as_worker(q):
            with self.connect() as c, c.transaction():
                c.execute("SET LOCAL ROLE psu_worker")
                return c.execute(q).fetchall()
        self.assertRefused(lambda: as_worker("SELECT * FROM public.profiles"), "42501")
        self.assertRefused(lambda: as_worker('SELECT * FROM neon_auth."user"'), "42501")
        self.assertRefused(lambda: as_worker("SELECT * FROM public.my_profile()"), "42501")


class PreconditionTests(unittest.TestCase):
    def test_migration_refuses_a_branch_without_the_data_api(self):
        name = f"psu9b_{uuid.uuid4().hex[:10]}"
        with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
            c.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            with psycopg.connect(_db_dsn(name), autocommit=True) as c:
                with self.assertRaisesRegex(psycopg.Error, "Data API is not enabled"):
                    c.execute(MIGRATION.read_text(encoding="utf-8"))
        finally:
            with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
                c.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


if __name__ == "__main__":
    unittest.main()
