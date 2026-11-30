-- 0031 — Mock tests placed under Subject -> Chapter (DECISIONS.md D76-5; client's Pillar 4 structure).
--
-- Additive: cms.mock_tests gains two nullable references to the existing Study Material tree (cms.subjects / cms.chapters,
-- the same subjects such as Accounts and Taxation). Existing tests stay unplaced (NULL) and list under "Other". ON DELETE
-- SET NULL: deleting a chapter (or an emptied subject) never fails because a test was placed in it; the test just becomes
-- unplaced (chapter only -> still under its subject). Chapters cannot move between subjects (cms_update_node never changes
-- subject_id), so the pair stays consistent; the setter checks it anyway.
--   * cms_set_mock_placement: owner sets or clears a test's subject/chapter (archived ones refused).
--   * cms_admin_mock_json (0009 body) + subjectId/chapterId; cms_public_mocks (0015 body) + subject/chapter (never archived).
--   * cms_import_mock (0030 body) places the imported test in the same transaction.
-- The D75 app ignores the new keys, so it runs unchanged on a database with 0031 applied.
-- Rollback: db/rollback/0031_mock_placement.down.sql (restores the three bodies, drops the function and both columns).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_import_mock(uuid, uuid, uuid, jsonb, boolean)') IS NULL THEN
        RAISE EXCEPTION '0031 requires 0030 (mock import)';
    END IF;
END;
$$;

ALTER TABLE cms.mock_tests
    ADD COLUMN subject_id uuid REFERENCES cms.subjects (id) ON DELETE SET NULL,
    ADD COLUMN chapter_id uuid REFERENCES cms.chapters (id) ON DELETE SET NULL,
    ADD CONSTRAINT mock_chapter_needs_subject CHECK (chapter_id IS NULL OR subject_id IS NOT NULL);
CREATE INDEX mock_tests_by_place ON cms.mock_tests (subject_id, chapter_id);

CREATE FUNCTION app_private.cms_set_mock_placement(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_subject uuid, p_chapter uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, NULL);
    subj uuid := p_subject;
BEGIN
    IF p_chapter IS NOT NULL AND subj IS NULL THEN
        SELECT subject_id INTO subj FROM cms.chapters WHERE id = p_chapter;
    END IF;
    IF subj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.subjects WHERE id = subj AND archived_at IS NULL) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_chapter IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.chapters WHERE id = p_chapter AND subject_id = subj AND archived_at IS NULL) THEN
        RAISE EXCEPTION 'INVALID_PLACEMENT' USING ERRCODE = '22023';
    END IF;
    UPDATE cms.mock_tests SET subject_id = subj, chapter_id = p_chapter, updated_at = now() WHERE id = p_id RETURNING * INTO m;
    PERFORM app_private.cms_audit(actor, 'placement', 'mock', p_id, jsonb_build_object('subject', subj, 'chapter', p_chapter));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

REVOKE ALL ON FUNCTION app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid) TO psu_worker;

-- 0009 body + subjectId / chapterId.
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
        'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id),
        'subjectId', m.subject_id, 'chapterId', m.chapter_id)
$$;

-- 0015 body + subject / chapter.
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
        -- 0031: Subject -> Chapter placement; archived subjects/chapters are never shown (the test then lists under "Other").
        'subject', (SELECT jsonb_build_object('id', s.id, 'title', s.title, 'sortOrder', s.sort_order)
                    FROM cms.subjects s WHERE s.id = m.subject_id AND s.archived_at IS NULL),
        'chapter', (SELECT jsonb_build_object('id', c.id, 'title', c.title, 'sortOrder', c.sort_order)
                    FROM cms.chapters c JOIN cms.subjects s ON s.id = c.subject_id
                    WHERE c.id = m.chapter_id AND c.archived_at IS NULL AND s.archived_at IS NULL),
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

-- 0030 body + placement in the same transaction.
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
    IF nullif(p ->> 'subjectId', '') IS NOT NULL OR nullif(p ->> 'chapterId', '') IS NOT NULL THEN   -- 0031: placed in the same transaction
        PERFORM app_private.cms_set_mock_placement(p_user, p_session, p_nonce, mid,
                                                   nullif(p ->> 'subjectId', '')::uuid, nullif(p ->> 'chapterId', '')::uuid);
    END IF;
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

COMMIT;
