-- Rollback of 0034 (D85): cms_asset_json, cms_published_catalog and cms_admin_catalog return to their 0008 bodies (copied
-- verbatim below), the four paper-subject functions and the helpers are dropped, then paper_metadata.subject_id and
-- cms.paper_subjects. Papers, their files, storage keys, checksums and provenance are untouched; only the folder link is lost
-- (every paper lists in the old flat list again). Empty paper_metadata rows 0034 added for metadata-less papers stay: the 0008
-- app already reads them as "no details". Audit rows about paper subjects are kept: the narrower target check is restored
-- NOT VALID, so it binds new rows only.
BEGIN;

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
        'description', a.description, 'sortOrder', a.sort_order, 'archivedAt', a.archived_at,
        'everPublished', a.first_published_at IS NOT NULL, 'currentObjectId', a.current_object_id,
        'paper', (SELECT jsonb_build_object('paperNumber', m.paper_number, 'company', m.company,
                                            'roleOrExam', m.role_or_exam, 'year', m.exam_year, 'examDate', m.exam_date)
                  FROM cms.paper_metadata m WHERE m.asset_id = a.id))
        || CASE WHEN p_with_key THEN jsonb_build_object('storageKey', a.storage_key) ELSE '{}'::jsonb END
$$;

CREATE OR REPLACE FUNCTION app_private.cms_published_catalog()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'kind', a.kind, 'accessPolicy', a.access_policy,
               'description', a.description, 'sortOrder', a.sort_order,
               'chapterId', a.chapter_id, 'chapterTitle', ch.title,
               'subjectId', coalesce(a.subject_id, ch.subject_id), 'subjectTitle', su.title,
               'examTag', a.exam_tag,
               'paper', (SELECT jsonb_build_object('paperNumber', m.paper_number, 'company', m.company,
                                                   'roleOrExam', m.role_or_exam, 'year', m.exam_year, 'examDate', m.exam_date)
                         FROM cms.paper_metadata m WHERE m.asset_id = a.id))
             ORDER BY su.sort_order NULLS LAST, ch.sort_order NULLS LAST, a.sort_order, a.kind, a.title), '[]'::jsonb)
    FROM cms.assets a
    LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
    LEFT JOIN cms.subjects su ON su.id = coalesce(a.subject_id, ch.subject_id)
    WHERE app_private.cms_is_visible(a.id)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_catalog(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN jsonb_build_object(
        'courses', coalesce((SELECT jsonb_agg(app_private.cms_admin_course_json(c) ORDER BY c.sort_order, c.created_at)
                   FROM cms.courses c), '[]'::jsonb),
        'subjects', coalesce((SELECT jsonb_agg(app_private.cms_node_json('subject', s.id) ORDER BY s.sort_order, s.created_at)
                   FROM cms.subjects s), '[]'::jsonb),
        'chapters', coalesce((SELECT jsonb_agg(app_private.cms_node_json('chapter', c.id) ORDER BY c.sort_order, c.created_at)
                   FROM cms.chapters c), '[]'::jsonb),
        'assets', coalesce((SELECT jsonb_agg(app_private.cms_asset_json(a, false) || jsonb_build_object(
                     'courseIds', coalesce((SELECT jsonb_agg(l.course_id) FROM cms.course_assets l WHERE l.asset_id = a.id), '[]'::jsonb))
                     ORDER BY a.created_at DESC) FROM cms.assets a), '[]'::jsonb));
END;
$$;

DROP FUNCTION app_private.cms_set_paper_subject(uuid, uuid, uuid, uuid, bigint, uuid);
DROP FUNCTION app_private.cms_delete_paper_subject(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_update_paper_subject(uuid, uuid, uuid, uuid, text, integer);
DROP FUNCTION app_private.cms_create_paper_subject(uuid, uuid, uuid, text);
DROP FUNCTION app_private.cms_paper_subject_json(cms.paper_subjects);
DROP INDEX cms.paper_metadata_by_subject;
ALTER TABLE cms.paper_metadata DROP COLUMN subject_id;
DROP FUNCTION app_private.cms_default_paper_subject();
DROP TABLE cms.paper_subjects;

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement',
    'review', 'feedback', 'student', 'homepage')) NOT VALID;

COMMIT;
