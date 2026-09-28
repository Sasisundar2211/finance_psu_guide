"""SQL tests for migration 0005 (R2: index for the 0004 superseded-nonce prune), on a throwaway
PG 18 (the base fixture applies every migrations/*.sql; setUp removes the index so each test
starts from "0004 applied, 0005 not applied"). Proves: the prune stops scanning the whole table, behaviour and grants are
unchanged, and both rollbacks (0005 down, and 0004 down on top of 0005) work.
"""
import re
import unittest
from pathlib import Path

import psycopg

from test_owner_cms import CmsTestCase
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP5 = DB / "migrations" / "0005_superseded_nonces_index.sql"
DOWN5 = DB / "rollback" / "0005_superseded_nonces_index.down.sql"
UP4 = DB / "migrations" / "0004_cms_reader_access.sql"
DOWN4 = DB / "rollback" / "0004_cms_reader_access.down.sql"
# The trigger's prune, exactly as in 0004.
PRUNE = "DELETE FROM app_private.superseded_nonces WHERE superseded_at < now() - interval '30 days'"


class Migration0005Tests(CmsTestCase):
    def setUp(self):
        super().setUp()
        # One database per class: start every test from "0004 applied, 0005 not applied, no history".
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            if c.execute("SELECT to_regclass('app_private.superseded_nonces') IS NULL").fetchone()[0]:
                c.execute(UP4.read_text(encoding="utf-8"))
            c.execute("DROP INDEX IF EXISTS app_private.superseded_nonces_superseded_at_idx")
            c.execute("TRUNCATE app_private.superseded_nonces")

    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def index_exists(self):
        with self.connect() as c:
            return c.execute(
                "SELECT to_regclass('app_private.superseded_nonces_superseded_at_idx') IS NOT NULL").fetchone()[0]

    def fill(self, n=200_000):
        """Steady state at an assumed ~6 700 displacements/day: n nonces inside the 30-day window, plus
        the 3 that expired since the previous displacement (the prune runs on EVERY displacement, so each
        run deletes only a handful of rows; the cost that matters is finding them)."""
        with self.connect() as c:
            c.execute("TRUNCATE app_private.superseded_nonces")
            c.execute("INSERT INTO app_private.superseded_nonces (nonce, superseded_at) "
                      "SELECT gen_random_uuid(), now() - (i * interval '29 days' / %s) "
                      "FROM generate_series(1, %s) i", (n, n))
            c.execute("INSERT INTO app_private.superseded_nonces (nonce, superseded_at) "
                      "SELECT gen_random_uuid(), now() - interval '30 days 1 minute' FROM generate_series(1, 3)")
            c.execute("ANALYZE app_private.superseded_nonces")

    def prune_plan(self):
        """EXPLAIN (ANALYZE, BUFFERS) of the prune inside a rolled-back transaction."""
        with self.connect() as c:
            with c.transaction() as tx:
                rows = c.execute("EXPLAIN (ANALYZE, BUFFERS) " + PRUNE).fetchall()
                raise psycopg.Rollback(tx)
        return "\n".join(r[0] for r in rows)

    @staticmethod
    def buffers(plan):
        """Shared buffers touched by the whole statement (the first Buffers line is the root node's)."""
        line = next(l for l in plan.splitlines() if "Buffers:" in l)
        return sum(int(x) for x in re.findall(r"(?:hit|read|dirtied|written)=(\d+)", line))

    def test_prune_uses_the_index_and_touches_far_fewer_buffers(self):
        self.fill()
        before = self.prune_plan()
        self.run_as_owner(UP5)
        self.assertTrue(self.index_exists())
        after = self.prune_plan()
        self.assertIn("Seq Scan on superseded_nonces", before)
        self.assertRegex(after, r"(Index|Bitmap Index) Scan .*superseded_nonces_superseded_at_idx")
        print(f"\n[R2] steady-state prune (3 expired of 200 003): buffers before {self.buffers(before)}, "
              f"after {self.buffers(after)}")
        self.assertLess(self.buffers(after) * 5, self.buffers(before), "at least 5x fewer buffers")

    def test_behaviour_and_grants_unchanged(self):
        self.run_as_owner(UP5)
        u, _, n1 = self.login()
        self.claim(u, self.make_session(u))
        self.assertTrue(self.worker("cms_nonce_superseded", n1))
        with self.connect() as c:
            c.execute("UPDATE app_private.superseded_nonces SET superseded_at = now() - interval '31 days' "
                      "WHERE nonce = %s", (n1,))
        v, _, m1 = self.login()
        self.claim(v, self.make_session(v))
        self.assertFalse(self.worker("cms_nonce_superseded", n1), "30-day retention still enforced")
        self.assertTrue(self.worker("cms_nonce_superseded", m1))
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL ROLE psu_worker")
            with self.assertRaises(psycopg.Error):
                c.execute("SELECT * FROM app_private.superseded_nonces").fetchall()

    def test_requires_0004_and_refuses_double_apply(self):
        self.run_as_owner(UP5)
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(UP5)  # index already exists
        self.run_as_owner(DOWN5)
        self.run_as_owner(DOWN4)
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(UP5)  # 0004 absent

    def test_rollbacks(self):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta; CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations "
                      "(name text PRIMARY KEY, sha256 text); INSERT INTO psu_meta.applied_migrations VALUES "
                      "('0004_cms_reader_access.sql','y'), ('0005_superseded_nonces_index.sql','z') "
                      "ON CONFLICT DO NOTHING")
        self.run_as_owner(UP5)
        self.run_as_owner(DOWN5)
        self.assertFalse(self.index_exists())
        with self.connect() as c:
            ledger = [r[0] for r in c.execute("SELECT name FROM psu_meta.applied_migrations ORDER BY 1")]
        self.assertEqual(ledger, ["0004_cms_reader_access.sql"], "only 0005's ledger row removed")
        u, _, n1 = self.login()
        self.claim(u, self.make_session(u))
        self.assertTrue(self.worker("cms_nonce_superseded", n1), "0004 keeps working without the index")
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN5)  # nothing to roll back
        # 0004's own rollback also works with 0005 applied (DROP TABLE drops the index).
        self.run_as_owner(UP5)
        self.run_as_owner(DOWN4)
        self.assertFalse(self.index_exists())


if __name__ == "__main__":
    unittest.main()
