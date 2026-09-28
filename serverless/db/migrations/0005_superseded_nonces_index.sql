-- 0005 — recommendation R2 (tasks/reviews/0004-production-r1-r2.md), approved by the client for
-- DEVELOPMENT on 2026-09-29: applied to Neon `phase9-development` only (scripts/neon_dev.py).
-- Production: not applied; it applies in order after 0004 at 9I, after separate approval,
-- so dev and production share one migration history.
--
-- Why: the 0004 trigger prunes `superseded_at < now() - 30 days` inside every displacing
-- login (the claim transaction). Without an index that DELETE scans the whole table; with it,
-- the prune reads only the expired rows. No behaviour change: same rows, same retention,
-- same grants (the index inherits the table's: none for API/Worker roles).
--
-- Lock: plain CREATE INDEX takes a SHARE lock on app_private.superseded_nonces for its
-- duration, briefly blocking displacing logins (the trigger's INSERT). At the time this is
-- applied the table is small (dev: a handful of rows; production: empty before launch), so the
-- lock lasts milliseconds. If it were ever applied to a large live table, run the statement
-- as CREATE INDEX CONCURRENTLY outside a transaction instead.

BEGIN;

DO $$
BEGIN
    IF to_regclass('app_private.superseded_nonces') IS NULL THEN
        RAISE EXCEPTION 'migration 0004 not found; apply it first';
    END IF;
END $$;

CREATE INDEX superseded_nonces_superseded_at_idx
    ON app_private.superseded_nonces (superseded_at);

COMMIT;
