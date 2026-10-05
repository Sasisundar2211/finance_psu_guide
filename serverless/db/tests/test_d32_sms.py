"""SQL tests for migration 0014 — per-number phone OTP send limits (DECISIONS.md D35, client defaults 2026-10-05).

d32_sms_hit(phone_key, resend_seconds, per_hour, per_day) counts one OTP send for one phone key (an HMAC of
the E.164 number; the database never sees the number). Rules are exact and rolling: at least `resend_seconds`
between sends, at most `per_hour` in any rolling hour and `per_day` in any rolling 24 hours. Denied requests
are not counted. Storage is the D32 sharded table (bucket 'sms'); a full shard fails closed (PSU32), never
an overflow budget, because SMS costs money. Time is moved by rewriting the stored send times.
"""
import os
import unittest

import psycopg

from test_d32_limiter import D32Case, key

DEFAULTS = (60, 5, 10)


class SmsCase(D32Case):
    def sms(self, k, limits=DEFAULTS, conn=None):
        return self.worker("SELECT allowed, retry_after FROM app_private.d32_sms_hit(%s, %s, %s, %s)", (k, *limits), conn)[0]

    def sent(self, k):
        r = self.q("SELECT sms_sent FROM app_private.auth_throttle WHERE key = %s AND bucket = 'sms'", k)
        return r[0][0] if r else None

    def age(self, k, seconds):
        """Every stored send of `k` happened `seconds` earlier than recorded."""
        self.set_row(k, "sms", sms_sent=f"(SELECT array_agg(t - interval '{seconds} seconds' ORDER BY t) FROM unnest(sms_sent) t)")


class ResendIntervalTests(SmsCase):
    def test_first_send_allowed_second_within_60s_denied_exactly(self):
        k = key()
        self.assertEqual(self.sms(k), (True, 0))
        self.assertEqual(self.sms(k), (False, 60))
        self.assertEqual(len(self.sent(k)), 1, "a denied request is not counted")

    def test_allowed_again_after_the_interval(self):
        k = key()
        self.sms(k)
        self.age(k, 61)
        self.assertEqual(self.sms(k), (True, 0))

    def test_retry_after_is_the_remaining_interval(self):
        k = key()
        self.sms(k)
        self.age(k, 45)
        allowed, retry = self.sms(k)
        self.assertFalse(allowed)
        self.assertIn(retry, (15, 16))


class RollingWindowTests(SmsCase):
    def send_spaced(self, k, n, gap=61):
        for _ in range(n):
            self.assertTrue(self.sms(k)[0])
            self.age(k, gap)

    def test_five_per_rolling_hour(self):
        k = key()
        self.send_spaced(k, 5)                       # 5 sends, oldest is 5×61 s ago
        allowed, retry = self.sms(k)
        self.assertFalse(allowed)
        self.assertIn(retry, (3600 - 5 * 61, 3600 - 5 * 61 + 1), "until the oldest send in the hour is 1 h old")
        self.assertEqual(len(self.sent(k)), 5)

    def test_hour_is_rolling_not_fixed(self):
        k = key()
        self.send_spaced(k, 5, gap=600)               # sends at -50, -40, -30, -20, -10 min (last aged 10 more)
        self.age(k, 600)                              # oldest now 60 min + ago → leaves the hour
        self.assertEqual(self.sms(k), (True, 0))
        self.assertFalse(self.sms(k)[0], "the 60 s interval still applies")

    def test_ten_per_rolling_24_hours(self):
        k = key()
        for _ in range(10):
            self.assertTrue(self.sms(k)[0])
            self.age(k, 3601)                         # each send in its own hour
        allowed, retry = self.sms(k)
        self.assertFalse(allowed)
        oldest = 10 * 3601
        self.assertIn(retry, (86400 - oldest, 86400 - oldest + 1))
        self.assertGreater(retry, 3600, "exact wait, unclamped")
        self.age(k, retry)
        self.assertTrue(self.sms(k)[0], "allowed once the oldest send leaves the 24 h window")

    def test_storage_is_bounded_to_per_day_entries(self):
        k = key()
        for _ in range(14):
            self.sms(k)
            self.age(k, 86401)                        # everything older than a day drops out
        self.assertLessEqual(len(self.sent(k)), 10)


class ConfigurableLimitTests(SmsCase):
    def test_limits_come_from_the_caller(self):
        k = key()
        self.assertTrue(self.sms(k, (30, 2, 3))[0])
        self.assertEqual(self.sms(k, (30, 2, 3)), (False, 30))
        self.age(k, 31)
        self.assertTrue(self.sms(k, (30, 2, 3))[0])
        self.age(k, 31)
        self.assertFalse(self.sms(k, (30, 2, 3))[0], "2 per hour")

    def test_invalid_limits_and_keys_raise_22023_and_write_nothing(self):
        for limits in [(0, 5, 10), (60, 0, 10), (60, 5, 0), (60, 11, 10), (3601, 5, 10), (60, 5, 51), (None, 5, 10)]:
            with self.subTest(limits=limits):
                self.refused(lambda: self.sms(key(), limits), "22023")
        self.refused(lambda: self.sms(os.urandom(31)), "22023")
        self.assertEqual(self.q("SELECT count(*) FROM app_private.auth_throttle WHERE bucket = 'sms'")[0][0], 0)


class SmsStorageTests(SmsCase):
    CAP = 100

    def test_full_shard_fails_closed_without_overflow(self):
        self.fill(9, 100)
        e = self.refused(lambda: self.sms(key(9)), "PSU32")
        self.assertIn("D32_STORAGE_EXHAUSTED", str(e))
        self.assertEqual(self.one("SELECT overflow_attempts FROM app_private.auth_throttle_shard WHERE shard = 9")[0], 0)
        self.assertInvariant()

    def test_existing_number_in_a_full_shard_continues(self):
        k = key(9)
        self.sms(k)
        self.fill(9, 100)
        self.age(k, 61)
        self.assertEqual(self.sms(k), (True, 0))
        self.assertInvariant()

    def test_rows_are_pruned_and_counted_like_every_d32_row(self):
        self.seed(9, 25, expired=True)
        self.sms(key(9))
        self.assertEqual(self.stored(9), 25 - 20 + 1)
        self.assertInvariant()

    def test_concurrent_sends_for_one_number_count_once_per_interval(self):
        k = key(3)
        import threading
        results, barrier = [], threading.Barrier(10)

        def go():
            with self.connect() as c:
                barrier.wait()
                results.append(self.sms(k, conn=c)[0])
        ts = [threading.Thread(target=go) for _ in range(10)]
        [t.start() for t in ts]
        [t.join(30) for t in ts]
        self.assertEqual(sum(results), 1)
        self.assertEqual(len(self.sent(k)), 1)
        self.assertInvariant()


class SmsGrantTests(SmsCase):
    def test_contract_and_grants(self):
        row = self.one("""SELECT pg_get_function_result(p.oid), p.prosecdef, p.proconfig,
                                 has_function_privilege('psu_worker', p.oid, 'EXECUTE'),
                                 has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                                 has_function_privilege('anonymous', p.oid, 'EXECUTE')
                          FROM pg_proc p WHERE p.oid = to_regprocedure('app_private.d32_sms_hit(bytea,integer,integer,integer)')""")
        self.assertEqual(row, ("TABLE(allowed boolean, retry_after integer)", True, ["search_path=pg_catalog, pg_temp"], True, False, False))

    def test_other_buckets_cannot_carry_sms_timestamps(self):
        with self.assertRaises(psycopg.errors.CheckViolation), self.connect() as c:
            c.execute("""INSERT INTO app_private.auth_throttle (key, bucket, shard, window_start, attempts, day_start, expires_at, sms_sent)
                         VALUES (%s, 'signin', 0, now(), 0, now(), now(), ARRAY[now()])""", (bytes([0]) + os.urandom(31),))


if __name__ == "__main__":
    unittest.main()
