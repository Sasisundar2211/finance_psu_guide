-- 0032 — Owner self-service: safe delete of mistake courses, price plans and mock tests; owner Free toggle; chapter delete
-- refuses practice questions cleanly (DECISIONS.md D80 — DRAFT, awaiting owner approval).
--
-- Additive: four new owner functions and one replaced body. No table, column or constraint changes.
--   cms_delete_course    only a course nobody ever ordered, was entitled to or reviewed, and that is not Free. Its plans and
--                        content links go with it (content itself stays); returns the thumbnail's storage key for R2 cleanup.
--   cms_delete_plan      only a plan no order references (orders copy the amount, but keep the FK as audit history).
--   cms_delete_mock      only a mock with no attempt (D28), no entitlement and no order; questions, unordered plans and
--                        course links go with it.
--   cms_set_course_free  the owner control 0023 deliberately left out. ON: archives live plans in the same transaction
--                        (so no checkout can exist, as the 0023 trigger requires) and grants every existing profile the
--                        course exactly as 0023's backfill did (revoked rows never re-granted). OFF: new signups stop being
--                        granted; existing 'free-registered' entitlements are KEPT (owner decision D80-Q2).
--   cms_admin_course_json  0008 body plus 'freeForRegistered', so the owner page shows the switch state.
--   cms_delete_node      0008 body plus a practice-question check: today a chapter with practice MCQs fails on the raw FK.
-- Payment functions, entitlements of paying students, attempts and audit rows are never deleted or changed.
-- Rollback: db/rollback/0032_admin_safe_delete_free_toggle.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0032 requires 0031';
    END IF;
END $$;

-- 1. Delete a mistake course -------------------------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_delete_course(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
    thumb text;
BEGIN
    IF c.free_for_registered THEN
        RAISE EXCEPTION 'FREE_COURSE' USING ERRCODE = 'PSU09';             -- every student holds it: unpublish instead
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders WHERE course_id = c.id) THEN
        RAISE EXCEPTION 'HAS_ORDERS' USING ERRCODE = 'PSU09';              -- payment audit history: unpublish instead
    END IF;
    IF EXISTS (SELECT 1 FROM cms.entitlements WHERE course_id = c.id) THEN  -- revoked rows included: they are history
        RAISE EXCEPTION 'HAS_STUDENTS' USING ERRCODE = 'PSU09';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.reviews WHERE course_id = c.id) THEN       -- FK cascades: never drop student writing silently
        RAISE EXCEPTION 'HAS_REVIEWS' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.course_mocks WHERE course_id = c.id;                    -- links only; the mock tests stay
    DELETE FROM cms.price_plans WHERE course_id = c.id;                     -- no order references them (checked above)
    DELETE FROM cms.courses WHERE id = c.id;                                -- course_subjects / course_assets links cascade
    IF c.thumbnail_image_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM cms.courses WHERE thumbnail_image_id = c.thumbnail_image_id)
       AND NOT EXISTS (SELECT 1 FROM cms.homepage_slots WHERE image_id = c.thumbnail_image_id) THEN
        DELETE FROM cms.images WHERE id = c.thumbnail_image_id RETURNING storage_key INTO thumb;
    END IF;
    PERFORM app_private.cms_audit(actor, 'delete', 'course', c.id, jsonb_build_object('title', c.title, 'thumbnail', thumb));
    RETURN jsonb_build_object('id', c.id, 'deleted', true, 'storageKeys', CASE WHEN thumb IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(thumb) END);
END;
$$;

-- 2. Delete a mistake price plan ---------------------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_delete_plan(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.price_plans := app_private.cms_lock_plan(p_id, p_version);
BEGIN
    IF EXISTS (SELECT 1 FROM cms.orders WHERE course_plan_id = pl.id) THEN
        RAISE EXCEPTION 'HAS_ORDERS' USING ERRCODE = 'PSU09';              -- archive instead
    END IF;
    DELETE FROM cms.price_plans WHERE id = pl.id;
    PERFORM app_private.cms_audit(actor, 'delete', 'plan', pl.id, jsonb_build_object(
        'course', pl.course_id, 'days', pl.validity_days, 'paise', pl.price_paise));
    RETURN jsonb_build_object('id', pl.id, 'deleted', true);
END;
$$;

-- 3. Delete an unused mock test ----------------------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_delete_mock(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, p_version);
BEGIN
    IF EXISTS (SELECT 1 FROM cms.mock_attempts WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_ATTEMPTS' USING ERRCODE = 'PSU09';            -- D28: attempt detail is never deleted
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_ORDERS' USING ERRCODE = 'PSU09';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.mock_entitlements WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_STUDENTS' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.course_mocks WHERE mock_id = m.id;
    DELETE FROM cms.mock_price_plans WHERE mock_id = m.id;                  -- no order references them (checked above)
    DELETE FROM cms.mock_questions WHERE mock_id = m.id;                    -- answer keys never left the server (D23)
    DELETE FROM cms.mock_tests WHERE id = m.id;
    PERFORM app_private.cms_audit(actor, 'delete', 'mock', m.id, jsonb_build_object('title', m.title));
    RETURN jsonb_build_object('id', m.id, 'deleted', true);
END;
$$;

-- 4. Owner Free toggle -------------------------------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_set_course_free(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p_free boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
    archived integer := 0;
    granted integer := 0;
BEGIN
    IF p_free IS NULL THEN
        RAISE EXCEPTION 'INVALID_FREE' USING ERRCODE = 'PSU09';
    END IF;
    IF p_free AND NOT c.free_for_registered THEN
        UPDATE cms.price_plans SET archived_at = now(), version = version + 1, updated_at = now()
         WHERE course_id = c.id AND archived_at IS NULL;                    -- before the flag: the 0023 trigger stays true
        GET DIAGNOSTICS archived = ROW_COUNT;
        UPDATE cms.courses SET free_for_registered = true, version = version + 1, updated_at = now() WHERE id = c.id;
        INSERT INTO cms.entitlements (user_id, course_id, source, reason)
        SELECT p.user_id, c.id, 'free-registered', 'Free for registered users' FROM public.profiles p
        ON CONFLICT (user_id, course_id) DO NOTHING;                        -- revoked or paid rows are left exactly as they are
        GET DIAGNOSTICS granted = ROW_COUNT;
    ELSIF NOT p_free AND c.free_for_registered THEN
        UPDATE cms.courses SET free_for_registered = false, version = version + 1, updated_at = now() WHERE id = c.id;
    END IF;
    PERFORM app_private.cms_audit(actor, 'set-free', 'course', c.id, jsonb_build_object(
        'free', p_free, 'plansArchived', archived, 'granted', granted));
    RETURN jsonb_build_object('id', c.id, 'free', p_free, 'plansArchived', archived, 'granted', granted,
        'version', (SELECT version FROM cms.courses WHERE id = c.id));
END;
$$;

-- 5. Chapter/subject delete: 0008 body plus the practice-question check ----------------------------------------------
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
        IF EXISTS (SELECT 1 FROM cms.assets WHERE chapter_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.practice_questions WHERE chapter_id = p_id) THEN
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

-- 6. The owner's course record says whether the course is Free (the switch needs it for drafts too) -----------------
CREATE OR REPLACE FUNCTION app_private.cms_admin_course_json(c cms.courses)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_course_json(c) || jsonb_build_object(
        'freeForRegistered', c.free_for_registered,
        'subjectIds', coalesce((SELECT jsonb_agg(cs.subject_id ORDER BY cs.sort_order, cs.linked_at)
                                FROM cms.course_subjects cs WHERE cs.course_id = c.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.price_plans p WHERE p.course_id = c.id), '[]'::jsonb))
$$;

-- 7. Privileges ------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
    app_private.cms_delete_course(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_delete_plan(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_delete_mock(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_set_course_free(uuid, uuid, uuid, uuid, bigint, boolean)
FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION
    app_private.cms_delete_course(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_delete_plan(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_delete_mock(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_set_course_free(uuid, uuid, uuid, uuid, bigint, boolean)
TO psu_worker;

COMMIT;
