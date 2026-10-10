-- Rollback of 0018: restore 0017's grants (same statement as db/activation/d38_collection_on.sql).
BEGIN;

GRANT EXECUTE ON FUNCTION
    public.set_my_demographics(text, text, text), public.submit_review(uuid, integer, text),
    public.submit_feedback(text, text),
    app_private.set_my_demographics(text, text, text), app_private.submit_review(uuid, integer, text),
    app_private.submit_feedback(text, text)
TO authenticated;

COMMIT;
