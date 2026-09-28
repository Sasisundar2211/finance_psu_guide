-- Rollback of 0004_cms_reader_access.sql (development; reviewed in
-- tasks/reviews/0004-cms-reader-access-review.md). Removes ONLY objects 0004 created
-- and its ledger row, in one transaction. 0001–0003 objects and data are untouched.
--
-- Effect while the matching Worker code stays deployed (fails safe, see the review):
--   * GET /api/assets/readable → 500; the library falls back to "Open PDF" labels and
--     every open is still authorized by the unchanged PDF route (F3 reverts to its old UX).
--   * the superseded-nonce lookup fails → the Worker answers 401 (F1 reverts to
--     "session ended" wording). Access decisions are unchanged either way.
-- Superseded-nonce history is discarded (it only affects wording, never access).

BEGIN;

DO $$
BEGIN
    IF to_regclass('app_private.superseded_nonces') IS NULL
       AND to_regprocedure('app_private.cms_student_readable(uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0004 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP TRIGGER IF EXISTS profiles_record_superseded_nonce ON public.profiles;
DROP FUNCTION IF EXISTS app_private.record_superseded_nonce();
DROP FUNCTION IF EXISTS app_private.cms_nonce_superseded(uuid);
DROP FUNCTION IF EXISTS app_private.cms_student_readable(uuid, uuid, uuid);
DROP TABLE IF EXISTS app_private.superseded_nonces;

-- neon_dev.py ledger: lets `migrate` re-apply 0004 later (same file, same digest).
DO $$
BEGIN
    IF to_regclass('psu_meta.applied_migrations') IS NOT NULL THEN
        DELETE FROM psu_meta.applied_migrations WHERE name = '0004_cms_reader_access.sql';
    END IF;
END $$;

COMMIT;
