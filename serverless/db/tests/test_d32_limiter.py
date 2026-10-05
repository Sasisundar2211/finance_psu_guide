"""SQL tests for migration 0012 — D32 rev 4 per-account authentication limiter.

Spec: tasks/reviews/D32-security-spec-rev4.md (approved 2026-09-30, DECISIONS.md D32, amendments A1–A3).
REQ-ACC-01..04, D20, D31.3 (psu_worker runs named server-only functions), D18.2 (SECURITY DEFINER in
app_private, pinned search_path), D30 (no cron: pruning is bounded and inline).

Time: the functions use the database clock only (rev 4 §6). Tests "advance time" by moving a row's
timestamps into the past as the superuser (e.g. blocked_until = now() - 1 s ends a cool-down), never by
faking now(). Shard caps are lowered by a test-only build (CAP) that rewrites 62500 in 0012 only.

Concurrency cases (T-3, T-4, T-5, T-7, T-10 concurrent) live in test_d32_concurrency.py.
"""
import os
import unittest
from pathlib import Path

import psycopg

from test_profiles_session import OWNER, OWNER_PW, _create_db, _drop_db, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0012_d32_limiter.sql"
DOWN = DB / "rollback" / "0012_d32_limiter.down.sql"
PROD_SHARD_CAP = 62500
LADDER = [60, 120, 240, 480, 900]
GRANTED = {
    "d32_hit(bytea,text,bytea,integer)",
    "d32_success(bytea,bytea)",
    "d32_reset_identity(text)",
    "d32_after_reset(bytea)",
    "d32_email_hit(bytea,text)",
    "d32_sms_hit(bytea,integer,integer,integer)",   # 0014 (D35-4)
}
INTERNAL = {
    "d32_email_budget(text,integer,integer)",   # 6.6: the sixth contract function, no grants
    "d32_admit(bytea,text,smallint)",           # §6 internal helpers
    "d32_overflow(smallint)",
    "d32_prune(smallint)",
}
TABLES = ["auth_throttle", "auth_throttle_shard", "auth_device_epoch", "auth_email_budget"]


def key(shard=None):
    """A random 32-byte key; with `shard`, its first byte puts it in that shard (get_byte(key, 0) % 16)."""
    b = os.urandom(32)
    return b if shard is None else bytes([shard]) + b[1:]


def migration_files(cap=None):
    out = []
    for f in sorted((DB / "migrations").glob("*.sql")):
        text = f.read_text(encoding="utf-8")
        if cap is not None and f.name.startswith("0012_"):
            assert str(PROD_SHARD_CAP) in text, "0012 must spell the shard cap as 62500"
            text = text.replace(str(PROD_SHARD_CAP), str(cap))
        out.append(text)
    return out


class D32Case(unittest.TestCase):
    CAP = None  # None = production build (62500 per shard); an int = test-only lowered cap

    @classmethod
    def setUpClass(cls):
        cls.dbname = _create_db()
        try:
            with psycopg.connect(_dsn(cls.dbname, OWNER, OWNER_PW), autocommit=True) as c:
                for text in migration_files(cls.CAP):
                    c.execute(text)
            cls.dsn = _dsn(cls.dbname)
        except Exception:
            _drop_db(cls.dbname)
            raise

    @classmethod
    def tearDownClass(cls):
        _drop_db(cls.dbname)

    def setUp(self):
        with self.connect() as c:   # every test starts from an empty limiter
            c.execute("DELETE FROM app_private.auth_throttle")
            c.execute("UPDATE app_private.auth_throttle_shard SET rows = 0, overflow_window_start = 'epoch', overflow_attempts = 0")
            c.execute("DELETE FROM app_private.auth_device_epoch")
            c.execute("DELETE FROM app_private.auth_email_budget")

    # ------------------------------------------------------------------ plumbing
    def connect(self):
        return psycopg.connect(self.dsn, autocommit=True)

    def worker(self, query, params=None, conn=None):
        """Run `query` exactly as the Worker role does (SET LOCAL ROLE psu_worker)."""
        own = conn is None
        conn = conn or self.connect()
        try:
            with conn.transaction():
                conn.execute("SET LOCAL ROLE psu_worker")
                return conn.execute(query, params or None).fetchall()
        finally:
            if own:
                conn.close()

    def q(self, query, *params):
        with self.connect() as c:
            return c.execute(query, params or None).fetchall()

    def one(self, query, *params):
        rows = self.q(query, *params)
        return rows[0] if rows else None

    # ------------------------------------------------------------------ D32 calls
    def hit(self, acct, dev=None, epoch=None, conn=None):
        return self.worker("SELECT allowed, retry_after, device_valid FROM app_private.d32_hit(%s, 'signin', %s, %s)",
                           (acct, dev, epoch), conn)[0]

    def success(self, acct, dev=None):
        return self.worker("SELECT epoch FROM app_private.d32_success(%s, %s)", (acct, dev))[0][0]

    def after_reset(self, acct):
        return self.worker("SELECT epoch FROM app_private.d32_after_reset(%s)", (acct,))[0][0]

    def email(self, acct, kind="reset"):
        return self.worker("SELECT allowed, retry_after FROM app_private.d32_email_hit(%s, %s)", (acct, kind))[0]

    def reset_identity(self, token):
        return self.worker("SELECT app_private.d32_reset_identity(%s)", (token,))[0][0]

    def refused(self, fn, sqlstate):
        with self.assertRaises(psycopg.Error) as ctx:
            fn()
        self.assertEqual(ctx.exception.sqlstate, sqlstate, str(ctx.exception))
        return ctx.exception

    # ------------------------------------------------------------------ state
    def row(self, k, bucket="signin"):
        r = self.q("""SELECT attempts, strikes, recovery_used, blocked_until IS NOT NULL AND blocked_until > now(),
                             day_attempts, shard
                      FROM app_private.auth_throttle WHERE key = %s AND bucket = %s""", k, bucket)
        if not r:
            return None
        a, s, rec, blocked, day, shard = r[0]
        return {"attempts": a, "strikes": s, "recovery_used": rec, "blocked": blocked, "day_attempts": day, "shard": shard}

    def set_row(self, k, bucket="signin", **exprs):
        sets = ", ".join(f"{col} = {expr}" for col, expr in exprs.items())
        with self.connect() as c:
            n = c.execute(f"UPDATE app_private.auth_throttle SET {sets} WHERE key = %s AND bucket = %s", (k, bucket)).rowcount
        self.assertEqual(n, 1, "row to adjust must exist")

    def end_block(self, k, bucket="signin"):
        """The running cool-down has just been served (the window itself is not moved)."""
        self.set_row(k, bucket, blocked_until="now() - interval '1 second'")

    def shard_rows(self, shard):
        return self.one("SELECT rows FROM app_private.auth_throttle_shard WHERE shard = %s", shard)[0]

    def stored(self, shard):
        return self.one("SELECT count(*) FROM app_private.auth_throttle WHERE shard = %s", shard)[0]

    def assertInvariant(self):
        """§3.1 / T-6: the reconciliation query shipped with the migration reports no mismatch."""
        self.assertEqual(self.q("SELECT shard, rows, actual FROM app_private.d32_reconcile WHERE rows <> actual"), [])
        self.assertEqual(self.q("""SELECT s.shard FROM app_private.auth_throttle_shard s
                                   WHERE s.rows <> (SELECT count(*) FROM app_private.auth_throttle t WHERE t.shard = s.shard)"""), [])

    def seed(self, shard, n, expired, bucket="signin"):
        """n stored rows in `shard` (expired or live), counter kept exact. Returns their keys."""
        keys = [key(shard) for _ in range(n)]
        exp = "now() - interval '1 minute'" if expired else "now() + interval '1 hour'"
        with self.connect() as c:
            for k in keys:
                c.execute(f"""INSERT INTO app_private.auth_throttle (key, bucket, shard, window_start, attempts, day_start, expires_at)
                              VALUES (%s, %s, %s, now() - interval '1 hour', 1, now(), {exp})""", (k, bucket, shard))
            c.execute("UPDATE app_private.auth_throttle_shard SET rows = rows + %s WHERE shard = %s", (n, shard))
        return keys

    def fill(self, shard, cap):
        """Fill `shard` to `cap` with live rows (no expired rows)."""
        return self.seed(shard, cap - self.shard_rows(shard), expired=False)

    def fn_calls(self, query, params, *fns):
        """Run `query` as psu_worker with function tracking; return {fn: calls in this transaction}."""
        with self.connect() as c, c.transaction():
            c.execute("SET LOCAL track_functions = 'all'")
            c.execute("SET LOCAL ROLE psu_worker")
            result = c.execute(query, params or None).fetchall()
            c.execute("RESET ROLE")
            calls = dict(c.execute("""SELECT funcname, calls FROM pg_stat_xact_user_functions
                                      WHERE schemaname = 'app_private' AND funcname = ANY(%s)""", (list(fns),)).fetchall())
        return result, {f: calls.get(f, 0) for f in fns}


# =========================================================================== T-1
class CooldownLadderTests(D32Case):
    """T-1: §7 exact state machine — B = 5, W = 15 min, L = 60/120/240/480/900, one recovery, decay 24 h."""

    def test_five_forwarded_then_sixth_denied_for_60s_and_not_counted(self):
        a = key()
        for i in range(5):
            self.assertEqual(self.hit(a), (True, 0, False), f"attempt {i + 1}")
        self.assertEqual(self.hit(a), (False, 60, False))
        self.assertEqual(self.row(a), {"attempts": 5, "strikes": 1, "recovery_used": False, "blocked": True,
                                       "day_attempts": 0, "shard": a[0] % 16})

    def test_blocked_requests_are_not_counted_and_add_no_strike(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        for _ in range(5):
            allowed, retry, _ = self.hit(a)
            self.assertFalse(allowed)
            self.assertTrue(1 <= retry <= 60, retry)
        r = self.row(a)
        self.assertEqual((r["attempts"], r["strikes"]), (5, 1), "blocked requests never count or escalate")

    def test_ladder_with_exactly_one_recovery_after_each_cooldown(self):
        a = key()
        for _ in range(5):
            self.hit(a)
        self.assertEqual(self.hit(a), (False, 60, False))
        for expected in LADDER[1:] + [900, 900]:
            self.end_block(a)
            self.assertEqual(self.hit(a), (True, 0, False), "exactly one recovery attempt, inside the window")
            self.assertTrue(self.row(a)["recovery_used"])
            self.assertEqual(self.hit(a), (False, expected, False), "the next request after a failed recovery")
        self.assertEqual(self.row(a)["strikes"], 7)

    def test_strikes_are_capped_at_10_and_cooldown_at_900(self):
        a = key()
        for _ in range(5):
            self.hit(a)
        self.hit(a)
        for _ in range(12):
            self.end_block(a)
            self.hit(a)
            allowed, retry, _ = self.hit(a)
            self.assertFalse(allowed)
            self.assertLessEqual(retry, 900)
        self.assertEqual(self.row(a)["strikes"], 10)

    def test_recovery_after_15_minutes_restores_the_full_budget_and_keeps_strikes(self):
        a = key()
        for _ in range(6):
            self.hit(a)   # strike 1, blocked 60 s
        self.set_row(a, window_start="now() - interval '15 minutes 1 second'", blocked_until="now() - interval '1 second'")
        for i in range(5):
            self.assertEqual(self.hit(a), (True, 0, False), f"rolled window: attempt {i + 1} of a full budget")
        r = self.row(a)
        self.assertEqual((r["attempts"], r["strikes"]), (5, 1), "strikes survive a window roll (decay only by rule 1)")
        # §7 rule 5, literally: a cool-down was served (blocked_until <= now) and recovery_used was reset by the roll.
        self.assertEqual(self.hit(a), (True, 0, False))
        self.assertEqual(self.hit(a), (False, 120, False), "the ladder continues from the kept strike")

    def test_window_rolls_at_attempts_5_when_never_blocked(self):
        a = key()
        for _ in range(5):
            self.hit(a)
        self.set_row(a, window_start="now() - interval '15 minutes 1 second'")
        self.assertEqual(self.hit(a), (True, 0, False))
        self.assertEqual(self.row(a)["attempts"], 1, "a full budget, not a lone recovery attempt")

    def test_no_roll_while_blocked(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        self.set_row(a, window_start="now() - interval '1 hour'")   # window long over, cool-down still running
        allowed, retry, _ = self.hit(a)
        self.assertFalse(allowed)
        self.assertEqual(self.row(a)["attempts"], 5)

    def test_strikes_decay_after_24h_without_a_block(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        self.set_row(a, strikes="4", last_block_at="now() - interval '24 hours 1 second'",
                     blocked_until="now() - interval '24 hours'", window_start="now() - interval '24 hours'")
        for _ in range(5):
            self.assertTrue(self.hit(a)[0])
        self.assertEqual(self.row(a)["strikes"], 0, "rule 1: decayed")
        self.hit(a)   # §7 rule 5: one recovery (an old cool-down was served)
        self.assertEqual(self.hit(a), (False, 60, False), "decayed strikes restart the ladder at 60 s")

    def test_no_decay_before_24h(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        self.set_row(a, strikes="4", last_block_at="now() - interval '23 hours'", blocked_until="now() - interval '23 hours'")
        self.hit(a)   # recovery
        self.assertEqual(self.hit(a), (False, 900, False), "strike 5 → 900 s")

    def test_expires_at_keeps_the_row_alive_for_decay(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        gap = self.one("""SELECT extract(epoch FROM expires_at - (last_block_at + interval '24 hours'))
                          FROM app_private.auth_throttle WHERE key = %s""", a)[0]
        self.assertGreaterEqual(gap, 0, "while strikes > 0, expires_at >= last_block_at + 24 h")

    def test_expires_at_without_strikes_is_window_plus_30_min(self):
        a = key()
        self.hit(a)
        secs = self.one("""SELECT extract(epoch FROM expires_at - (window_start + interval '45 minutes'))
                           FROM app_private.auth_throttle WHERE key = %s""", a)[0]
        self.assertAlmostEqual(float(secs), 0, delta=1)

    def test_retry_after_is_exact_remaining_cooldown(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        self.set_row(a, blocked_until="now() + interval '37.2 seconds'")
        self.assertEqual(self.hit(a), (False, 38, False), "ceil of the remaining cool-down")
        self.set_row(a, blocked_until="now() + interval '0.2 seconds'")
        self.assertEqual(self.hit(a)[1], 1, "never 0 while denied")


# =========================================================================== T-2 (A1)
class SuccessClearsTests(D32Case):
    def test_success_clears_signin_and_creates_no_epoch_row(self):
        a = key()
        for _ in range(6):
            self.hit(a)
        before = self.shard_rows(a[0] % 16)
        self.assertEqual(self.success(a), 0, "epoch 0 when no row exists")
        self.assertIsNone(self.row(a))
        self.assertEqual(self.shard_rows(a[0] % 16), before - 1)
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_device_epoch")[0][0], 0, "never creates an epoch row")
        self.assertEqual(self.hit(a), (True, 0, False))
        self.assertEqual((self.row(a)["attempts"], self.row(a)["strikes"]), (1, 0), "fresh row at strike 0")
        self.assertInvariant()

    def test_success_returns_existing_epoch(self):
        a = key()
        self.after_reset(a)
        self.after_reset(a)
        self.assertEqual(self.success(a), 2)
        self.assertEqual(self.q("SELECT epoch FROM app_private.auth_device_epoch WHERE key = %s", a), [(2,)])

    def test_a1a_device_budget_is_clean_after_a_trusted_device_success(self):
        a, d = key(3), key(9)
        for _ in range(6):
            self.hit(a, d, 0)
        self.assertTrue(self.row(d, "device")["blocked"])
        self.success(a, d)
        self.assertIsNone(self.row(d, "device"))
        self.assertEqual(self.hit(a, d, 0), (True, 0, True))
        self.assertEqual((self.row(d, "device")["attempts"], self.row(d, "device")["strikes"]), (1, 0))
        self.assertInvariant()

    def test_a1b_trusted_device_success_lifts_an_attacker_signin_lockout(self):
        a, d = key(), key()
        for _ in range(6):
            self.hit(a)   # attacker without the cookie
        self.assertTrue(self.row(a)["blocked"])
        self.assertEqual(self.hit(a, d, 0), (True, 0, True), "the owner's trusted device is not locked out")
        self.success(a, d)
        self.assertIsNone(self.row(a), "shared signin lockout cleared")
        self.assertIsNone(self.row(d, "device"))

    def test_a1c_without_device_key_only_signin_is_deleted(self):
        a, d = key(), key()
        self.hit(a)
        self.hit(a, d, 0)
        self.success(a)
        self.assertIsNone(self.row(a))
        self.assertIsNotNone(self.row(d, "device"))
        self.assertInvariant()

    def test_a1d_counters_exact_across_shards(self):
        for same in (True, False):
            with self.subTest(same_shard=same):
                a = key(4)
                d = key(4 if same else 11)
                self.hit(a)
                self.hit(a, d, 0)
                self.success(a, d)
                self.assertInvariant()
                self.assertEqual(self.shard_rows(4), 0)
                self.assertEqual(self.shard_rows(11), 0)

    def test_success_on_unknown_keys_is_a_noop(self):
        self.assertEqual(self.success(key(), key()), 0)
        self.assertInvariant()


# =========================================================================== T-8 (SQL part)
class TrustedDeviceSelectionTests(D32Case):
    def test_matching_epoch_uses_the_device_bucket(self):
        a, d = key(), key()
        self.assertEqual(self.hit(a, d, 0), (True, 0, True))
        self.assertIsNotNone(self.row(d, "device"))
        self.assertIsNone(self.row(a), "the shared bucket is untouched")

    def test_mismatched_epoch_uses_signin_in_the_same_call(self):
        a, d = key(), key()
        self.assertEqual(self.hit(a, d, 1), (True, 0, False), "missing epoch row = epoch 0")
        self.assertIsNotNone(self.row(a))
        self.assertIsNone(self.row(d, "device"))

    def test_no_device_key_uses_signin(self):
        a = key()
        self.assertEqual(self.hit(a), (True, 0, False))

    def test_epoch_is_looked_up_by_account_key_never_by_device_key(self):
        a, d = key(), key()
        with self.connect() as c:   # a decoy epoch row keyed by the DEVICE key
            c.execute("INSERT INTO app_private.auth_device_epoch (key, epoch) VALUES (%s, 5)", (d,))
        self.assertEqual(self.hit(a, d, 5)[2], False, "account epoch is 0, the device-keyed row is ignored")
        self.assertEqual(self.hit(a, d, 0)[2], True)
        self.after_reset(a)
        self.assertEqual(self.hit(a, d, 1)[2], True)
        self.assertEqual(self.hit(a, d, 0)[2], False)

    def test_device_and_signin_budgets_are_independent(self):
        a, d = key(), key()
        for _ in range(6):
            self.hit(a)
        for _ in range(5):
            self.assertEqual(self.hit(a, d, 0), (True, 0, True))
        self.assertEqual(self.hit(a, d, 0), (False, 60, True))


# =========================================================================== T-9 / T-10 (sequential)
class ResetTests(D32Case):
    def test_first_reset_creates_epoch_1_then_increments(self):
        a = key()
        self.assertEqual(self.after_reset(a), 1)
        self.assertEqual(self.after_reset(a), 2)

    def test_reset_clears_signin_bumps_epoch_and_leaves_device_rows(self):
        a, d = key(2), key(7)
        for _ in range(6):
            self.hit(a)
        for _ in range(3):
            self.hit(a, d, 0)
        dev_before = self.row(d, "device")
        self.assertEqual(self.after_reset(a), 1)
        self.assertIsNone(self.row(a), "signin row cleared")
        self.assertEqual(self.row(d, "device"), dev_before, "device rows expire naturally, untouched")
        self.assertEqual(self.shard_rows(7), 1, "still counted in its shard")
        self.assertEqual(self.hit(a, d, 0), (True, 0, False), "old-epoch cookie → device_valid = false")
        self.assertEqual(self.hit(a, d, 1), (True, 0, True))
        self.assertInvariant()

    def test_reset_on_an_unknown_account_only_creates_the_epoch(self):
        a = key()
        self.after_reset(a)
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_throttle")[0][0], 0)


class ResetIdentityTests(D32Case):
    """T-10: pins Neon Auth's verification schema (identifier 'reset-password:<token>', value = user id)."""

    def setUp(self):
        super().setUp()
        with self.connect() as c:
            self.uid = c.execute("""INSERT INTO neon_auth."user" (email, name, "emailVerified")
                                    VALUES (%s, 'x', true) RETURNING id""", (f"  Mixed.{os.urandom(3).hex()}@Example.COM ",)).fetchone()[0]
            self.email = c.execute('SELECT lower(trim(email)) FROM neon_auth."user" WHERE id = %s', (self.uid,)).fetchone()[0]

    def token(self, identifier_prefix="reset-password:", expires="now() + interval '1 hour'", value=None):
        tok = os.urandom(12).hex()
        with self.connect() as c:
            c.execute(f"""INSERT INTO neon_auth.verification (identifier, value, "expiresAt")
                          VALUES (%s, %s, {expires})""", (identifier_prefix + tok, str(value or self.uid)))
        return tok

    def test_valid_token_returns_the_normalised_email(self):
        self.assertEqual(self.reset_identity(self.token()), self.email)

    def test_expired_unknown_and_other_type_tokens_return_null(self):
        self.assertIsNone(self.reset_identity(self.token(expires="now() - interval '1 second'")))
        self.assertIsNone(self.reset_identity("nope" + os.urandom(8).hex()))
        self.assertIsNone(self.reset_identity(self.token(identifier_prefix="email-verification:")))
        self.assertIsNone(self.reset_identity(self.token(value="00000000-0000-0000-0000-000000000000")))

    def test_like_patterns_in_the_token_do_not_match(self):
        self.token()
        self.assertIsNone(self.reset_identity("%"))
        self.assertIsNone(self.reset_identity("_" * 24))

    def test_token_length_is_validated(self):
        self.refused(lambda: self.reset_identity(""), "22023")
        self.refused(lambda: self.reset_identity("x" * 513), "22023")
        self.assertIsNone(self.reset_identity("x" * 512))


# =========================================================================== §3.2 / §3.4 / T-6
class AdmissionPruneTests(D32Case):
    CAP = 100

    def test_new_key_admission_increments_its_shard_counter(self):
        a = key(6)
        self.hit(a)
        self.hit(a)
        self.assertEqual(self.shard_rows(6), 1)
        self.assertInvariant()

    def test_routine_prune_deletes_at_most_20_expired_rows_in_own_shard_only(self):
        self.seed(8, 25, expired=True)
        other = self.seed(9, 5, expired=True)
        live = self.seed(8, 5, expired=False)
        self.hit(key(8))
        self.assertEqual(self.stored(8), 25 - 20 + 5 + 1)
        self.assertEqual(self.stored(9), 5, "other shards untouched")
        for k in live + other:
            self.assertIsNotNone(self.row(k), "live and foreign rows are never pruned")
        self.assertInvariant()

    def test_routine_prune_runs_for_an_existing_key_too(self):
        a = key(8)
        self.hit(a)
        self.seed(8, 3, expired=True)
        self.hit(a)
        self.assertEqual(self.stored(8), 1)
        self.assertInvariant()

    def test_prune_skips_locked_rows_and_never_blocks(self):
        locked = self.seed(10, 1, expired=True)[0]
        self.seed(10, 2, expired=True)
        with self.connect() as holder, holder.transaction():
            holder.execute("SELECT 1 FROM app_private.auth_throttle WHERE key = %s FOR UPDATE", (locked,))
            with self.connect() as c:
                c.execute("SET lock_timeout = '2s'")
                self.hit(key(10), conn=c)
        self.assertIsNotNone(self.row(locked), "SKIP LOCKED: the locked row survives")
        self.assertEqual(self.stored(10), 2)
        self.assertInvariant()

    def test_full_shard_recovers_by_pruning_then_retries_once(self):
        self.seed(12, 25, expired=True)
        self.fill(12, 100)
        a = key(12)
        (res,), calls = self.fn_calls("SELECT allowed, retry_after, device_valid FROM app_private.d32_hit(%s, 'signin', NULL, NULL)",
                                      (a,), "d32_admit", "d32_prune", "d32_overflow")
        self.assertEqual(res, (True, 0, False))
        self.assertIsNotNone(self.row(a), "admitted after recovery: a real throttle row")
        self.assertEqual(calls, {"d32_admit": 2, "d32_prune": 2, "d32_overflow": 0},
                         "admit → prune → exactly one retry → routine prune")
        self.assertInvariant()

    def test_full_shard_without_expired_rows_retries_exactly_once_then_overflows(self):
        self.fill(13, 100)
        a = key(13)
        (res,), calls = self.fn_calls("SELECT allowed, retry_after, device_valid FROM app_private.d32_hit(%s, 'signin', NULL, NULL)",
                                      (a,), "d32_admit", "d32_prune", "d32_overflow")
        self.assertEqual(res, (True, 0, False), "first overflow slot")
        self.assertEqual(calls, {"d32_admit": 2, "d32_prune": 2, "d32_overflow": 1})
        self.assertIsNone(self.row(a), "overflow writes no throttle row")
        self.assertEqual(self.shard_rows(13), 100)
        self.assertInvariant()

    def test_existing_key_is_not_admitted_again(self):
        a = key(14)
        self.hit(a)
        (_,), calls = self.fn_calls("SELECT * FROM app_private.d32_hit(%s, 'signin', NULL, NULL)", (a,), "d32_admit")
        self.assertEqual(calls, {"d32_admit": 0})

    def test_overflow_budget_20_per_10s_with_exact_retry_after(self):
        self.fill(15, 100)
        results = [self.hit(key(15)) for _ in range(25)]
        self.assertEqual(sum(r[0] for r in results), 20)
        for allowed, retry, dv in results[20:]:
            self.assertFalse(allowed)
            self.assertTrue(1 <= retry <= 10, retry)
            self.assertFalse(dv)
        with self.connect() as c:
            c.execute("UPDATE app_private.auth_throttle_shard SET overflow_window_start = now() - interval '10 seconds' WHERE shard = 15")
        self.assertEqual(sum(self.hit(key(15))[0] for _ in range(25)), 20, "window rolled: 20 more")
        self.assertInvariant()

    def test_a2_valid_device_without_row_in_a_full_shard_fails_closed(self):
        self.fill(1, 100)
        a = key(2)
        self.hit(a)
        signin_before = self.row(a)
        ov_before = self.one("SELECT overflow_attempts FROM app_private.auth_throttle_shard WHERE shard = 1")
        e = self.refused(lambda: self.hit(a, key(1), 0), "PSU32")
        self.assertIn("D32_STORAGE_EXHAUSTED", str(e))
        self.assertEqual(self.row(a), signin_before, "no fallback to the shared signin bucket")
        self.assertEqual(self.one("SELECT overflow_attempts FROM app_private.auth_throttle_shard WHERE shard = 1"), ov_before,
                         "no overflow slot consumed")
        self.assertEqual(self.shard_rows(1), 100)
        self.assertInvariant()

    def test_a2_valid_device_with_existing_row_in_a_full_shard_continues(self):
        a, d = key(), key(1)
        self.hit(a, d, 0)
        self.fill(1, 100)
        self.assertEqual(self.hit(a, d, 0), (True, 0, True))
        self.assertEqual(self.row(d, "device")["attempts"], 2)

    def test_a2_invalid_device_cookie_in_a_full_shard_uses_signin_overflow(self):
        a = key(1)
        self.fill(1, 100)
        self.assertEqual(self.hit(a, key(1), 7), (True, 0, False), "stale epoch → shared bucket → overflow")

    def test_full_shard_victim_rows_are_never_removed(self):
        victim = key(5)
        for _ in range(6):
            self.hit(victim)
        self.seed(5, 10, expired=True)
        self.fill(5, 100)
        for _ in range(30):
            self.hit(key(5))
        r = self.row(victim)
        self.assertTrue(r["blocked"], "an un-expired victim row survives prunes and stays blocked")
        self.assertInvariant()


class ProductionCapTests(D32Case):
    """§3.4: the logical cap is exactly 1,000,000 stored rows = 16 × 62,500 (production build)."""

    def test_sixteen_shards_with_cap_62500_total_1000000(self):
        self.assertEqual(self.q("SELECT array_agg(shard ORDER BY shard) FROM app_private.auth_throttle_shard")[0][0], list(range(16)))
        checks = [c for (c,) in self.q("""SELECT pg_get_constraintdef(oid) FROM pg_constraint
                                         WHERE conrelid = 'app_private.auth_throttle_shard'::regclass AND contype = 'c'""")]
        self.assertTrue(any("62500" in c for c in checks), checks)
        self.assertEqual(16 * PROD_SHARD_CAP, 1_000_000)

    def test_admission_stops_exactly_at_62500(self):
        with self.connect() as c:
            c.execute("UPDATE app_private.auth_throttle_shard SET rows = 62499 WHERE shard = 3")
        try:
            a, b = key(3), key(3)
            self.hit(a)
            self.assertEqual(self.shard_rows(3), 62500, "the 62,500th row is admitted")
            self.hit(b)
            self.assertIsNone(self.row(b), "the next new key is not stored (overflow)")
            self.assertEqual(self.shard_rows(3), 62500)
            with self.assertRaises(psycopg.errors.CheckViolation), self.connect() as c:
                c.execute("UPDATE app_private.auth_throttle_shard SET rows = 62501 WHERE shard = 3")
        finally:
            with self.connect() as c:
                c.execute("DELETE FROM app_private.auth_throttle WHERE shard = 3")
                c.execute("UPDATE app_private.auth_throttle_shard SET rows = 0 WHERE shard = 3")

    def test_shard_is_first_key_byte_mod_16(self):
        for b in (0, 15, 16, 31, 255):
            k = bytes([b]) + os.urandom(31)
            self.hit(k)
            self.assertEqual(self.row(k)["shard"], b % 16)


# =========================================================================== T-11 e-mail (A3)
class EmailTests(D32Case):
    def test_three_per_hour_per_recipient_fourth_not_counted(self):
        r = key()
        for kind in ("signup", "verification", "reset"):
            self.assertEqual(self.email(r, kind), (True, 0), "shared across the three actions")
        allowed, retry = self.email(r, "reset")
        self.assertFalse(allowed)
        self.assertEqual(self.row(r, "email")["attempts"], 3, "denied → not counted")
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget")[0], 3)

    def test_a3a_hourly_retry_after_is_exact_until_oldest_send_plus_1h(self):
        r = key()
        for _ in range(3):
            self.email(r)
        self.set_row(r, "email", window_start="now() - interval '30 minutes'", day_start="now() - interval '30 minutes'")
        allowed, retry = self.email(r)
        self.assertFalse(allowed)
        self.assertIn(retry, (1799, 1800))

    def test_hourly_window_rolls_after_an_hour(self):
        r = key()
        for _ in range(3):
            self.email(r)
        self.set_row(r, "email", window_start="now() - interval '1 hour 1 second'")
        self.assertEqual(self.email(r), (True, 0))

    def test_a3b_daily_retry_after_exceeds_3600_and_is_not_clamped(self):
        r = key()
        self.email(r)
        self.set_row(r, "email", attempts="0", day_attempts="10", window_start="now() - interval '2 hours'",
                     day_start="now() - interval '2 hours'")
        allowed, retry = self.email(r)
        self.assertFalse(allowed)
        self.assertGreater(retry, 3600)
        self.assertIn(retry, (79199, 79200), "until day_start + 24 h")
        self.assertEqual(self.row(r, "email")["day_attempts"], 10)

    def test_daily_cap_counts_ten(self):
        r = key()
        for i in range(10):
            self.assertTrue(self.email(r)[0], i)
            self.set_row(r, "email", window_start="now() - interval '1 hour 1 second'")
        self.assertFalse(self.email(r)[0])

    def test_a3c_global_budget_retry_is_exact_seconds_to_utc_midnight(self):
        with self.connect() as c:
            c.execute("INSERT INTO app_private.auth_email_budget (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 250)")
        r = key()
        allowed, retry = self.email(r, "signup")
        to_midnight = self.one("""SELECT ceil(extract(epoch FROM (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day')
                                                     - (now() AT TIME ZONE 'UTC')))::int""")[0]
        self.assertFalse(allowed)
        self.assertLessEqual(abs(retry - to_midnight), 1)
        rec = self.row(r, "email")
        self.assertTrue(rec is None or rec["attempts"] == 0, "recipient not counted when the global budget denies")
        self.assertFalse(self.email(r, "verification")[0])
        self.assertEqual(self.email(r, "reset"), (True, 0), "reset may use the 50 reserve")

    def test_reserve_ends_at_300(self):
        with self.connect() as c:
            c.execute("INSERT INTO app_private.auth_email_budget (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 300)")
        self.assertFalse(self.email(key(), "reset")[0])

    def test_after_utc_midnight_the_new_day_allows(self):
        with self.connect() as c:
            c.execute("INSERT INTO app_private.auth_email_budget (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 300)")
            c.execute("UPDATE app_private.auth_email_budget SET day = day - 1")
        self.assertEqual(self.email(key(), "signup"), (True, 0))
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget WHERE day = (now() AT TIME ZONE 'UTC')::date")[0], 1)

    def test_budget_rows_pruned_to_30_days(self):
        with self.connect() as c:
            c.execute("""INSERT INTO app_private.auth_email_budget (day, sent)
                         SELECT (now() AT TIME ZONE 'UTC')::date - g, 1 FROM generate_series(1, 40) g""")
        self.email(key())
        oldest = self.one("""SELECT (now() AT TIME ZONE 'UTC')::date - min(day) FROM app_private.auth_email_budget""")[0]
        self.assertLessEqual(oldest, 30)

    def test_several_failing_limits_report_the_latest_moment(self):
        r = key()
        self.email(r)
        self.set_row(r, "email", attempts="3", day_attempts="10", window_start="now() - interval '30 minutes'",
                     day_start="now() - interval '1 hour'")
        with self.connect() as c:
            c.execute("UPDATE app_private.auth_email_budget SET sent = 300 WHERE day = (now() AT TIME ZONE 'UTC')::date")
        allowed, retry = self.email(r)
        latest = self.one("""SELECT ceil(extract(epoch FROM greatest(
                                 now() + interval '23 hours',
                                 (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC') - now()))::int""")[0]
        self.assertFalse(allowed)
        self.assertLessEqual(abs(retry - latest), 1)
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget")[0], 300, "no global slot consumed")

    def test_invalid_kind_and_key_raise_22023_and_write_nothing(self):
        self.refused(lambda: self.email(key(), "welcome"), "22023")
        self.refused(lambda: self.email(os.urandom(31), "reset"), "22023")
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_throttle")[0][0], 0)
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_email_budget")[0][0], 0)


class EmailOverflowTests(D32Case):
    CAP = 100

    def test_email_in_a_full_shard_overflows_without_a_row(self):
        self.fill(4, 100)
        r = key(4)
        self.assertEqual(self.email(r, "reset"), (True, 0))
        self.assertIsNone(self.row(r, "email"))
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget")[0], 1)
        self.assertInvariant()


# =========================================================================== input validation
class InputValidationTests(D32Case):
    def test_invalid_hit_inputs_raise_22023_and_write_nothing(self):
        cases = {
            "31-byte account key": lambda: self.hit(os.urandom(31)),
            "33-byte account key": lambda: self.hit(os.urandom(33)),
            "null account key": lambda: self.hit(None),
            "device key without epoch": lambda: self.hit(key(), key(), None),
            "epoch without device key": lambda: self.hit(key(), None, 0),
            "short device key": lambda: self.hit(key(), os.urandom(16), 0),
            "negative epoch": lambda: self.hit(key(), key(), -1),
            "email bucket": lambda: self.worker("SELECT * FROM app_private.d32_hit(%s, 'email')", (key(),)),
            "device bucket": lambda: self.worker("SELECT * FROM app_private.d32_hit(%s, 'device')", (key(),)),
        }
        for name, fn in cases.items():
            with self.subTest(name):
                self.refused(fn, "22023")
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_throttle")[0][0], 0)
        self.assertEqual(self.q("SELECT sum(rows) FROM app_private.auth_throttle_shard")[0][0], 0)

    def test_invalid_success_and_reset_inputs(self):
        self.refused(lambda: self.success(os.urandom(31)), "22023")
        self.refused(lambda: self.success(key(), os.urandom(31)), "22023")
        self.refused(lambda: self.after_reset(os.urandom(31)), "22023")
        self.refused(lambda: self.after_reset(None), "22023")
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_device_epoch")[0][0], 0)


# =========================================================================== T-11 contracts and grants
class ContractTests(D32Case):
    def fn(self, signature):
        return self.one("""SELECT pg_get_function_result(p.oid), p.prosecdef, p.proconfig, p.provolatile::text,
                                  r.rolname, pg_get_function_arguments(p.oid)
                           FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                           WHERE p.oid = to_regprocedure(%s)""", "app_private." + signature)

    def test_exactly_the_specified_functions_exist(self):
        names = {s for (s,) in self.q("""SELECT replace(p.oid::regprocedure::text, 'app_private.', '')
                                         FROM pg_proc p WHERE p.pronamespace = 'app_private'::regnamespace
                                           AND p.proname LIKE 'd32\\_%'""")}
        self.assertEqual(names, GRANTED | INTERNAL)

    def test_signatures_and_return_columns(self):
        expect = {
            "d32_hit(bytea,text,bytea,integer)": ("TABLE(allowed boolean, retry_after integer, device_valid boolean)",
                                                  "p_account_key bytea, p_bucket text, p_device_key bytea DEFAULT NULL::bytea, p_device_epoch integer DEFAULT NULL::integer"),
            "d32_success(bytea,bytea)": ("TABLE(epoch integer)", "p_account_key bytea, p_device_key bytea DEFAULT NULL::bytea"),
            "d32_reset_identity(text)": ("text", "p_token text"),
            "d32_after_reset(bytea)": ("TABLE(epoch integer)", "p_account_key bytea"),
            "d32_email_hit(bytea,text)": ("TABLE(allowed boolean, retry_after integer)", "p_account_key bytea, p_kind text"),
            "d32_email_budget(text,integer,integer)": ("TABLE(allowed boolean, retry_after integer)",
                                                       "p_kind text, p_daily_limit integer, p_reserve integer"),
        }
        for sig, (result, args) in expect.items():
            with self.subTest(sig):
                got = self.fn(sig)
                self.assertIsNotNone(got, sig)
                self.assertEqual((got[0], got[5]), (result, args))

    def test_security_definer_only_for_the_five_and_search_path_pinned(self):
        for sig in GRANTED | INTERNAL:
            with self.subTest(sig):
                result, secdef, config, vol, owner, _ = self.fn(sig)
                self.assertEqual(secdef, sig in GRANTED)
                self.assertEqual(config, ["search_path=pg_catalog, pg_temp"])
                self.assertEqual(owner, OWNER)
        self.assertEqual(self.fn("d32_reset_identity(text)")[3], "s", "STABLE")

    def test_execute_grants_exactly_five_to_psu_worker_none_to_api_roles(self):
        for sig in GRANTED | INTERNAL:
            oid = f"app_private.{sig}"
            with self.subTest(sig):
                self.assertEqual(self.one("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE')", oid)[0], sig in GRANTED)
                for role in ("anonymous", "authenticated", "authenticator"):
                    self.assertFalse(self.one("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, oid)[0], role)
                acl = self.one("SELECT coalesce(proacl::text, '') FROM pg_proc WHERE oid = to_regprocedure(%s)", oid)[0]
                self.assertNotRegex(acl, r"(^|[{,])=X", "no PUBLIC execute")

    def test_d32_email_budget_is_not_callable_by_the_worker(self):
        self.refused(lambda: self.worker("SELECT * FROM app_private.d32_email_budget('reset', 300, 50)"), "42501")
        for helper in ("SELECT app_private.d32_prune(0::smallint)", "SELECT * FROM app_private.d32_overflow(0::smallint)",
                       "SELECT app_private.d32_admit(%s, 'signin', 0::smallint)"):
            with self.subTest(helper):
                self.refused(lambda: self.worker(helper, (key(),) if "%s" in helper else ()), "42501")

    def test_tables_have_rls_no_policies_and_no_role_privileges(self):
        for t in TABLES:
            with self.subTest(t):
                rel = f"app_private.{t}"
                self.assertEqual(self.one("SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", rel), (True,))
                self.assertEqual(self.one("SELECT count(*) FROM pg_policy WHERE polrelid = %s::regclass", rel), (0,))
                for role in ("psu_worker", "anonymous", "authenticated", "authenticator"):
                    for priv in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
                        self.assertFalse(self.one("SELECT has_table_privilege(%s, %s, %s)", role, rel, priv)[0], f"{role} {priv}")

    def test_worker_cannot_read_the_tables_directly(self):
        for t in TABLES:
            with self.subTest(t):
                self.refused(lambda: self.worker(f"SELECT * FROM app_private.{t}"), "42501")

    def test_reconcile_view_is_not_granted(self):
        for role in ("psu_worker", "anonymous", "authenticated"):
            self.assertFalse(self.one("SELECT has_table_privilege(%s, 'app_private.d32_reconcile', 'SELECT')", role)[0])

    def test_device_table_has_no_epoch_below_1(self):
        with self.assertRaises(psycopg.errors.CheckViolation), self.connect() as c:
            c.execute("INSERT INTO app_private.auth_device_epoch (key, epoch) VALUES (%s, 0)", (key(),))


class HostileDefaultPrivilegesTests(D32Case):
    """Even with default privileges granting everything to the API roles, the migration's explicit revokes hold."""

    @classmethod
    def setUpClass(cls):
        cls.dbname = _create_db("""
            ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO authenticated, anonymous, PUBLIC;
            ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO authenticated, anonymous, PUBLIC;""")
        try:
            with psycopg.connect(_dsn(cls.dbname, OWNER, OWNER_PW), autocommit=True) as c:
                for text in migration_files():
                    c.execute(text)
            cls.dsn = _dsn(cls.dbname)
        except Exception:
            _drop_db(cls.dbname)
            raise

    def test_no_table_or_function_leaks(self):
        for t in TABLES + ["d32_reconcile"]:
            for role in ("anonymous", "authenticated", "psu_worker"):
                self.assertFalse(self.one("SELECT has_table_privilege(%s, %s, 'SELECT')", role, f"app_private.{t}")[0], (t, role))
        for sig in GRANTED | INTERNAL:
            for role in ("anonymous", "authenticated"):
                self.assertFalse(self.one("SELECT has_function_privilege(%s, %s, 'EXECUTE')", role, f"app_private.{sig}")[0], (sig, role))
            self.assertEqual(self.one("SELECT has_function_privilege('psu_worker', %s, 'EXECUTE')", f"app_private.{sig}")[0],
                             sig in GRANTED, sig)


# =========================================================================== rollback
class RollbackTests(D32Case):
    def test_down_then_up_is_clean(self):
        from rollback_support import rewind, unwind

        def run(path):
            with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
                c.execute(path.read_text(encoding="utf-8"))

        later = unwind(run, "0012")
        run(DOWN)
        self.assertEqual(self.q("""SELECT count(*) FROM pg_proc WHERE pronamespace = 'app_private'::regnamespace
                                   AND proname LIKE 'd32\\_%'""")[0][0], 0)
        self.assertEqual(self.q("""SELECT count(*) FROM pg_class WHERE relnamespace = 'app_private'::regnamespace
                                   AND relname IN ('auth_throttle', 'auth_throttle_shard', 'auth_device_epoch',
                                                   'auth_email_budget', 'd32_reconcile')""")[0][0], 0)
        run(UP)
        rewind(run, later)
        self.assertEqual(self.hit(key()), (True, 0, False))


if __name__ == "__main__":
    unittest.main()
