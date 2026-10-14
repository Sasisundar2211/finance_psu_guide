-- Rollback of 0019: drop the two owner functions and their helper.
-- The audit target 'student' is deliberately KEPT in audit_target_check: narrowing it again would require deleting
-- the recorded owner views, and audit history is never deleted by a rollback. No other object is touched.
BEGIN;

DROP FUNCTION app_private.cms_student_detail(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_student_list(uuid, uuid, uuid, text, text, integer);
DROP FUNCTION app_private.cms_student_matches(neon_auth."user", text, text, date);

COMMIT;
