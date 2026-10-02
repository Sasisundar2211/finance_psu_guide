-- Rollback of 0013_mock_access_metadata.sql: restores the 0009 body of mock_test_detail (no
-- 'accessSource' / 'accessExpiresAt'). Signature, security, search_path and grants are unchanged.
-- No table or data change.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.mock_test_detail(uuid)') IS NULL THEN
        RAISE EXCEPTION '0009 is not applied here; nothing to roll back';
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
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_mock AND status = 'published';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'access', app_private.cms_can_take_mock(uid, m.id),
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
