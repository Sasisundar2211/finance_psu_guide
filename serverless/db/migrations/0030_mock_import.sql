-- 0030 — Import a whole mock test in one transaction (DECISIONS.md D76-1; owner "Import Mock Test from PDF").
--
-- Additive only: one new owner function, no table, column, policy or existing function changes, so the D75 app
-- (deployment 767cb625) runs unchanged on a database with 0030 applied, and a code-only rollback needs no database step.
-- cms_import_mock creates the test, adds every question, links the chosen courses and (optionally) publishes, by calling
-- the existing 0009 owner functions inside ONE function call, i.e. one transaction: any bad question, unknown course or
-- failed check rolls the whole import back, so a student never sees a partial test and no half-built draft is left.
-- Every inner call re-checks the owner and current session (cms_actor) and keeps the 0009 audit rows.
-- Rollback: db/rollback/0030_mock_import.down.sql (drops the function; imported tests stay, they are ordinary rows).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_add_mock_question(uuid, uuid, uuid, uuid, jsonb)') IS NULL
       OR to_regprocedure('app_private.cms_set_mock_status(uuid, uuid, uuid, uuid, bigint, text)') IS NULL THEN
        RAISE EXCEPTION '0030 requires 0009 (mock tests)';
    END IF;
END;
$$;

-- p = the cms_create_mock payload (title, rules, courseIds) plus "questions": [{stem, options, correctIndex, explanation}].
CREATE FUNCTION app_private.cms_import_mock(p_user uuid, p_session uuid, p_nonce uuid, p jsonb, p_publish boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    created jsonb;
    mid uuid;
    q jsonb;
    m cms.mock_tests;
BEGIN
    IF jsonb_typeof(p -> 'questions') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'questions') NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'INVALID_QUESTIONS' USING ERRCODE = '22023';
    END IF;
    created := app_private.cms_create_mock(p_user, p_session, p_nonce, p - 'questions');
    mid := (created ->> 'id')::uuid;
    FOR q IN SELECT x.value FROM jsonb_array_elements(p -> 'questions') WITH ORDINALITY x(value, ord) ORDER BY x.ord LOOP
        PERFORM app_private.cms_add_mock_question(p_user, p_session, p_nonce, mid, q);
    END LOOP;
    IF p_publish THEN
        SELECT * INTO m FROM cms.mock_tests WHERE id = mid;
        PERFORM app_private.cms_set_mock_status(p_user, p_session, p_nonce, mid, m.version, 'published');
    END IF;
    SELECT * INTO m FROM cms.mock_tests WHERE id = mid;
    PERFORM app_private.cms_audit(actor, 'import', 'mock', mid,
                                  jsonb_build_object('questions', jsonb_array_length(p -> 'questions'), 'published', p_publish));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

REVOKE ALL ON FUNCTION app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean) FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean) TO psu_worker;

COMMIT;
