-- Rollback of the PROPOSED 0005 (R2). Removes only the index and 0005's ledger row.
-- Effect: the 0004 prune goes back to a full scan; no access decision changes.
-- Note: rolling back 0004 itself also removes this index (DROP TABLE drops its indexes).

BEGIN;

DO $$
BEGIN
    IF to_regclass('app_private.superseded_nonces_superseded_at_idx') IS NULL THEN
        RAISE EXCEPTION '0005 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP INDEX app_private.superseded_nonces_superseded_at_idx;

DO $$
BEGIN
    IF to_regclass('psu_meta.applied_migrations') IS NOT NULL THEN
        DELETE FROM psu_meta.applied_migrations WHERE name = '0005_superseded_nonces_index.sql';
    END IF;
END $$;

COMMIT;
