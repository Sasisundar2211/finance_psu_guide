-- Rollback of 0012_d32_limiter.sql: drops the D32 limiter functions, view and tables. Limiter state
-- (throttle rows, device epochs, the daily e-mail budget) is disposable: after a rollback every account
-- starts with a fresh budget and every trusted-device cookie is treated as epoch 0 by a later re-apply.
-- The Worker must not call d32_* once this has run (its covered actions fail closed with 503).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.d32_hit(bytea, text, bytea, integer)') IS NULL THEN
        RAISE EXCEPTION '0012 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION app_private.d32_hit(bytea, text, bytea, integer);
DROP FUNCTION app_private.d32_success(bytea, bytea);
DROP FUNCTION app_private.d32_reset_identity(text);
DROP FUNCTION app_private.d32_after_reset(bytea);
DROP FUNCTION app_private.d32_email_hit(bytea, text);
DROP FUNCTION app_private.d32_email_budget(text, integer, integer);
DROP FUNCTION app_private.d32_admit(bytea, text, smallint);
DROP FUNCTION app_private.d32_overflow(smallint);
DROP FUNCTION app_private.d32_prune(smallint);
DROP VIEW app_private.d32_reconcile;
DROP TABLE app_private.auth_throttle;
DROP TABLE app_private.auth_throttle_shard;
DROP TABLE app_private.auth_device_epoch;
DROP TABLE app_private.auth_email_budget;

COMMIT;
