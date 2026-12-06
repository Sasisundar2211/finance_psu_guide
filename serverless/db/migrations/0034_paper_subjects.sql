-- 0034 — Previous Papers grouped by Subject / Category (DECISIONS.md D85; REQ-CMS-04, D29).
--
-- Additive. A new table cms.paper_subjects holds the owner's folders for previous papers (e.g. "AAI", "NMDC"). One row is
-- the default ("General", renamable, never deletable); every paper belongs to exactly one subject through a new column
-- cms.paper_metadata.subject_id, NOT NULL, DEFAULT the default subject. So:
--   * every existing paper lands in "General" (PAPER_PDF assets that never had a paper_metadata row get an empty one first:
--     D29 — no detail is invented, only the folder link is added);
--   * the D84 app, which sends no subject, keeps working on a 0034 database: its uploads land in "General".
-- Nothing on cms.assets or cms.asset_objects changes: storage keys, SHA-256 checksums, rights/provenance columns and the
-- access tier stay byte-identical. Who may open a paper (Public / Signed-in / Entitled + course links) is unchanged.
--   * cms_create_paper_subject / cms_update_paper_subject (rename, reorder) / cms_delete_paper_subject (moves its papers to
--     the default subject, then deletes; the default itself is refused) / cms_set_paper_subject (move one paper).
--   * cms_asset_json (0008 body) and cms_published_catalog (0008 body): paper + subjectId/subjectTitle/subjectOrder.
--   * cms_admin_catalog (0008 body) + paperSubjects (every subject, with its paper count).
-- Rollback: db/rollback/0034_paper_subjects.down.sql (restores the three 0008 bodies, drops the functions, column and table).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_set_mock_placement(uuid, uuid, uuid, uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0034 requires 0031 (mock placement) or later';
    END IF;
END;
$$;

CREATE TABLE cms.paper_subjects (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title      text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    sort_order integer NOT NULL DEFAULT 0,
    is_default boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX paper_subjects_title ON cms.paper_subjects (lower(trim(title)));
CREATE UNIQUE INDEX paper_subjects_one_default ON cms.paper_subjects (is_default) WHERE is_default;
ALTER TABLE cms.paper_subjects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE cms.paper_subjects FROM PUBLIC, anonymous, authenticated, psu_worker;

INSERT INTO cms.paper_subjects (title, sort_order, is_default) VALUES ('General', 0, true);

CREATE FUNCTION app_private.cms_default_paper_subject()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT id FROM cms.paper_subjects WHERE is_default $$;
REVOKE ALL ON FUNCTION app_private.cms_default_paper_subject() FROM PUBLIC, anonymous, authenticated, psu_worker;

-- Papers that predate 0008's always-insert get an empty metadata row (D29: nothing invented), so none is left without a folder.
INSERT INTO cms.paper_metadata (asset_id)
SELECT a.id FROM cms.assets a
WHERE a.kind = 'PAPER_PDF' AND NOT EXISTS (SELECT 1 FROM cms.paper_metadata m WHERE m.asset_id = a.id);

ALTER TABLE cms.paper_metadata
    ADD COLUMN subject_id uuid NOT NULL DEFAULT app_private.cms_default_paper_subject()
        REFERENCES cms.paper_subjects (id) ON DELETE RESTRICT;
CREATE INDEX paper_metadata_by_subject ON cms.paper_metadata (subject_id);

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement',
    'review', 'feedback', 'student', 'homepage', 'paper_subject'));

CREATE FUNCTION app_private.cms_paper_subject_json(s cms.paper_subjects)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', s.id, 'title', s.title, 'sortOrder', s.sort_order, 'isDefault', s.is_default,
        'paperCount', (SELECT count(*) FROM cms.paper_metadata m JOIN cms.assets a ON a.id = m.asset_id
                       WHERE m.subject_id = s.id AND a.state <> 'archived'))
$$;
REVOKE ALL ON FUNCTION app_private.cms_paper_subject_json(cms.paper_subjects) FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE FUNCTION app_private.cms_create_paper_subject(p_user uuid, p_session uuid, p_nonce uuid, p_title text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    s cms.paper_subjects;
BEGIN
    INSERT INTO cms.paper_subjects (title, sort_order)
    VALUES (trim(p_title), (SELECT coalesce(max(sort_order), 0) + 1 FROM cms.paper_subjects))
    RETURNING * INTO s;
    PERFORM app_private.cms_audit(actor, 'create', 'paper_subject', s.id, jsonb_build_object('title', s.title));
    RETURN app_private.cms_paper_subject_json(s);
END;
$$;

-- Rename and/or reorder; a NULL argument keeps the current value.
CREATE FUNCTION app_private.cms_update_paper_subject(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_title text, p_sort integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    s cms.paper_subjects;
BEGIN
    UPDATE cms.paper_subjects
       SET title = coalesce(trim(p_title), title), sort_order = coalesce(p_sort, sort_order), updated_at = now()
     WHERE id = p_id RETURNING * INTO s;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, 'update', 'paper_subject', s.id, jsonb_build_object('title', s.title, 'sortOrder', s.sort_order));
    RETURN app_private.cms_paper_subject_json(s);
END;
$$;

-- Deleting a subject never deletes a paper: its papers move to the default subject first. The default is never deleted.
CREATE FUNCTION app_private.cms_delete_paper_subject(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    s cms.paper_subjects;
    moved integer;
BEGIN
    SELECT * INTO s FROM cms.paper_subjects WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF s.is_default THEN
        RAISE EXCEPTION 'DEFAULT_PAPER_SUBJECT' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.paper_metadata SET subject_id = app_private.cms_default_paper_subject() WHERE subject_id = p_id;
    GET DIAGNOSTICS moved = ROW_COUNT;
    DELETE FROM cms.paper_subjects WHERE id = p_id;
    PERFORM app_private.cms_audit(actor, 'delete', 'paper_subject', p_id, jsonb_build_object('title', s.title, 'moved', moved));
    RETURN jsonb_build_object('deleted', p_id, 'moved', moved);
END;
$$;

-- Move one paper (any state but archived) to a subject. Version-checked like every other asset edit, and bumps the version.
CREATE FUNCTION app_private.cms_set_paper_subject(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p_subject uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
BEGIN
    IF a.kind <> 'PAPER_PDF' THEN
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    IF a.state = 'archived' THEN
        RAISE EXCEPTION 'ARCHIVED' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cms.paper_subjects WHERE id = p_subject) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.paper_metadata (asset_id, subject_id) VALUES (p_id, p_subject)
    ON CONFLICT (asset_id) DO UPDATE SET subject_id = EXCLUDED.subject_id;
    UPDATE cms.assets SET version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'move', 'asset', p_id, jsonb_build_object('paperSubject', p_subject));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'app_private.cms_create_paper_subject(uuid, uuid, uuid, text)',
        'app_private.cms_update_paper_subject(uuid, uuid, uuid, uuid, text, integer)',
        'app_private.cms_delete_paper_subject(uuid, uuid, uuid, uuid)',
        'app_private.cms_set_paper_subject(uuid, uuid, uuid, uuid, bigint, uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anonymous, authenticated, psu_worker', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO psu_worker', f);
    END LOOP;
END $$;

-- 0008 body + paper.subjectId / subjectTitle.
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
                                            'roleOrExam', m.role_or_exam, 'year', m.exam_year, 'examDate', m.exam_date,
                                            'subjectId', m.subject_id, 'subjectTitle', ps.title)
                  FROM cms.paper_metadata m JOIN cms.paper_subjects ps ON ps.id = m.subject_id WHERE m.asset_id = a.id))
        || CASE WHEN p_with_key THEN jsonb_build_object('storageKey', a.storage_key) ELSE '{}'::jsonb END
$$;

-- 0008 body + paper.subjectId / subjectTitle / subjectOrder (public: only subjects that hold a visible paper ever appear).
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
                                                   'roleOrExam', m.role_or_exam, 'year', m.exam_year, 'examDate', m.exam_date,
                                                   'subjectId', m.subject_id, 'subjectTitle', ps.title, 'subjectOrder', ps.sort_order)
                         FROM cms.paper_metadata m JOIN cms.paper_subjects ps ON ps.id = m.subject_id WHERE m.asset_id = a.id))
             ORDER BY su.sort_order NULLS LAST, ch.sort_order NULLS LAST, a.sort_order, a.kind, a.title), '[]'::jsonb)
    FROM cms.assets a
    LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
    LEFT JOIN cms.subjects su ON su.id = coalesce(a.subject_id, ch.subject_id)
    WHERE app_private.cms_is_visible(a.id)
$$;

-- 0008 body + paperSubjects.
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
                     ORDER BY a.created_at DESC) FROM cms.assets a), '[]'::jsonb),
        'paperSubjects', coalesce((SELECT jsonb_agg(app_private.cms_paper_subject_json(s) ORDER BY s.sort_order, s.created_at)
                   FROM cms.paper_subjects s), '[]'::jsonb));
END;
$$;

COMMIT;
