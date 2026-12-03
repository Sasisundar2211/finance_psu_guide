-- Rollback of 0032: the four owner functions are dropped and cms_delete_node and cms_admin_course_json return to
-- their 0008 bodies byte for byte.
-- Nothing a function already did is undone: deleted mistake courses/plans/mocks stay deleted (their audit rows remain),
-- Free entitlements granted by the toggle stay (a code-only rollback leaves the flag as last set).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_set_course_free(uuid, uuid, uuid, uuid, bigint, boolean)') IS NULL THEN
        RAISE EXCEPTION '0032 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION app_private.cms_delete_course(uuid, uuid, uuid, uuid, bigint);
DROP FUNCTION app_private.cms_delete_plan(uuid, uuid, uuid, uuid, bigint);
DROP FUNCTION app_private.cms_delete_mock(uuid, uuid, uuid, uuid, bigint);
DROP FUNCTION app_private.cms_set_course_free(uuid, uuid, uuid, uuid, bigint, boolean);

CREATE OR REPLACE FUNCTION app_private.cms_delete_node(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_kind = 'subject' THEN
        PERFORM 1 FROM cms.subjects WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        IF EXISTS (SELECT 1 FROM cms.chapters WHERE subject_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.assets WHERE subject_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.course_subjects WHERE subject_id = p_id) THEN
            RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
        END IF;
        DELETE FROM cms.subjects WHERE id = p_id;
    ELSIF p_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        IF EXISTS (SELECT 1 FROM cms.assets WHERE chapter_id = p_id) THEN
            RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
        END IF;
        DELETE FROM cms.chapters WHERE id = p_id;
    ELSE
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_audit(actor, 'delete', p_kind, p_id, '{}'::jsonb);
    RETURN jsonb_build_object('deleted', true);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_course_json(c cms.courses)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_course_json(c) || jsonb_build_object(
        'subjectIds', coalesce((SELECT jsonb_agg(cs.subject_id ORDER BY cs.sort_order, cs.linked_at)
                                FROM cms.course_subjects cs WHERE cs.course_id = c.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.price_plans p WHERE p.course_id = c.id), '[]'::jsonb))
$$;

COMMIT;
