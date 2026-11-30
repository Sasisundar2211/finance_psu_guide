-- Rollback of 0030: drop the one-transaction mock import. Tests already imported are ordinary 0009 rows and stay.
-- A code-only rollback (promote 767cb625) needs no database rollback: that app never calls this function.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean)') IS NULL THEN
        RAISE EXCEPTION '0030 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean);

COMMIT;
