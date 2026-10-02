-- 0013 — mock_test_detail reports the student's own access source and end date (P3-B)
--
-- REQ-PAY-01..03, DECISIONS.md D33 (D33-9). Development slice for `phase9-development` first.
-- (0012 stays reserved for the D32 limiter — DECISIONS.md D33 numbering note.)
--
-- The standalone mock page must know, from the server, whether to offer Renew (D33). Two keys are
-- added to mock_test_detail; every 0009 key, the signature, SECURITY DEFINER, the pinned
-- search_path and the grants are unchanged (CREATE OR REPLACE keeps the ACL):
--   accessSource    'course'     an active course entitlement includes this mock (wins: cms_create_order
--                                refuses a standalone order then, so no Renew is offered)
--                   'standalone' the student's own active mock entitlement (owner grant or payment)
--                   'none'       no active access
--   accessExpiresAt end date of THIS student's OWN, unrevoked entitlement to THIS mock; null when it is
--                   permanent, revoked or absent, or when accessSource = 'course'. A past date means it
--                   has expired (the page then offers the ordinary purchase path).
-- No entitlement, order or payment ids are exposed; the entitlement tables stay closed to the browser.
--
-- Rollback: db/rollback/0013_mock_access_metadata.down.sql (restores the 0009 body; no data change).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.mock_test_detail(uuid)') IS NULL THEN
        RAISE EXCEPTION 'migration 0009 not found; apply it first';
    END IF;
END $$;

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
