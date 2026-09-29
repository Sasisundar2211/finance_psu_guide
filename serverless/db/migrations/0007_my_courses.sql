-- 0007: "My Courses" for the student dashboard (REQ-DASH-02, REQ-DASH-01 purchased courses).
--
-- Lists only the courses the CURRENT session's student holds an active entitlement for
-- (not revoked). Course status is deliberately NOT filtered: no function publishes a course
-- (cms.courses.status stays 'draft'), and entitled reading (cms_student_asset_key) does not
-- depend on it either, so this list follows the same rule as access. For each: title, offering, exam tag, when
-- access was granted, and the ids of the course's material the student can see in the library
-- (published, rights-cleared, editorially approved; the same visibility rule as
-- cms_published_catalog). The ids only filter the library view: every PDF open is still
-- authorized server-side by cms_student_asset_key.
--
-- Data API surface, same pattern as 0001's my_profile: SECURITY DEFINER in app_private with a
-- pinned search_path, a thin SECURITY INVOKER wrapper in public, EXECUTE for `authenticated`
-- only. require_current_session() refuses a stale or displaced session (PSU01, D20).
--
-- Numbered 0007: 0006 is reserved by the proposed owner-grant expiry (db/proposed/).
-- Rollback: db/rollback/0007_my_courses.down.sql. Read-only; no table changes.

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.entitlements') IS NULL OR to_regclass('cms.course_assets') IS NULL THEN
        RAISE EXCEPTION 'migration 0003 not found; apply it first';
    END IF;
END $$;

CREATE FUNCTION app_private.my_courses()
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
                   'grantedAt', e.granted_at,
                   'assetIds', coalesce((
                       SELECT jsonb_agg(a.id ORDER BY a.title)
                       FROM cms.course_assets ca JOIN cms.assets a ON a.id = ca.asset_id
                       WHERE ca.course_id = c.id
                         AND a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
                         AND a.access_policy IN ('authenticated-free', 'entitled')), '[]'::jsonb))
                 ORDER BY e.granted_at DESC, c.title), '[]'::jsonb)
        FROM cms.entitlements e
        JOIN cms.courses c ON c.id = e.course_id
        WHERE e.user_id = uid AND e.revoked_at IS NULL);
END;
$$;

CREATE FUNCTION public.my_courses()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_courses() $$;

REVOKE ALL ON FUNCTION app_private.my_courses(), public.my_courses()
    FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.my_courses(), public.my_courses() TO authenticated;

COMMIT;
