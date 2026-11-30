-- Rollback of 0031: the three functions return to their earlier bodies (cms_admin_mock_json 0009, cms_public_mocks 0015,
-- cms_import_mock 0030), the placement function and both columns are dropped. Only owner-chosen placement is lost; tests,
-- questions, attempts and entitlements are untouched. A code-only rollback (promote 767cb625) needs no database rollback.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0031 is not applied here; nothing to roll back';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.cms_import_mock(p_user uuid, p_session uuid, p_nonce uuid, p jsonb, p_publish boolean)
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

CREATE OR REPLACE FUNCTION app_private.cms_public_mocks()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('mocks', coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'examPattern', m.exam_pattern, 'highlights', m.highlights,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                   'pricePaise', p.price_paise, 'originalPricePaise', p.original_price_paise)
                                   ORDER BY p.validity_days)
                           FROM cms.mock_price_plans p
                           WHERE p.mock_id = m.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
        'courses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title) ORDER BY c.sort_order, c.created_at)
                             FROM cms.course_mocks l JOIN cms.courses c ON c.id = l.course_id
                             WHERE l.mock_id = m.id AND c.status = 'published'), '[]'::jsonb))
        ORDER BY m.sort_order, m.created_at), '[]'::jsonb))
    FROM cms.mock_tests m WHERE m.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_mock_json(m) || jsonb_build_object(
        'courseIds', coalesce((SELECT jsonb_agg(l.course_id ORDER BY l.sort_order, l.linked_at)
                               FROM cms.course_mocks l WHERE l.mock_id = m.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_mock_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.mock_price_plans p WHERE p.mock_id = m.id), '[]'::jsonb),
        'questions', coalesce((SELECT jsonb_agg(app_private.cms_mock_question_json(q) ORDER BY q.sort_order, q.created_at)
                               FROM cms.mock_questions q WHERE q.mock_id = m.id), '[]'::jsonb),
        'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id))
$$;

DROP FUNCTION app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid);
DROP INDEX cms.mock_tests_by_place;
ALTER TABLE cms.mock_tests DROP CONSTRAINT mock_chapter_needs_subject, DROP COLUMN chapter_id, DROP COLUMN subject_id;

COMMIT;
