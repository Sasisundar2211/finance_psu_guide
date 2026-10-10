-- 0018 — D38 collection gate in the database (REQ-ANALYTICS-01; DECISIONS.md D38-3, D38-13).
--
-- Until the client-approved privacy wording is live, production must not accept the new privacy-sensitive student
-- writes: the optional About-you answers, course reviews and feedback. The UI hides those forms unless
-- PUBLIC_ANALYTICS_COLLECTION is on; this migration makes the database refuse them too (the Data API answers
-- 42501 permission denied), so a hand-made Data API call cannot submit them either.
--
-- Revokes EXECUTE from `authenticated` on the three write RPCs only (public wrapper and app_private function).
-- Reads stay granted (my_demographics, my_review: a student's own answers, empty while collection is off); owner
-- moderation and reporting (psu_worker) and the opted-in usage collect endpoint (Worker ANALYTICS_COLLECTION) are
-- unchanged. No table, row or column is touched.
--
-- Activation (after the policy is live) re-grants exactly these: db/activation/d38_collection_on.sql — applied on
-- development with `neon_dev.py d38-collection on`, and shipped to production as its own migration in the
-- activation release. Rollback: db/rollback/0018_d38_collection_gate.down.sql (the same grants).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('public.submit_feedback(text, text)') IS NULL THEN
        RAISE EXCEPTION '0018 requires 0017 (D38 student RPCs)';
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION
    public.set_my_demographics(text, text, text), public.submit_review(uuid, integer, text),
    public.submit_feedback(text, text),
    app_private.set_my_demographics(text, text, text), app_private.submit_review(uuid, integer, text),
    app_private.submit_feedback(text, text)
FROM authenticated;

COMMIT;
