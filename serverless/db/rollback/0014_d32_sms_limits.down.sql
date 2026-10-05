-- Rollback of 0014_d32_sms_limits.sql: drops d32_sms_hit, deletes the 'sms' limiter rows (counters kept
-- exact) and restores the 0012 bucket set. Limiter state is disposable; no OTP or number was ever stored.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.d32_sms_hit(bytea, integer, integer, integer)') IS NULL THEN
        RAISE EXCEPTION '0014 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION app_private.d32_sms_hit(bytea, integer, integer, integer);
WITH gone AS (DELETE FROM app_private.auth_throttle WHERE bucket = 'sms' RETURNING shard)
UPDATE app_private.auth_throttle_shard s SET rows = s.rows - g.n
  FROM (SELECT shard, count(*)::integer AS n FROM gone GROUP BY shard) g WHERE s.shard = g.shard;
ALTER TABLE app_private.auth_throttle
    DROP CONSTRAINT auth_throttle_sms_sent_only_sms,
    DROP COLUMN sms_sent,
    DROP CONSTRAINT auth_throttle_bucket_check;
ALTER TABLE app_private.auth_throttle
    ADD CONSTRAINT auth_throttle_bucket_check CHECK (bucket IN ('signin', 'device', 'email'));

COMMIT;
