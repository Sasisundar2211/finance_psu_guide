-- Rollback of 0008_cms_content.sql (owner CMS content model).
--
-- Only for a fresh apply: it REFUSES when any 0008-only data exists (course↔subject links,
-- images, price plans, replacement versions, archived items, new resource types or keys,
-- 'public' access, owner grants, name-only papers …), because undoing those would lose owner
-- work. On dev it is rehearsed right after the apply, before any content is created.
-- It restores the 0003/0004/0007 function bodies verbatim (generated from those files).

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.asset_objects') IS NULL THEN
        RAISE EXCEPTION '0008 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.course_subjects) OR EXISTS (SELECT 1 FROM cms.images)
       OR EXISTS (SELECT 1 FROM cms.price_plans)
       OR (SELECT count(*) FROM cms.asset_objects) <> (SELECT count(*) FROM cms.assets)
       OR EXISTS (SELECT 1 FROM cms.courses WHERE status = 'archived' OR thumbnail_image_id IS NOT NULL
                  OR length(description) > 1000)
       OR EXISTS (SELECT 1 FROM cms.subjects WHERE archived_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM cms.chapters WHERE archived_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM cms.assets WHERE kind IN ('STUDY_PDF', 'OTHER_PDF') OR state = 'archived'
                  OR access_policy = 'public' OR description <> ''
                  OR storage_key NOT IN ('dev/assets/' || id || '.pdf', 'prod/assets/' || id || '.pdf'))
       OR EXISTS (SELECT 1 FROM cms.paper_metadata WHERE paper_number IS NULL OR exam_date IS NOT NULL
                  OR (trim(company) = '' AND trim(role_or_exam) = ''))
       OR EXISTS (SELECT 1 FROM cms.entitlements WHERE source <> 'dev-grant' OR expires_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM cms.audit WHERE target NOT IN ('course', 'subject', 'chapter', 'asset')) THEN
        RAISE EXCEPTION 'refusing: 0008 data exists; this rollback is only for a fresh apply';
    END IF;
END $$;

-- 1. Functions added by 0008.
DROP FUNCTION app_private.cms_is_visible(uuid);
DROP FUNCTION app_private.cms_can_read(uuid, uuid);
DROP FUNCTION app_private.cms_course_json(cms.courses);
DROP FUNCTION app_private.cms_plan_json(cms.price_plans);
DROP FUNCTION app_private.cms_admin_course_json(cms.courses);
DROP FUNCTION app_private.cms_node_json(text, uuid);
DROP FUNCTION app_private.cms_entitlement_json(cms.entitlements);
DROP FUNCTION app_private.cms_check_rights(jsonb);
DROP FUNCTION app_private.cms_check_access_change(timestamptz, text);
DROP FUNCTION app_private.cms_lock_course(uuid, bigint);
DROP FUNCTION app_private.cms_lock_plan(uuid, bigint);
DROP FUNCTION app_private.cms_admin_course(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_update_course(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_set_course_status(uuid, uuid, uuid, uuid, bigint, text);
DROP FUNCTION app_private.cms_set_course_thumbnail(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_link_subject(uuid, uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_unlink_subject(uuid, uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_update_node(uuid, uuid, uuid, text, uuid, jsonb);
DROP FUNCTION app_private.cms_set_node_archived(uuid, uuid, uuid, text, uuid, boolean);
DROP FUNCTION app_private.cms_delete_node(uuid, uuid, uuid, text, uuid);
DROP FUNCTION app_private.cms_reorder(uuid, uuid, uuid, text, uuid, jsonb);
DROP FUNCTION app_private.cms_create_resource(uuid, uuid, uuid, jsonb);
DROP FUNCTION app_private.cms_update_resource(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_replace_file(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_restore_object(uuid, uuid, uuid, uuid, bigint, uuid, jsonb);
DROP FUNCTION app_private.cms_asset_objects(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_set_asset_archived(uuid, uuid, uuid, uuid, bigint, boolean);
DROP FUNCTION app_private.cms_delete_asset(uuid, uuid, uuid, uuid, bigint);
DROP FUNCTION app_private.cms_create_plan(uuid, uuid, uuid, uuid, jsonb);
DROP FUNCTION app_private.cms_update_plan(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_set_plan_archived(uuid, uuid, uuid, uuid, bigint, boolean);
DROP FUNCTION app_private.cms_student_search(uuid, uuid, uuid, text);
DROP FUNCTION app_private.cms_student_access(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_grant_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text);
DROP FUNCTION app_private.cms_adjust_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text);
DROP FUNCTION app_private.cms_revoke_access(uuid, uuid, uuid, uuid, uuid, text);
DROP FUNCTION app_private.cms_public_catalog();
DROP FUNCTION app_private.cms_public_image(uuid);
DROP FUNCTION app_private.cms_public_asset_key(uuid);
DROP TRIGGER assets_first_published ON cms.assets;
DROP FUNCTION app_private.cms_mark_first_published();

-- 2. Functions 0008 replaced: back to their 0003/0004/0007 bodies (grants are kept by CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION app_private.cms_asset_json(a cms.assets, p_with_key boolean)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'id', a.id, 'title', a.title, 'kind', a.kind, 'chapterId', a.chapter_id, 'subjectId', a.subject_id,
        'examTag', a.exam_tag, 'versionLabel', a.version_label, 'byteSize', a.byte_size,
        'state', a.state, 'rightsStatus', a.rights_status, 'licenseKind', a.license_kind,
        'rightsEvidence', a.rights_evidence, 'editorialApproved', a.editorial_approved,
        'accessPolicy', a.access_policy, 'version', a.version,
        'createdAt', a.created_at, 'publishedAt', a.published_at,
        'paper', (SELECT jsonb_build_object('paperNumber', m.paper_number, 'company', m.company,
                                            'roleOrExam', m.role_or_exam, 'year', m.exam_year)
                  FROM cms.paper_metadata m WHERE m.asset_id = a.id))
        || CASE WHEN p_with_key THEN jsonb_build_object('storageKey', a.storage_key) ELSE '{}'::jsonb END
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_draft(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets;
BEGIN
    INSERT INTO cms.assets (id, title, kind, chapter_id, subject_id, exam_tag, version_label,
                            storage_key, byte_size, created_by)
    VALUES ((p ->> 'id')::uuid, trim(p ->> 'title'), p ->> 'kind', (p ->> 'chapterId')::uuid,
            (p ->> 'subjectId')::uuid, coalesce(p ->> 'examTag', ''), coalesce(p ->> 'versionLabel', ''),
            p ->> 'storageKey', (p ->> 'byteSize')::bigint, actor)
    RETURNING * INTO a;
    IF jsonb_typeof(p -> 'paper') = 'object' THEN
        INSERT INTO cms.paper_metadata (asset_id, paper_number, company, role_or_exam, exam_year)
        VALUES (a.id, (p -> 'paper' ->> 'paperNumber')::integer, coalesce(p -> 'paper' ->> 'company', ''),
                coalesce(p -> 'paper' ->> 'roleOrExam', ''), (p -> 'paper' ->> 'year')::integer);
    ELSIF a.kind = 'PAPER_PDF' THEN
        RAISE EXCEPTION 'PAPER_METADATA_REQUIRED' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_audit(actor, 'upload_draft', 'asset', a.id,
                                  jsonb_build_object('title', a.title, 'kind', a.kind, 'bytes', a.byte_size));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_publish(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
BEGIN
    IF a.state <> 'draft' THEN
        RAISE EXCEPTION 'NOT_DRAFT' USING ERRCODE = 'PSU09';
    END IF;
    IF a.rights_status <> 'cleared' OR NOT a.editorial_approved
       OR nullif(trim(a.rights_evidence), '') IS NULL OR a.license_kind IS NULL THEN
        RAISE EXCEPTION 'NOT_APPROVED' USING ERRCODE = 'PSU09';
    END IF;
    IF a.access_policy NOT IN ('authenticated-free', 'entitled') THEN
        RAISE EXCEPTION 'ACCESS_POLICY_PENDING' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.assets
       SET state = 'published', published_by = actor, published_at = now(),
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'publish', 'asset', a.id, jsonb_build_object('access', a.access_policy));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_catalog(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN jsonb_build_object(
        'courses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title,
                     'offeringKind', c.offering_kind, 'examTag', c.exam_tag, 'status', c.status) ORDER BY c.created_at)
                   FROM cms.courses c), '[]'::jsonb),
        'subjects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title) ORDER BY s.sort_order, s.created_at)
                   FROM cms.subjects s), '[]'::jsonb),
        'chapters', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'subjectId', c.subject_id, 'title', c.title)
                     ORDER BY c.sort_order, c.created_at) FROM cms.chapters c), '[]'::jsonb),
        'assets', coalesce((SELECT jsonb_agg(app_private.cms_asset_json(a, false) || jsonb_build_object(
                     'courseIds', coalesce((SELECT jsonb_agg(l.course_id) FROM cms.course_assets l WHERE l.asset_id = a.id), '[]'::jsonb))
                     ORDER BY a.created_at DESC) FROM cms.assets a), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_published_catalog()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'kind', a.kind, 'accessPolicy', a.access_policy,
               'chapterId', a.chapter_id, 'chapterTitle', ch.title,
               'subjectId', coalesce(a.subject_id, ch.subject_id), 'subjectTitle', su.title,
               'examTag', a.exam_tag,
               'paper', (SELECT jsonb_build_object('paperNumber', m.paper_number, 'company', m.company,
                                                   'roleOrExam', m.role_or_exam, 'year', m.exam_year)
                         FROM cms.paper_metadata m WHERE m.asset_id = a.id))
             ORDER BY su.sort_order NULLS LAST, ch.sort_order NULLS LAST, a.kind, a.title), '[]'::jsonb)
    FROM cms.assets a
    LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
    LEFT JOIN cms.subjects su ON su.id = coalesce(a.subject_id, ch.subject_id)
    WHERE a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
      AND a.access_policy IN ('authenticated-free', 'entitled')
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_asset_key(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    k text;
BEGIN
    SELECT a.storage_key INTO k
    FROM cms.assets a
    WHERE a.id = p_id AND a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
      AND (a.access_policy = 'authenticated-free'
           OR (a.access_policy = 'entitled' AND EXISTS (
                   SELECT 1 FROM cms.course_assets l
                   JOIN cms.entitlements e ON e.course_id = l.course_id
                   WHERE l.asset_id = a.id AND e.user_id = actor AND e.revoked_at IS NULL)));
    RETURN k;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_readable(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
BEGIN
    -- Keep in step with cms_student_asset_key (0003); the SQL tests compare the two.
    RETURN coalesce((
        SELECT jsonb_agg(a.id ORDER BY a.id)
        FROM cms.assets a
        WHERE a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
          AND (a.access_policy = 'authenticated-free'
               OR (a.access_policy = 'entitled' AND EXISTS (
                       SELECT 1 FROM cms.course_assets l
                       JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.asset_id = a.id AND e.user_id = actor AND e.revoked_at IS NULL)))
    ), '[]'::jsonb);
END;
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

-- 3. Tables and columns.
DROP TABLE cms.price_plans;
ALTER TABLE cms.assets DROP CONSTRAINT assets_current_object_fk;
DROP TABLE cms.asset_objects;
ALTER TABLE cms.courses DROP COLUMN thumbnail_image_id;
DROP TABLE cms.images;
DROP TABLE cms.course_subjects;
DROP INDEX cms.assets_by_chapter_order;
ALTER TABLE cms.assets DROP COLUMN description, DROP COLUMN sort_order, DROP COLUMN current_object_id,
    DROP COLUMN first_published_at, DROP COLUMN archived_at;
ALTER TABLE cms.courses DROP COLUMN sort_order, DROP COLUMN version, DROP COLUMN published_at, DROP COLUMN archived_at;
ALTER TABLE cms.subjects DROP COLUMN archived_at, DROP COLUMN updated_at;
ALTER TABLE cms.chapters DROP COLUMN archived_at, DROP COLUMN updated_at;
ALTER TABLE cms.entitlements DROP COLUMN expires_at, DROP COLUMN reason, DROP COLUMN granted_by,
    DROP COLUMN updated_at, DROP COLUMN revoked_by, DROP COLUMN revoke_reason;
ALTER TABLE cms.paper_metadata DROP COLUMN exam_date;
ALTER TABLE cms.paper_metadata ALTER COLUMN paper_number SET NOT NULL;
ALTER TABLE cms.paper_metadata ADD CONSTRAINT paper_has_descriptor CHECK (trim(company) <> '' OR trim(role_or_exam) <> '');

-- 4. Constraints and defaults as 0003 created them.
ALTER TABLE cms.courses DROP CONSTRAINT courses_description_check;
ALTER TABLE cms.courses ADD CONSTRAINT courses_description_check CHECK (length(description) <= 1000);
ALTER TABLE cms.courses DROP CONSTRAINT courses_status_check;
ALTER TABLE cms.courses ADD CONSTRAINT courses_status_check CHECK (status IN ('draft', 'published'));
ALTER TABLE cms.assets DROP CONSTRAINT assets_kind_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_kind_check CHECK (kind IN ('MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF', 'PAPER_PDF', 'MODEL_PDF'));
ALTER TABLE cms.assets DROP CONSTRAINT chapter_asset_needs_chapter;
ALTER TABLE cms.assets ADD CONSTRAINT chapter_asset_needs_chapter
    CHECK (kind NOT IN ('MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF') OR chapter_id IS NOT NULL);
ALTER TABLE cms.assets DROP CONSTRAINT assets_state_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_state_check CHECK (state IN ('draft', 'published'));
ALTER TABLE cms.assets DROP CONSTRAINT assets_access_policy_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_access_policy_check
    CHECK (access_policy IN ('private-preview', 'authenticated-free', 'entitled'));
ALTER TABLE cms.assets ALTER COLUMN access_policy SET DEFAULT 'private-preview';
ALTER TABLE cms.assets DROP CONSTRAINT approved_publication;
ALTER TABLE cms.assets ADD CONSTRAINT approved_publication CHECK (
    state <> 'published' OR (
        rights_status = 'cleared' AND editorial_approved
        AND nullif(trim(rights_evidence), '') IS NOT NULL AND license_kind IS NOT NULL
        AND access_policy IN ('authenticated-free', 'entitled')
        AND published_by IS NOT NULL AND published_at IS NOT NULL));
ALTER TABLE cms.assets DROP CONSTRAINT storage_key_matches_id;
ALTER TABLE cms.assets ADD CONSTRAINT storage_key_matches_id
    CHECK (storage_key = ANY (ARRAY['dev/assets/' || id || '.pdf', 'prod/assets/' || id || '.pdf']));
ALTER TABLE cms.entitlements DROP CONSTRAINT entitlements_source_check;
ALTER TABLE cms.entitlements ADD CONSTRAINT entitlements_source_check CHECK (source IN ('dev-grant'));
ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN ('course', 'subject', 'chapter', 'asset'));

DO $$
BEGIN
    IF to_regclass('psu_meta.applied_migrations') IS NOT NULL THEN
        DELETE FROM psu_meta.applied_migrations WHERE name = '0008_cms_content.sql';
    END IF;
END $$;

COMMIT;
