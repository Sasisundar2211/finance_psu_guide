-- Rollback of 0020_owner_full_access.sql: restores the previous bodies verbatim — cms_can_read (0008),
-- cms_can_practice and cms_can_take_mock (0009), my_courses (0011), mock_test_detail (0013). Owners then need
-- grants again like every student. Signatures, security, search_path and grants are unchanged. No data change.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_can_read(uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0008 is not applied here; nothing to roll back';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_is_visible(p_asset) AND EXISTS (
        SELECT 1 FROM cms.assets a
        LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
        WHERE a.id = p_asset AND CASE a.access_policy
            WHEN 'public' THEN true
            WHEN 'authenticated-free' THEN p_actor IS NOT NULL
            WHEN 'entitled' THEN p_actor IS NOT NULL AND EXISTS (
                SELECT 1 FROM cms.entitlements e
                WHERE e.user_id = p_actor AND e.revoked_at IS NULL
                  AND (e.expires_at IS NULL OR e.expires_at > now())
                  AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = e.course_id AND l.asset_id = a.id)
                       OR EXISTS (SELECT 1 FROM cms.course_subjects cs
                                  WHERE cs.course_id = e.course_id AND cs.subject_id = coalesce(a.subject_id, ch.subject_id))))
            ELSE false END)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_can_practice(p_actor uuid, p_chapter uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL AND EXISTS (
        SELECT 1 FROM cms.chapters ch JOIN cms.subjects su ON su.id = ch.subject_id
        JOIN cms.course_subjects cs ON cs.subject_id = su.id
        JOIN cms.entitlements e ON e.course_id = cs.course_id
        WHERE ch.id = p_chapter AND ch.archived_at IS NULL AND su.archived_at IS NULL
          AND e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_can_take_mock(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL
       AND EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.status = 'published')
       AND (EXISTS (SELECT 1 FROM cms.mock_entitlements x
                    WHERE x.user_id = p_actor AND x.mock_id = p_mock AND x.revoked_at IS NULL
                      AND (x.expires_at IS NULL OR x.expires_at > now()))
            OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.mock_id = p_mock AND e.user_id = p_actor AND e.revoked_at IS NULL
                         AND (e.expires_at IS NULL OR e.expires_at > now())))
$$;

CREATE OR REPLACE FUNCTION app_private.my_courses()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'id', c.id, 'title', c.title, 'offeringKind', c.offering_kind, 'examTag', c.exam_tag,
                   'grantedAt', e.granted_at, 'expiresAt', e.expires_at,
                   'assetIds', coalesce((
                       SELECT jsonb_agg(a.id ORDER BY a.sort_order, a.title)
                       FROM cms.assets a LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
                       WHERE app_private.cms_can_read(uid, a.id)
                         AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = c.id AND l.asset_id = a.id)
                              OR EXISTS (SELECT 1 FROM cms.course_subjects cs WHERE cs.course_id = c.id
                                           AND cs.subject_id = coalesce(a.subject_id, ch.subject_id)))), '[]'::jsonb))
                 ORDER BY e.granted_at DESC, c.title), '[]'::jsonb)
        FROM cms.entitlements e
        JOIN cms.courses c ON c.id = e.course_id
        WHERE e.user_id = uid AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()));
END;
$$;

CREATE OR REPLACE FUNCTION app_private.mock_test_detail(p_mock uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    m cms.mock_tests;
    via_course boolean;
    own_exp timestamptz;
    own_active boolean;
    src text;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_mock AND status = 'published';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    -- Same conditions as cms_can_take_mock (0009) and cms_create_order (0011).
    via_course := EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                          WHERE l.mock_id = m.id AND e.user_id = uid AND e.revoked_at IS NULL
                            AND (e.expires_at IS NULL OR e.expires_at > now()));
    SELECT x.expires_at, (x.expires_at IS NULL OR x.expires_at > now()) INTO own_exp, own_active
      FROM cms.mock_entitlements x WHERE x.user_id = uid AND x.mock_id = m.id AND x.revoked_at IS NULL;
    src := CASE WHEN via_course THEN 'course' WHEN own_active THEN 'standalone' ELSE 'none' END;
    RETURN jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'access', app_private.cms_can_take_mock(uid, m.id),
        'accessSource', src,
        'accessExpiresAt', CASE WHEN src <> 'course' THEN own_exp END,
        'attemptsUsed', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid),
        'attempts', coalesce((SELECT jsonb_agg(CASE WHEN a.submitted_at IS NULL
                                  THEN jsonb_build_object('attemptId', a.id, 'attemptNo', a.attempt_no, 'status',
                                       CASE WHEN clock_timestamp() >= a.deadline_at THEN 'expired' ELSE 'running' END,
                                       'startedAt', a.started_at, 'deadlineAt', a.deadline_at)
                                  ELSE app_private.cms_mock_result_json(a, m) - 'review' END ORDER BY a.attempt_no)
                              FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid), '[]'::jsonb));
END;
$$;

COMMIT;
