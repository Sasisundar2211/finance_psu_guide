"""Concurrency tests for migration 0012 — D32 rev 4 (T-3, T-4, T-5, T-7, T-10; plan C-1..C-5, C-9).

Real parallel connections (threads, one connection each, a barrier to start together). The shard cap
is lowered by the test-only build (CAP) so a shard can be filled with a few hundred rows. A pool of
connections (well under max_connections) each performs several calls, so 300 attempts are genuinely
concurrent without exhausting the server. After every run the reconciliation view must report zero
mismatches (§3.1, C-9).
"""
import threading
import time
import unittest

import psycopg

from test_d32_limiter import D32Case, key

POOL = 40


class ConcurrentD32Case(D32Case):
    CAP = 100

    def parallel(self, calls, workers=POOL):
        """Run each zero-arg `call(conn)` across `workers` connections started together; return results in order."""
        results = [None] * len(calls)
        errors = []
        barrier = threading.Barrier(workers)
        chunks = [list(range(i, len(calls), workers)) for i in range(workers)]

        def run(idx):
            try:
                with self.connect() as c:
                    barrier.wait(timeout=30)
                    for i in idx:
                        try:
                            results[i] = calls[i](c)
                        except psycopg.Error as e:
                            results[i] = e
            except Exception as e:  # noqa: BLE001 - surfaced below
                errors.append(e)

        threads = [threading.Thread(target=run, args=(ch,)) for ch in chunks]
        for t in threads:
            t.start()
        for t in threads:
            t.join(120)
        self.assertFalse(any(t.is_alive() for t in threads), "a caller hung (deadlock or unbounded wait)")
        self.assertEqual(errors, [])
        return results


class SameKeyTests(ConcurrentD32Case):
    """T-3 / C-1: 50 concurrent hits on one key → one row, counter +1, at most 5 allowed."""

    def test_new_key(self):
        a = key(7)
        res = self.parallel([lambda c: self.hit(a, conn=c)] * 50, workers=25)
        self.assertEqual(sum(1 for r in res if r[0]), 5)
        self.assertEqual(self.stored(7), 1)
        self.assertEqual(self.shard_rows(7), 1)
        self.assertInvariant()

    def test_existing_key(self):
        a = key(7)
        self.hit(a)
        res = self.parallel([lambda c: self.hit(a, conn=c)] * 50, workers=25)
        self.assertEqual(sum(1 for r in res if r[0]), 4)
        self.assertEqual(self.row(a)["strikes"], 1, "exactly one block issued, the rest denied uncounted")
        self.assertInvariant()

    def test_same_trusted_device(self):
        a, d = key(), key(9)
        res = self.parallel([lambda c: self.hit(a, d, 0, conn=c)] * 50, workers=25)
        self.assertEqual(sum(1 for r in res if r[0]), 5)
        self.assertTrue(all(r[2] for r in res))
        self.assertInvariant()

    def test_interleaved_success_never_exceeds_budget_plus_one_per_success(self):
        a = key(7)
        calls = [lambda c: self.hit(a, conn=c)] * 40 + [lambda c: self.worker(
            "SELECT epoch FROM app_private.d32_success(%s, NULL)", (a,), c)] * 2
        res = self.parallel(calls, workers=21)
        allowed = sum(1 for r in res[:40] if r[0])
        self.assertLessEqual(allowed, 5 * 3, "each success can at most start one fresh budget")
        self.assertInvariant()


class ShardCounterTests(ConcurrentD32Case):
    """T-4 / C-2: 300 concurrent distinct new keys in ONE shard (cap 100) → exactly 100 stored."""

    def test_single_shard_storm(self):
        keys = [key(11) for _ in range(300)]
        t0 = time.monotonic()
        res = self.parallel([lambda c, k=k: self.hit(k, conn=c) for k in keys])
        elapsed = time.monotonic() - t0
        self.assertTrue(all(isinstance(r, tuple) for r in res), [r for r in res if not isinstance(r, tuple)][:3])
        self.assertEqual(self.stored(11), 100)
        self.assertEqual(self.shard_rows(11), 100)
        overflowed = [k for k in keys if self.row(k) is None]
        self.assertEqual(len(overflowed), 200, "the rest were overflow-handled, no row written")
        if elapsed < 9:  # one overflow window
            self.assertEqual(sum(1 for r in res if r[0]), 100 + 20)
        self.assertInvariant()

    def test_spread_over_all_shards(self):
        """C-3: 1,600 distinct keys over 16 shards (cap 100 each)."""
        keys = [key(i % 16) for i in range(1600)]
        self.parallel([lambda c, k=k: self.hit(k, conn=c) for k in keys])
        for s in range(16):
            self.assertLessEqual(self.shard_rows(s), 100)
        self.assertInvariant()

    def test_same_new_key_race_undoes_the_losers_increment(self):
        """C-5: many first attempts race on the ON CONFLICT path; the counter stays at exactly 1 per key."""
        keys = [key(12) for _ in range(20)]
        calls = [lambda c, k=k: self.hit(k, conn=c) for k in keys for _ in range(5)]
        self.parallel(calls)
        self.assertEqual(self.shard_rows(12), 20)
        self.assertInvariant()


class FullShardRecoveryTests(ConcurrentD32Case):
    """T-5 / C-4: a full shard with 30 expired rows; 50 concurrent new keys."""

    def test_concurrent_recovery_prunes_bounded_and_keeps_victims(self):
        victim = key(5)
        for _ in range(6):
            self.hit(victim)
        expired = self.seed(5, 30, expired=True)
        self.fill(5, 100)
        new = [key(5) for _ in range(50)]
        res = self.parallel([lambda c, k=k: self.hit(k, conn=c) for k in new], workers=25)
        self.assertTrue(all(isinstance(r, tuple) for r in res))
        admitted = [k for k in new if self.row(k) is not None]
        self.assertLessEqual(len(admitted), 30, "only the 30 expired rows' slots can be recovered")
        self.assertGreaterEqual(len(admitted), 1)
        self.assertTrue(self.row(victim)["blocked"], "an un-expired victim row is never removed")
        pruned = sum(1 for k in expired if self.row(k) is None)
        self.assertLessEqual(len(admitted), pruned, "every admission is paid for by a pruned expired row")
        self.assertInvariant()

    def test_a2_concurrent_new_trusted_devices_at_full_shard_fail_closed(self):
        self.fill(6, 100)
        accts = [key() for _ in range(30)]
        res = self.parallel([lambda c, a=a: self.hit(a, key(6), 0, conn=c) for a in accts], workers=15)
        self.assertTrue(all(isinstance(r, psycopg.Error) and r.sqlstate == "PSU32" for r in res), res[:3])
        self.assertEqual(self.one("SELECT overflow_attempts FROM app_private.auth_throttle_shard WHERE shard = 6")[0], 0)
        for a in accts:
            self.assertIsNone(self.row(a), "no fallback to the shared signin bucket")
        self.assertInvariant()

    def test_prune_concurrent_with_inserts(self):
        self.seed(3, 60, expired=True)
        keys = [key(3) for _ in range(200)]
        self.parallel([lambda c, k=k: self.hit(k, conn=c) for k in keys])
        self.assertInvariant()


class OverflowTests(ConcurrentD32Case):
    """T-7: 60 concurrent overflow calls in one window → exactly 20 allowed; rollover allows 20 more."""

    def test_exactly_20_per_window_under_concurrency(self):
        self.fill(14, 100)
        res = self.parallel([lambda c: self.hit(key(14), conn=c) for _ in range(60)], workers=30)
        self.assertEqual(sum(1 for r in res if r[0]), 20)
        for r in res:
            if not r[0]:
                self.assertTrue(1 <= r[1] <= 10, r)
        with self.connect() as c:
            c.execute("UPDATE app_private.auth_throttle_shard SET overflow_window_start = now() - interval '10 seconds' WHERE shard = 14")
        res = self.parallel([lambda c: self.hit(key(14), conn=c) for _ in range(60)], workers=30)
        self.assertEqual(sum(1 for r in res if r[0]), 20)
        self.assertInvariant()


class ConcurrentResetTests(ConcurrentD32Case):
    """T-10: two (and many) concurrent resets on a fresh account → no lost update, no duplicate key error."""

    def test_two_concurrent_resets(self):
        a = key()
        res = self.parallel([lambda c: self.worker("SELECT epoch FROM app_private.d32_after_reset(%s)", (a,), c)] * 2, workers=2)
        self.assertTrue(all(not isinstance(r, Exception) for r in res), res)
        self.assertEqual(sorted(r[0][0] for r in res), [1, 2])
        self.assertEqual(self.q("SELECT epoch FROM app_private.auth_device_epoch WHERE key = %s", a), [(2,)])

    def test_twenty_concurrent_resets(self):
        a = key()
        res = self.parallel([lambda c: self.worker("SELECT epoch FROM app_private.d32_after_reset(%s)", (a,), c)] * 20, workers=20)
        self.assertEqual(sorted(r[0][0] for r in res), list(range(1, 21)))


class EmailConcurrencyTests(ConcurrentD32Case):
    def test_recipient_cap_holds_under_concurrency(self):
        r = key(2)
        res = self.parallel([lambda c: self.worker("SELECT allowed, retry_after FROM app_private.d32_email_hit(%s, 'reset')",
                                                   (r,), c)[0]] * 30, workers=15)
        self.assertEqual(sum(1 for x in res if x[0]), 3)
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget")[0], 3)

    def test_global_budget_exact_under_concurrency(self):
        with self.connect() as c:
            c.execute("INSERT INTO app_private.auth_email_budget (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 240)")
        res = self.parallel([lambda c: self.worker("SELECT allowed FROM app_private.d32_email_hit(%s, 'signup')",
                                                   (key(),), c)[0] for _ in range(40)], workers=20)
        self.assertEqual(sum(1 for x in res if x[0]), 10)
        self.assertEqual(self.one("SELECT sent FROM app_private.auth_email_budget")[0], 250)


if __name__ == "__main__":
    unittest.main()
