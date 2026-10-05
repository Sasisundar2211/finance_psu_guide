-- 0014 — per-number phone OTP send limits (DECISIONS.md D35-4; client defaults 2026-10-05)
--
-- Neon Auth's Phone Number plugin creates and verifies every OTP; this migration only limits how often an
-- OTP may be SENT to one number (each send is a paid SMS). d32_sms_hit(phone_key, resend_seconds, per_hour,
-- per_day) is called by the auth proxy before forwarding `phone-number/send-otp`. The phone key is an HMAC
-- of the E.164 number computed in the Worker (D32_KEY_SECRET): the database never sees the number.
--
--   * Exact rolling rules: at least `resend_seconds` between sends; at most `per_hour` in any rolling hour
--     and `per_day` in any rolling 24 hours. Client defaults 60 s / 5 / 10, passed by the Worker so they are
--     configurable (validated here). Denied requests are not counted. retry_after = seconds until every
--     failing rule allows again (unclamped).
--   * Storage: the D32 sharded table (bucket 'sms'), the same admission, bounded prune and exact counters
--     (0012). Each row keeps only the send times of the last 24 hours (at most per_day ≤ 50) in `sms_sent`.
--     A shard that is full after one prune and one retry fails CLOSED (PSU32 → 503): no overflow budget,
--     because SMS costs money.
--   * No OTP code, no number, no new table. EXECUTE for psu_worker only.
--
-- Rollback: db/rollback/0014_d32_sms_limits.down.sql.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.d32_admit(bytea, text, smallint)') IS NULL THEN
        RAISE EXCEPTION 'migration 0012 not found; apply it first';
    END IF;
END $$;

ALTER TABLE app_private.auth_throttle DROP CONSTRAINT auth_throttle_bucket_check;
ALTER TABLE app_private.auth_throttle
    ADD CONSTRAINT auth_throttle_bucket_check CHECK (bucket IN ('signin', 'device', 'email', 'sms')),
    ADD COLUMN sms_sent timestamptz[],
    ADD CONSTRAINT auth_throttle_sms_sent_only_sms CHECK (sms_sent IS NULL OR (bucket = 'sms' AND cardinality(sms_sent) <= 50));

CREATE FUNCTION app_private.d32_sms_hit(p_phone_key bytea, p_resend_seconds integer, p_per_hour integer, p_per_day integer)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_now   timestamptz := now();
    v_shard smallint;
    v_ok    boolean;
    v_until timestamptz;
    recent  timestamptz[];
    in_hour timestamptz[];
    r       app_private.auth_throttle;
BEGIN
    IF p_phone_key IS NULL OR octet_length(p_phone_key) <> 32
       OR p_resend_seconds IS NULL OR p_resend_seconds NOT BETWEEN 1 AND 3600
       OR p_per_hour IS NULL OR p_per_hour NOT BETWEEN 1 AND 50
       OR p_per_day IS NULL OR p_per_day NOT BETWEEN 1 AND 50 OR p_per_hour > p_per_day THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    v_shard := get_byte(p_phone_key, 0) % 16;

    SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = p_phone_key AND t.bucket = 'sms' FOR UPDATE;
    IF NOT FOUND THEN
        v_ok := app_private.d32_admit(p_phone_key, 'sms', v_shard);
        IF NOT v_ok THEN
            PERFORM app_private.d32_prune(v_shard);
            v_ok := app_private.d32_admit(p_phone_key, 'sms', v_shard);
        END IF;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'D32_STORAGE_EXHAUSTED' USING ERRCODE = 'PSU32';
        END IF;
        SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = p_phone_key AND t.bucket = 'sms' FOR UPDATE;
    END IF;
    PERFORM app_private.d32_prune(v_shard);

    -- The last 24 hours of sends, oldest first; and those in the last hour.
    SELECT coalesce(array_agg(x ORDER BY x), '{}') INTO recent
      FROM unnest(coalesce(r.sms_sent, '{}'::timestamptz[])) x WHERE x > v_now - interval '24 hours';
    SELECT coalesce(array_agg(x ORDER BY x), '{}') INTO in_hour FROM unnest(recent) x WHERE x > v_now - interval '1 hour';

    IF cardinality(recent) > 0 AND v_now < recent[cardinality(recent)] + make_interval(secs => p_resend_seconds) THEN
        v_until := recent[cardinality(recent)] + make_interval(secs => p_resend_seconds);
    END IF;
    IF cardinality(in_hour) >= p_per_hour THEN      -- the send that must leave the hour for one more to fit
        v_until := greatest(v_until, in_hour[cardinality(in_hour) - p_per_hour + 1] + interval '1 hour');
    END IF;
    IF cardinality(recent) >= p_per_day THEN
        v_until := greatest(v_until, recent[cardinality(recent) - p_per_day + 1] + interval '24 hours');
    END IF;

    IF v_until IS NULL THEN
        recent := recent || v_now;
    END IF;
    IF cardinality(recent) > 50 THEN
        recent := recent[cardinality(recent) - 49 : cardinality(recent)];
    END IF;
    UPDATE app_private.auth_throttle t
       SET sms_sent = recent,
           expires_at = coalesce(recent[cardinality(recent)], v_now) + interval '24 hours 30 minutes'
     WHERE t.key = p_phone_key AND t.bucket = 'sms';

    IF v_until IS NULL THEN
        RETURN QUERY SELECT true, 0;
    ELSE
        RETURN QUERY SELECT false, greatest(1, ceil(extract(epoch FROM v_until - v_now)))::integer;
    END IF;
END $$;

REVOKE ALL ON FUNCTION app_private.d32_sms_hit(bytea, integer, integer, integer) FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.d32_sms_hit(bytea, integer, integer, integer) TO psu_worker;

COMMIT;
