-- Rollback of 0007_my_courses.sql: drops the two read-only functions and 0007's ledger row.
-- No data is touched (0007 creates no tables). Refuses when 0007 is not applied.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.my_courses()') IS NULL THEN
        RAISE EXCEPTION '0007 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION public.my_courses();
DROP FUNCTION app_private.my_courses();

DO $$
BEGIN
    IF to_regclass('psu_meta.applied_migrations') IS NOT NULL THEN
        DELETE FROM psu_meta.applied_migrations WHERE name = '0007_my_courses.sql';
    END IF;
END $$;

COMMIT;
