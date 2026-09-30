-- 0008 — owner CMS content model (REQ-CMS-01..04, 07, 08, 09; DECISIONS.md D25.1, D25.2, D22.1)
--
-- Development slice for Neon branch `phase9-development` ONLY (scripts/neon_dev.py), approved
-- 2026-09-30 for development (D25.2 item 5). Additive on 0003/0004/0007 conventions:
--   * tables stay in the non-exposed `cms` schema: RLS on, no policies, no grants;
--   * every owner operation is an app_private SECURITY DEFINER function with a pinned
--     search_path, EXECUTE for psu_worker only, re-checking (user, session, nonce) and owner
--     membership via cms_actor() in its own transaction;
--   * state changes lock the row first (FOR UPDATE), then compare its version.
--
-- What it adds:
--   courses       edit, longer description, thumbnail (cms.images), draft/published/archived,
--                 display order, version; ordered many-to-many link to subjects (cms.course_subjects).
--   hierarchy     subject/chapter edit, reorder, archive/restore; hard delete only when unused.
--   resources     types STUDY_PDF and OTHER_PDF (MCQ_PDF/MODEL_PDF kept for existing rows),
--                 description, display order, access 'public' (D25.2 item 3; default for a new
--                 upload = draft + 'entitled'), archive/restore, delete of a never-published
--                 unlinked draft; every file is a version row (cms.asset_objects) and a
--                 replacement switches to a new key in one transaction, keeping the old object
--                 (D25.2 item 1).
--   papers        name-only minimum (D29: nothing invented); exam date.
--   pricing       cms.price_plans per course: validity days, price in paise, on sale (D25.2 item 2).
--   access        entitlement sources owner-grant/payment, expiry, reason, actor; owner student
--                 search/view/grant/adjust/revoke, all audited (REQ-CMS-08).
--   reads         ONE readability rule, app_private.cms_can_read(), used by every student read
--                 (PDF key, readable list, My Courses, library catalogue, public PDF); the public
--                 course catalogue (D22.1) and published-thumbnail lookup.
--
-- Rollback: db/rollback/0008_cms_content.down.sql (refuses once 0008-only data exists).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.my_courses()') IS NULL THEN
        RAISE EXCEPTION 'migration 0007 not found; apply it first';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Courses, thumbnails, course ↔ subject
-- ---------------------------------------------------------------------------
CREATE TABLE cms.images (
    id           uuid PRIMARY KEY,
    storage_key  text NOT NULL UNIQUE,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    byte_size    bigint NOT NULL CHECK (byte_size > 0 AND byte_size <= 2097152),
    uploaded_by  uuid NOT NULL,
    uploaded_at  timestamptz NOT NULL DEFAULT now(),
    -- The key is generated from the row id and the checked type, never from user input.
    CONSTRAINT image_key_matches_id CHECK (storage_key = ANY (ARRAY[
        'dev/images/'  || id || '.' || CASE content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END,
        'prod/images/' || id || '.' || CASE content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END]))
);

ALTER TABLE cms.courses DROP CONSTRAINT courses_description_check;
ALTER TABLE cms.courses ADD CONSTRAINT courses_description_check CHECK (length(description) <= 5000);
ALTER TABLE cms.courses DROP CONSTRAINT courses_status_check;
ALTER TABLE cms.courses ADD CONSTRAINT courses_status_check CHECK (status IN ('draft', 'published', 'archived'));
ALTER TABLE cms.courses
    ADD COLUMN sort_order         integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    ADD COLUMN version            bigint  NOT NULL DEFAULT 1 CHECK (version >= 1),
    ADD COLUMN published_at       timestamptz,
    ADD COLUMN archived_at        timestamptz,
    ADD COLUMN thumbnail_image_id uuid REFERENCES cms.images (id) ON DELETE RESTRICT;

CREATE TABLE cms.course_subjects (
    course_id  uuid NOT NULL REFERENCES cms.courses (id) ON DELETE CASCADE,
    subject_id uuid NOT NULL REFERENCES cms.subjects (id) ON DELETE RESTRICT,
    sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    linked_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, subject_id)
);
CREATE INDEX course_subjects_by_subject ON cms.course_subjects (subject_id);

ALTER TABLE cms.subjects ADD COLUMN archived_at timestamptz, ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE cms.chapters ADD COLUMN archived_at timestamptz, ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------------------------
-- Resources and their file versions
-- ---------------------------------------------------------------------------
ALTER TABLE cms.assets DROP CONSTRAINT assets_kind_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_kind_check CHECK (kind IN
    ('STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF', 'PAPER_PDF', 'OTHER_PDF', 'MCQ_PDF', 'MODEL_PDF'));
ALTER TABLE cms.assets DROP CONSTRAINT chapter_asset_needs_chapter;
ALTER TABLE cms.assets ADD CONSTRAINT chapter_asset_needs_chapter
    CHECK (kind NOT IN ('STUDY_PDF', 'MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF') OR chapter_id IS NOT NULL);
ALTER TABLE cms.assets DROP CONSTRAINT assets_state_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_state_check CHECK (state IN ('draft', 'published', 'archived'));
ALTER TABLE cms.assets DROP CONSTRAINT assets_access_policy_check;
ALTER TABLE cms.assets ADD CONSTRAINT assets_access_policy_check
    CHECK (access_policy IN ('private-preview', 'public', 'authenticated-free', 'entitled'));
ALTER TABLE cms.assets ALTER COLUMN access_policy SET DEFAULT 'entitled';   -- D25.2 item 3
ALTER TABLE cms.assets DROP CONSTRAINT approved_publication;
ALTER TABLE cms.assets ADD CONSTRAINT approved_publication CHECK (
    state <> 'published' OR (
        rights_status = 'cleared' AND editorial_approved
        AND nullif(trim(rights_evidence), '') IS NOT NULL AND license_kind IS NOT NULL
        AND access_policy IN ('public', 'authenticated-free', 'entitled')
        AND published_by IS NOT NULL AND published_at IS NOT NULL));
-- 0003 keys (<env>/assets/<asset>.pdf) stay valid; new versions are <env>/assets/<asset>/<object>.pdf.
ALTER TABLE cms.assets DROP CONSTRAINT storage_key_matches_id;
ALTER TABLE cms.assets ADD CONSTRAINT storage_key_matches_id CHECK (
    storage_key = ANY (ARRAY['dev/assets/' || id || '.pdf', 'prod/assets/' || id || '.pdf'])
    OR storage_key ~ ('^(dev|prod)/assets/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'));
ALTER TABLE cms.assets
    ADD COLUMN description        text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
    ADD COLUMN sort_order         integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    ADD COLUMN current_object_id  uuid,
    ADD COLUMN first_published_at timestamptz,
    ADD COLUMN archived_at        timestamptz;

CREATE TABLE cms.asset_objects (
    id              uuid PRIMARY KEY,
    asset_id        uuid NOT NULL REFERENCES cms.assets (id) ON DELETE RESTRICT,
    storage_key     text NOT NULL UNIQUE,
    byte_size       bigint NOT NULL CHECK (byte_size > 0),
    sha256          text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    license_kind    text CHECK (license_kind IN ('owned', 'written-permission', 'public-domain', 'compatible-license')),
    rights_evidence text CHECK (length(rights_evidence) <= 500),
    uploaded_by     uuid NOT NULL,
    uploaded_at     timestamptz NOT NULL DEFAULT now(),
    replaced_at     timestamptz,
    CONSTRAINT object_key_matches_ids CHECK (storage_key = ANY (ARRAY[
        'dev/assets/'  || asset_id || '.pdf', 'prod/assets/' || asset_id || '.pdf',
        'dev/assets/'  || asset_id || '/' || id || '.pdf', 'prod/assets/' || asset_id || '/' || id || '.pdf']))
);
CREATE INDEX asset_objects_by_asset ON cms.asset_objects (asset_id, uploaded_at);

-- Every existing file becomes its asset's first (current) version.
INSERT INTO cms.asset_objects (id, asset_id, storage_key, byte_size, license_kind, rights_evidence, uploaded_by, uploaded_at)
SELECT gen_random_uuid(), a.id, a.storage_key, a.byte_size, a.license_kind, a.rights_evidence, a.created_by, a.created_at
FROM cms.assets a;
UPDATE cms.assets a SET current_object_id = o.id FROM cms.asset_objects o WHERE o.asset_id = a.id;
UPDATE cms.assets a SET first_published_at = coalesce(a.published_at,
    (SELECT min(x.at) FROM cms.audit x WHERE x.action = 'publish' AND x.target = 'asset' AND x.target_id = a.id));
ALTER TABLE cms.assets ALTER COLUMN current_object_id SET NOT NULL;
-- Deferred: a new resource row and its first version are written in one transaction.
ALTER TABLE cms.assets ADD CONSTRAINT assets_current_object_fk FOREIGN KEY (current_object_id)
    REFERENCES cms.asset_objects (id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX assets_by_chapter_order ON cms.assets (chapter_id, sort_order);

ALTER TABLE cms.paper_metadata ALTER COLUMN paper_number DROP NOT NULL;
ALTER TABLE cms.paper_metadata DROP CONSTRAINT paper_has_descriptor;   -- D29: the name alone is enough
ALTER TABLE cms.paper_metadata ADD COLUMN exam_date date;

-- "Ever published" never resets, whatever path publishes (delete-draft rule, D25.1).
CREATE FUNCTION app_private.cms_mark_first_published()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.state = 'published' AND NEW.first_published_at IS NULL THEN
        NEW.first_published_at := now();
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER assets_first_published BEFORE INSERT OR UPDATE OF state ON cms.assets
    FOR EACH ROW EXECUTE FUNCTION app_private.cms_mark_first_published();

-- ---------------------------------------------------------------------------
-- Pricing and access
-- ---------------------------------------------------------------------------
CREATE TABLE cms.price_plans (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id     uuid NOT NULL REFERENCES cms.courses (id) ON DELETE RESTRICT,
    validity_days integer NOT NULL CHECK (validity_days BETWEEN 1 AND 3650),
    price_paise   integer NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000),   -- ₹1 .. ₹1,00,000
    on_sale       boolean NOT NULL DEFAULT false,
    sort_order    integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    version       bigint  NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    archived_at   timestamptz
);
CREATE UNIQUE INDEX price_plans_one_live_per_validity ON cms.price_plans (course_id, validity_days) WHERE archived_at IS NULL;

ALTER TABLE cms.entitlements DROP CONSTRAINT entitlements_source_check;
ALTER TABLE cms.entitlements ADD CONSTRAINT entitlements_source_check CHECK (source IN ('dev-grant', 'owner-grant', 'payment'));
ALTER TABLE cms.entitlements
    ADD COLUMN expires_at    timestamptz,
    ADD COLUMN reason        text CHECK (length(reason) <= 500),
    ADD COLUMN granted_by    uuid,
    ADD COLUMN updated_at    timestamptz,
    ADD COLUMN revoked_by    uuid,
    ADD COLUMN revoke_reason text CHECK (length(revoke_reason) <= 500);

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check
    CHECK (target IN ('course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image'));

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['images', 'course_subjects', 'asset_objects', 'price_plans'] LOOP
        EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON TABLE cms.%I FROM PUBLIC, anonymous, authenticated, psu_worker', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Internal helpers (SECURITY INVOKER; called only from the definer functions below)
-- ---------------------------------------------------------------------------
-- Published, cleared, on a launch access policy, and not under an archived chapter/subject.
CREATE FUNCTION app_private.cms_is_visible(p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM cms.assets a
        LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
        LEFT JOIN cms.subjects su ON su.id = coalesce(a.subject_id, ch.subject_id)
        WHERE a.id = p_asset AND a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
          AND a.access_policy IN ('public', 'authenticated-free', 'entitled')
          AND ch.archived_at IS NULL AND su.archived_at IS NULL)
$$;

-- THE readability rule (p_actor NULL = anonymous). 'entitled' needs an active, unexpired grant
-- for a course that links the resource directly or contains its subject.
CREATE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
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

CREATE FUNCTION app_private.cms_course_json(c cms.courses)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'id', c.id, 'title', c.title, 'description', c.description, 'offeringKind', c.offering_kind,
        'examTag', c.exam_tag, 'status', c.status, 'version', c.version, 'sortOrder', c.sort_order,
        'thumbnailId', c.thumbnail_image_id, 'publishedAt', c.published_at, 'archivedAt', c.archived_at,
        'createdAt', c.created_at)
$$;

CREATE FUNCTION app_private.cms_plan_json(p cms.price_plans)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'courseId', p.course_id, 'validityDays', p.validity_days,
        'pricePaise', p.price_paise, 'onSale', p.on_sale, 'sortOrder', p.sort_order, 'version', p.version,
        'archivedAt', p.archived_at)
$$;

CREATE FUNCTION app_private.cms_admin_course_json(c cms.courses)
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

CREATE FUNCTION app_private.cms_node_json(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE p_kind
        WHEN 'subject' THEN (SELECT jsonb_build_object('id', s.id, 'title', s.title, 'description', s.description,
                                'sortOrder', s.sort_order, 'archivedAt', s.archived_at) FROM cms.subjects s WHERE s.id = p_id)
        WHEN 'chapter' THEN (SELECT jsonb_build_object('id', c.id, 'subjectId', c.subject_id, 'title', c.title,
                                'description', c.description, 'sortOrder', c.sort_order, 'archivedAt', c.archived_at)
                             FROM cms.chapters c WHERE c.id = p_id) END
$$;

CREATE FUNCTION app_private.cms_entitlement_json(e cms.entitlements)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'courseId', e.course_id, 'courseTitle', (SELECT c.title FROM cms.courses c WHERE c.id = e.course_id),
        'source', e.source, 'grantedAt', e.granted_at, 'expiresAt', e.expires_at, 'revokedAt', e.revoked_at,
        'reason', e.reason, 'revokeReason', e.revoke_reason,
        'active', e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))
$$;

-- Owner-side rights re-confirmation for a file (replacement / restore). Raises PSU09.
CREATE FUNCTION app_private.cms_check_rights(p jsonb)
RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF jsonb_typeof(p -> 'attest') IS DISTINCT FROM 'boolean' OR NOT (p ->> 'attest')::boolean THEN
        RAISE EXCEPTION 'ATTEST_REQUIRED' USING ERRCODE = 'PSU09';
    END IF;
    IF coalesce(p ->> 'licenseKind', '') NOT IN ('owned', 'written-permission', 'public-domain', 'compatible-license')
       OR length(trim(coalesce(p ->> 'evidence', ''))) < 12 THEN
        RAISE EXCEPTION 'NOT_APPROVED' USING ERRCODE = 'PSU09';
    END IF;
END;
$$;

-- Owner view of an asset: 0003's shape plus the 0008 fields (the private key only when asked).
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

-- ---------------------------------------------------------------------------
-- 0003 functions kept compatible with the new model
-- ---------------------------------------------------------------------------
-- Legacy upload path: also records the file as the asset's first version.
CREATE OR REPLACE FUNCTION app_private.cms_create_draft(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    oid uuid := gen_random_uuid();
    a cms.assets;
BEGIN
    INSERT INTO cms.assets (id, title, kind, chapter_id, subject_id, exam_tag, version_label,
                            storage_key, byte_size, created_by, current_object_id)
    VALUES ((p ->> 'id')::uuid, trim(p ->> 'title'), p ->> 'kind', (p ->> 'chapterId')::uuid,
            (p ->> 'subjectId')::uuid, coalesce(p ->> 'examTag', ''), coalesce(p ->> 'versionLabel', ''),
            p ->> 'storageKey', (p ->> 'byteSize')::bigint, actor, oid)
    RETURNING * INTO a;
    INSERT INTO cms.asset_objects (id, asset_id, storage_key, byte_size, uploaded_by)
    VALUES (oid, a.id, a.storage_key, a.byte_size, actor);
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

-- Publish: as 0003, and 'public' is now a launch access policy (D25.2 item 3).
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
    IF a.access_policy NOT IN ('public', 'authenticated-free', 'entitled') THEN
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

-- Library listing: visible resources only (hierarchy archive respected), 'public' included.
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

CREATE OR REPLACE FUNCTION app_private.cms_student_asset_key(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
BEGIN
    RETURN (SELECT a.storage_key FROM cms.assets a WHERE a.id = p_id AND app_private.cms_can_read(actor, a.id));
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
    RETURN coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM cms.assets a
                     WHERE a.state = 'published' AND app_private.cms_can_read(actor, a.id)), '[]'::jsonb);
END;
$$;

-- My Courses (0007): active, unexpired grants; each course's readable material, reached by a
-- direct link or through the course's subjects. Same output keys as 0007.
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

-- ---------------------------------------------------------------------------
-- Owner: courses
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_lock_course(p_id uuid, p_version bigint)
RETURNS cms.courses
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE c cms.courses;
BEGIN
    SELECT * INTO c FROM cms.courses WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR c.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN c;
END;
$$;

CREATE FUNCTION app_private.cms_admin_course(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE c cms.courses;
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    SELECT * INTO c FROM cms.courses WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN app_private.cms_admin_course_json(c);
END;
$$;

CREATE FUNCTION app_private.cms_update_course(p_user uuid, p_session uuid, p_nonce uuid,
                                              p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
BEGIN
    UPDATE cms.courses
       SET title         = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           description   = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
           offering_kind = CASE WHEN p ? 'offeringKind' THEN p ->> 'offeringKind' ELSE offering_kind END,
           exam_tag      = CASE WHEN p ? 'examTag' THEN coalesce(trim(p ->> 'examTag'), '') ELSE exam_tag END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO c;
    PERFORM app_private.cms_audit(actor, 'edit', 'course', c.id, jsonb_build_object('title', c.title));
    RETURN app_private.cms_admin_course_json(c);
END;
$$;

CREATE FUNCTION app_private.cms_set_course_status(p_user uuid, p_session uuid, p_nonce uuid,
                                                  p_id uuid, p_version bigint, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('draft', 'published', 'archived') THEN
        RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.courses
       SET status = p_status,
           published_at = CASE WHEN p_status = 'published' THEN now() ELSE published_at END,
           archived_at = CASE WHEN p_status = 'archived' THEN now() END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO c;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'course', c.id, '{}'::jsonb);
    RETURN app_private.cms_admin_course_json(c);
END;
$$;

-- The Worker has already validated the image bytes (signature, type, size) and stored the object
-- under the key generated from imageId; this records it and points the course at it. Old images
-- are kept (their URL stops being served once they are no longer a published course's thumbnail).
CREATE FUNCTION app_private.cms_set_course_thumbnail(p_user uuid, p_session uuid, p_nonce uuid,
                                                     p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
    img uuid := (p ->> 'imageId')::uuid;
BEGIN
    INSERT INTO cms.images (id, storage_key, content_type, byte_size, uploaded_by)
    VALUES (img, p ->> 'storageKey', p ->> 'contentType', (p ->> 'byteSize')::bigint, actor);
    UPDATE cms.courses SET thumbnail_image_id = img, version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO c;
    PERFORM app_private.cms_audit(actor, 'thumbnail', 'course', c.id, jsonb_build_object('image', img));
    RETURN app_private.cms_admin_course_json(c);
END;
$$;

CREATE FUNCTION app_private.cms_link_subject(p_user uuid, p_session uuid, p_nonce uuid, p_course uuid, p_subject uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    PERFORM 1 FROM cms.courses WHERE id = p_course FOR UPDATE;   -- serialise order numbers per course
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM cms.subjects WHERE id = p_subject) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.course_subjects (course_id, subject_id, sort_order)
    VALUES (p_course, p_subject, (SELECT coalesce(max(sort_order) + 1, 0) FROM cms.course_subjects WHERE course_id = p_course))
    ON CONFLICT DO NOTHING;
    PERFORM app_private.cms_audit(actor, 'link_subject', 'course', p_course, jsonb_build_object('subject', p_subject));
    RETURN jsonb_build_object('courseId', p_course, 'subjectId', p_subject);
END;
$$;

CREATE FUNCTION app_private.cms_unlink_subject(p_user uuid, p_session uuid, p_nonce uuid, p_course uuid, p_subject uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    DELETE FROM cms.course_subjects WHERE course_id = p_course AND subject_id = p_subject;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, 'unlink_subject', 'course', p_course, jsonb_build_object('subject', p_subject));
    RETURN jsonb_build_object('courseId', p_course, 'subjectId', p_subject, 'unlinked', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: subjects and chapters
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_update_node(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_kind = 'subject' THEN
        UPDATE cms.subjects
           SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
               description = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
               updated_at = now()
         WHERE id = p_id;
    ELSIF p_kind = 'chapter' THEN
        UPDATE cms.chapters
           SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
               description = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
               updated_at = now()
         WHERE id = p_id;
    ELSE
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, 'edit', p_kind, p_id, '{}'::jsonb);
    RETURN app_private.cms_node_json(p_kind, p_id);
END;
$$;

CREATE FUNCTION app_private.cms_set_node_archived(p_user uuid, p_session uuid, p_nonce uuid,
                                                  p_kind text, p_id uuid, p_archived boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_kind = 'subject' THEN
        UPDATE cms.subjects SET archived_at = CASE WHEN p_archived THEN now() END, updated_at = now() WHERE id = p_id;
    ELSIF p_kind = 'chapter' THEN
        UPDATE cms.chapters SET archived_at = CASE WHEN p_archived THEN now() END, updated_at = now() WHERE id = p_id;
    ELSE
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_archived THEN 'archive' ELSE 'unarchive' END, p_kind, p_id, '{}'::jsonb);
    RETURN app_private.cms_node_json(p_kind, p_id);
END;
$$;

-- Permanent deletion only for a node nothing refers to; otherwise archive (D25.1).
CREATE FUNCTION app_private.cms_delete_node(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid)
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

-- Reorder: p_ids must be exactly the current (non-archived) children, each once.
CREATE FUNCTION app_private.cms_reorder(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_parent uuid, p_ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    wanted uuid[];
    current_ids uuid[];
BEGIN
    IF jsonb_typeof(p_ids) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'INVALID_ORDER' USING ERRCODE = 'PSU09';
    END IF;
    SELECT coalesce(array_agg(x::uuid ORDER BY x::uuid), '{}') INTO wanted FROM jsonb_array_elements_text(p_ids) x;
    IF p_kind = 'courses' THEN
        SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO current_ids
        FROM (SELECT id FROM cms.courses WHERE status <> 'archived' FOR UPDATE) s;
    ELSIF p_kind = 'course-subjects' THEN
        SELECT coalesce(array_agg(subject_id ORDER BY subject_id), '{}') INTO current_ids
        FROM (SELECT subject_id FROM cms.course_subjects WHERE course_id = p_parent FOR UPDATE) s;
    ELSIF p_kind = 'chapters' THEN
        SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO current_ids
        FROM (SELECT id FROM cms.chapters WHERE subject_id = p_parent AND archived_at IS NULL FOR UPDATE) s;
    ELSIF p_kind = 'resources' THEN
        SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO current_ids
        FROM (SELECT id FROM cms.assets WHERE chapter_id = p_parent AND state <> 'archived' FOR UPDATE) s;
    ELSE
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    IF wanted IS DISTINCT FROM current_ids THEN   -- also catches duplicates (sorted arrays differ)
        RAISE EXCEPTION 'INVALID_ORDER' USING ERRCODE = 'PSU09';
    END IF;
    IF p_kind = 'courses' THEN
        UPDATE cms.courses t SET sort_order = o.n - 1 FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY o(id, n) WHERE t.id = o.id::uuid;
    ELSIF p_kind = 'course-subjects' THEN
        UPDATE cms.course_subjects t SET sort_order = o.n - 1 FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY o(id, n)
         WHERE t.course_id = p_parent AND t.subject_id = o.id::uuid;
    ELSIF p_kind = 'chapters' THEN
        UPDATE cms.chapters t SET sort_order = o.n - 1 FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY o(id, n) WHERE t.id = o.id::uuid;
    ELSE
        UPDATE cms.assets t SET sort_order = o.n - 1 FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY o(id, n) WHERE t.id = o.id::uuid;
    END IF;
    PERFORM app_private.cms_audit(actor, 'reorder:' || p_kind,
        CASE p_kind WHEN 'chapters' THEN 'subject' WHEN 'resources' THEN 'chapter' ELSE 'course' END,
        coalesce(p_parent, '00000000-0000-0000-0000-000000000000'::uuid), jsonb_build_object('ids', p_ids));
    RETURN jsonb_build_object('kind', p_kind, 'parentId', p_parent, 'ids', p_ids);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: resources and file versions
-- ---------------------------------------------------------------------------
-- The Worker has already validated the PDF and stored it at <env>/assets/<id>/<objectId>.pdf.
CREATE FUNCTION app_private.cms_create_resource(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    aid uuid := (p ->> 'id')::uuid;
    oid uuid := (p ->> 'objectId')::uuid;
    chapter uuid := (p ->> 'chapterId')::uuid;
    a cms.assets;
BEGIN
    IF chapter IS NOT NULL THEN
        PERFORM 1 FROM cms.chapters WHERE id = chapter FOR UPDATE;   -- serialise order numbers per chapter
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
    END IF;
    INSERT INTO cms.assets (id, title, kind, description, chapter_id, subject_id, exam_tag, storage_key, byte_size,
                            created_by, access_policy, current_object_id, sort_order)
    VALUES (aid, trim(p ->> 'title'), p ->> 'kind', coalesce(p ->> 'description', ''), chapter,
            (p ->> 'subjectId')::uuid, coalesce(p ->> 'examTag', ''), p ->> 'storageKey', (p ->> 'byteSize')::bigint,
            actor, coalesce(p ->> 'accessPolicy', 'entitled'), oid,
            (SELECT coalesce(max(sort_order) + 1, 0) FROM cms.assets
              WHERE chapter_id IS NOT DISTINCT FROM chapter AND kind = CASE WHEN chapter IS NULL THEN p ->> 'kind' ELSE kind END))
    RETURNING * INTO a;
    INSERT INTO cms.asset_objects (id, asset_id, storage_key, byte_size, sha256, uploaded_by)
    VALUES (oid, aid, a.storage_key, a.byte_size, p ->> 'sha256', actor);
    IF a.kind = 'PAPER_PDF' THEN
        INSERT INTO cms.paper_metadata (asset_id, paper_number, company, role_or_exam, exam_year, exam_date)
        VALUES (aid, (p -> 'paper' ->> 'paperNumber')::integer, coalesce(p -> 'paper' ->> 'company', ''),
                coalesce(p -> 'paper' ->> 'roleOrExam', ''), (p -> 'paper' ->> 'year')::integer,
                (p -> 'paper' ->> 'examDate')::date);
    END IF;
    PERFORM app_private.cms_audit(actor, 'upload', 'asset', aid,
                                  jsonb_build_object('title', a.title, 'kind', a.kind, 'bytes', a.byte_size, 'object', oid));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- Metadata edit in any non-archived state. It does not touch the file or its rights record:
-- those change only with a replacement (which requires re-confirmation).
CREATE FUNCTION app_private.cms_update_resource(p_user uuid, p_session uuid, p_nonce uuid,
                                                p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
    old_access text := a.access_policy;
BEGIN
    IF a.state = 'archived' THEN
        RAISE EXCEPTION 'ARCHIVED' USING ERRCODE = 'PSU09';
    END IF;
    IF a.state = 'published' AND p ->> 'accessPolicy' = 'private-preview' THEN
        RAISE EXCEPTION 'ACCESS_POLICY_PENDING' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.assets
       SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           description = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
           access_policy = CASE WHEN p ? 'accessPolicy' THEN p ->> 'accessPolicy' ELSE access_policy END,
           chapter_id = CASE WHEN p ? 'chapterId' THEN (p ->> 'chapterId')::uuid ELSE chapter_id END,
           subject_id = CASE WHEN p ? 'subjectId' THEN (p ->> 'subjectId')::uuid ELSE subject_id END,
           exam_tag = CASE WHEN p ? 'examTag' THEN coalesce(p ->> 'examTag', '') ELSE exam_tag END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    IF a.kind = 'PAPER_PDF' AND jsonb_typeof(p -> 'paper') = 'object' THEN
        INSERT INTO cms.paper_metadata (asset_id, paper_number, company, role_or_exam, exam_year, exam_date)
        VALUES (a.id, (p -> 'paper' ->> 'paperNumber')::integer, coalesce(p -> 'paper' ->> 'company', ''),
                coalesce(p -> 'paper' ->> 'roleOrExam', ''), (p -> 'paper' ->> 'year')::integer,
                (p -> 'paper' ->> 'examDate')::date)
        ON CONFLICT (asset_id) DO UPDATE
           SET paper_number = EXCLUDED.paper_number, company = EXCLUDED.company, role_or_exam = EXCLUDED.role_or_exam,
               exam_year = EXCLUDED.exam_year, exam_date = EXCLUDED.exam_date;
    END IF;
    PERFORM app_private.cms_audit(actor, 'edit', 'asset', a.id, jsonb_build_object(
        'title', a.title, 'access_from', old_access, 'access_to', a.access_policy));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- Atomic switch to an already-stored, validated replacement (D25.2 item 1). The row lock and
-- version check come first, so a concurrent or stale replacement writes nothing.
CREATE FUNCTION app_private.cms_replace_file(p_user uuid, p_session uuid, p_nonce uuid,
                                             p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
    oid uuid := (p ->> 'objectId')::uuid;
    previous uuid := a.current_object_id;
BEGIN
    IF a.state = 'archived' THEN
        RAISE EXCEPTION 'ARCHIVED' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_check_rights(p);
    INSERT INTO cms.asset_objects (id, asset_id, storage_key, byte_size, sha256, license_kind, rights_evidence, uploaded_by)
    VALUES (oid, a.id, p ->> 'storageKey', (p ->> 'byteSize')::bigint, p ->> 'sha256',
            p ->> 'licenseKind', trim(p ->> 'evidence'), actor);
    UPDATE cms.asset_objects SET replaced_at = now() WHERE id = previous;
    UPDATE cms.assets
       SET storage_key = p ->> 'storageKey', current_object_id = oid, byte_size = (p ->> 'byteSize')::bigint,
           license_kind = p ->> 'licenseKind', rights_evidence = trim(p ->> 'evidence'),
           rights_status = 'cleared', editorial_approved = true,
           version = version + 1, updated_at = now()
     WHERE id = a.id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'replace_file', 'asset', a.id,
                                  jsonb_build_object('from', previous, 'to', oid, 'state', a.state));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

CREATE FUNCTION app_private.cms_restore_object(p_user uuid, p_session uuid, p_nonce uuid,
                                               p_id uuid, p_version bigint, p_object uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
    o cms.asset_objects;
    previous uuid := a.current_object_id;
BEGIN
    IF a.state = 'archived' THEN
        RAISE EXCEPTION 'ARCHIVED' USING ERRCODE = 'PSU09';
    END IF;
    SELECT * INTO o FROM cms.asset_objects WHERE id = p_object AND asset_id = a.id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF o.id = previous THEN
        RAISE EXCEPTION 'ALREADY_CURRENT' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_check_rights(p);
    UPDATE cms.asset_objects SET replaced_at = now() WHERE id = previous;
    UPDATE cms.asset_objects SET replaced_at = NULL WHERE id = o.id;
    UPDATE cms.assets
       SET storage_key = o.storage_key, current_object_id = o.id, byte_size = o.byte_size,
           license_kind = p ->> 'licenseKind', rights_evidence = trim(p ->> 'evidence'),
           rights_status = 'cleared', editorial_approved = true,
           version = version + 1, updated_at = now()
     WHERE id = a.id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'restore_file', 'asset', a.id, jsonb_build_object('from', previous, 'to', o.id));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- File versions of a resource (no storage keys: the owner previews through the Worker).
CREATE FUNCTION app_private.cms_asset_objects(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', o.id, 'byteSize', o.byte_size, 'sha256', o.sha256,
                         'licenseKind', o.license_kind, 'uploadedAt', o.uploaded_at, 'replacedAt', o.replaced_at,
                         'current', o.id = a.current_object_id) ORDER BY o.uploaded_at, o.id)
        FROM cms.asset_objects o JOIN cms.assets a ON a.id = o.asset_id
        WHERE o.asset_id = p_id), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_set_asset_archived(p_user uuid, p_session uuid, p_nonce uuid,
                                                   p_id uuid, p_version bigint, p_archived boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
BEGIN
    IF p_archived AND a.state = 'archived' OR NOT p_archived AND a.state <> 'archived' THEN
        RAISE EXCEPTION 'NO_CHANGE' USING ERRCODE = 'PSU09';
    END IF;
    -- Archiving hides at once; restoring brings the item back unpublished.
    UPDATE cms.assets
       SET state = CASE WHEN p_archived THEN 'archived' ELSE 'draft' END,
           published_by = NULL, published_at = NULL,
           archived_at = CASE WHEN p_archived THEN now() END,
           version = version + 1, updated_at = now()
     WHERE id = a.id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_archived THEN 'archive' ELSE 'unarchive' END, 'asset', a.id, '{}'::jsonb);
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- Permanent deletion of a never-published, unlinked resource. Returns the private object keys,
-- which the Worker deletes from R2 after this commits (the rows are gone first, so no student
-- path can resolve a key being deleted).
CREATE FUNCTION app_private.cms_delete_asset(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
    keys jsonb;
BEGIN
    IF a.first_published_at IS NOT NULL THEN
        RAISE EXCEPTION 'EVER_PUBLISHED' USING ERRCODE = 'PSU09';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.course_assets WHERE asset_id = a.id) THEN
        RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
    END IF;
    SELECT jsonb_agg(storage_key ORDER BY uploaded_at) INTO keys FROM cms.asset_objects WHERE asset_id = a.id;
    DELETE FROM cms.asset_objects WHERE asset_id = a.id;
    DELETE FROM cms.assets WHERE id = a.id;          -- paper_metadata cascades
    PERFORM app_private.cms_audit(actor, 'delete', 'asset', a.id, jsonb_build_object('title', a.title, 'objects', keys));
    RETURN jsonb_build_object('deleted', true, 'storageKeys', keys);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: price plans (REQ-CMS-07). Orders (0010) copy the amount; editing a plan never
-- changes an existing order.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_create_plan(p_user uuid, p_session uuid, p_nonce uuid, p_course uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.price_plans;
BEGIN
    PERFORM 1 FROM cms.courses WHERE id = p_course FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.price_plans (course_id, validity_days, price_paise, on_sale, sort_order, created_by)
    VALUES (p_course, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer,
            coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.price_plans WHERE course_id = p_course), actor)
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'create', 'plan', pl.id, jsonb_build_object(
        'course', p_course, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale));
    RETURN app_private.cms_plan_json(pl);
END;
$$;

CREATE FUNCTION app_private.cms_lock_plan(p_id uuid, p_version bigint)
RETURNS cms.price_plans
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE pl cms.price_plans;
BEGIN
    SELECT * INTO pl FROM cms.price_plans WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR pl.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN pl;
END;
$$;

CREATE FUNCTION app_private.cms_update_plan(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.price_plans := app_private.cms_lock_plan(p_id, p_version);
    before jsonb := app_private.cms_plan_json(pl);
BEGIN
    UPDATE cms.price_plans
       SET validity_days = CASE WHEN p ? 'validityDays' THEN (p ->> 'validityDays')::integer ELSE validity_days END,
           price_paise = CASE WHEN p ? 'pricePaise' THEN (p ->> 'pricePaise')::integer ELSE price_paise END,
           on_sale = CASE WHEN p ? 'onSale' THEN (p ->> 'onSale')::boolean ELSE on_sale END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'edit', 'plan', pl.id,
                                  jsonb_build_object('before', before, 'after', app_private.cms_plan_json(pl)));
    RETURN app_private.cms_plan_json(pl);
END;
$$;

CREATE FUNCTION app_private.cms_set_plan_archived(p_user uuid, p_session uuid, p_nonce uuid,
                                                  p_id uuid, p_version bigint, p_archived boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.price_plans := app_private.cms_lock_plan(p_id, p_version);
BEGIN
    UPDATE cms.price_plans
       SET archived_at = CASE WHEN p_archived THEN now() END, on_sale = on_sale AND NOT p_archived,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_archived THEN 'archive' ELSE 'unarchive' END, 'plan', pl.id, '{}'::jsonb);
    RETURN app_private.cms_plan_json(pl);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: students and access (REQ-CMS-08)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_student_search(p_user uuid, p_session uuid, p_nonce uuid, p_query text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    q text := trim(coalesce(p_query, ''));
    pattern text;
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    IF length(q) < 2 OR length(q) > 254 THEN
        RAISE EXCEPTION 'QUERY_TOO_SHORT' USING ERRCODE = 'PSU09';
    END IF;
    pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name,
                         'emailVerified', u."emailVerified", 'createdAt', u."createdAt") ORDER BY u.email)
        FROM (SELECT * FROM neon_auth."user" WHERE email ILIKE pattern OR name ILIKE pattern
              ORDER BY email LIMIT 25) u), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_student_access(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE u neon_auth."user";
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    SELECT * INTO u FROM neon_auth."user" WHERE id = p_student;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN jsonb_build_object(
        'user', jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'emailVerified', u."emailVerified"),
        'courses', coalesce((SELECT jsonb_agg(app_private.cms_entitlement_json(e) ORDER BY e.granted_at DESC)
                             FROM cms.entitlements e WHERE e.user_id = p_student), '[]'::jsonb));
END;
$$;

CREATE FUNCTION app_private.cms_check_access_change(p_expires timestamptz, p_reason text)
RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF length(trim(coalesce(p_reason, ''))) < 3 OR length(p_reason) > 500 THEN
        RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = 'PSU09';
    END IF;
    IF p_expires IS NOT NULL AND p_expires <= now() THEN
        RAISE EXCEPTION 'INVALID_EXPIRY' USING ERRCODE = 'PSU09';
    END IF;
END;
$$;

-- Manual grant (source owner-grant, never a payment). NULL expiry = no end date.
CREATE FUNCTION app_private.cms_grant_access(p_user uuid, p_session uuid, p_nonce uuid,
                                             p_student uuid, p_course uuid, p_expires timestamptz, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    before cms.entitlements;
    e cms.entitlements;
BEGIN
    PERFORM app_private.cms_check_access_change(p_expires, p_reason);
    IF NOT EXISTS (SELECT 1 FROM neon_auth."user" WHERE id = p_student)
       OR NOT EXISTS (SELECT 1 FROM cms.courses WHERE id = p_course) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    SELECT * INTO before FROM cms.entitlements WHERE user_id = p_student AND course_id = p_course FOR UPDATE;
    INSERT INTO cms.entitlements (user_id, course_id, source, granted_at, expires_at, reason, granted_by, updated_at)
    VALUES (p_student, p_course, 'owner-grant', now(), p_expires, trim(p_reason), actor, now())
    ON CONFLICT (user_id, course_id) DO UPDATE
       SET source = 'owner-grant', granted_at = now(), expires_at = EXCLUDED.expires_at, reason = EXCLUDED.reason,
           granted_by = EXCLUDED.granted_by, updated_at = now(), revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL
    RETURNING * INTO e;
    PERFORM app_private.cms_audit(actor, 'grant', 'entitlement', p_course, jsonb_build_object(
        'student', p_student, 'expires', p_expires, 'reason', trim(p_reason),
        'previous', CASE WHEN before.user_id IS NULL THEN NULL ELSE app_private.cms_entitlement_json(before) END));
    RETURN app_private.cms_entitlement_json(e);
END;
$$;

CREATE FUNCTION app_private.cms_adjust_access(p_user uuid, p_session uuid, p_nonce uuid,
                                              p_student uuid, p_course uuid, p_expires timestamptz, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    e cms.entitlements;
    old_expiry timestamptz;
BEGIN
    PERFORM app_private.cms_check_access_change(p_expires, p_reason);
    SELECT * INTO e FROM cms.entitlements WHERE user_id = p_student AND course_id = p_course FOR UPDATE;
    IF NOT FOUND OR e.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    old_expiry := e.expires_at;
    UPDATE cms.entitlements SET expires_at = p_expires, updated_at = now()
     WHERE user_id = p_student AND course_id = p_course
    RETURNING * INTO e;
    PERFORM app_private.cms_audit(actor, 'adjust', 'entitlement', p_course, jsonb_build_object(
        'student', p_student, 'from', old_expiry, 'to', p_expires, 'reason', trim(p_reason), 'source', e.source));
    RETURN app_private.cms_entitlement_json(e);
END;
$$;

CREATE FUNCTION app_private.cms_revoke_access(p_user uuid, p_session uuid, p_nonce uuid,
                                              p_student uuid, p_course uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    e cms.entitlements;
BEGIN
    PERFORM app_private.cms_check_access_change(NULL, p_reason);
    UPDATE cms.entitlements
       SET revoked_at = now(), revoked_by = actor, revoke_reason = trim(p_reason), updated_at = now()
     WHERE user_id = p_student AND course_id = p_course AND revoked_at IS NULL
    RETURNING * INTO e;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, 'revoke', 'entitlement', p_course, jsonb_build_object(
        'student', p_student, 'reason', trim(p_reason), 'source', e.source));
    RETURN app_private.cms_entitlement_json(e);
END;
$$;

-- ---------------------------------------------------------------------------
-- Public reads (no session): catalogue (D22.1), thumbnails, Public-policy PDFs
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_public_catalog()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('courses', coalesce(jsonb_agg(entry ORDER BY sort_order, created_at), '[]'::jsonb))
    FROM (
        SELECT c.sort_order, c.created_at, jsonb_build_object(
            'id', c.id, 'title', c.title, 'description', c.description, 'offeringKind', c.offering_kind,
            'examTag', c.exam_tag, 'thumbnailId', c.thumbnail_image_id,
            'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                        'pricePaise', p.price_paise) ORDER BY p.validity_days)
                               FROM cms.price_plans p WHERE p.course_id = c.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
            'subjects', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'description', s.description,
                    'chapters', coalesce((
                        SELECT jsonb_agg(jsonb_build_object('id', ch.id, 'title', ch.title,
                            'resources', (SELECT count(*) FROM cms.assets a
                                          WHERE a.chapter_id = ch.id AND app_private.cms_is_visible(a.id)))
                            ORDER BY ch.sort_order, ch.created_at)
                        FROM cms.chapters ch WHERE ch.subject_id = s.id AND ch.archived_at IS NULL), '[]'::jsonb))
                    ORDER BY cs.sort_order, cs.linked_at)
                FROM cms.course_subjects cs JOIN cms.subjects s ON s.id = cs.subject_id
                WHERE cs.course_id = c.id AND s.archived_at IS NULL), '[]'::jsonb),
            'counts', (
                SELECT jsonb_build_object(
                    'subjects', count(DISTINCT s.id),
                    'chapters', count(DISTINCT ch.id))
                FROM cms.course_subjects cs JOIN cms.subjects s ON s.id = cs.subject_id AND s.archived_at IS NULL
                LEFT JOIN cms.chapters ch ON ch.subject_id = s.id AND ch.archived_at IS NULL
                WHERE cs.course_id = c.id) || jsonb_build_object('resources', (
                SELECT count(*) FROM cms.assets a LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
                WHERE app_private.cms_is_visible(a.id)
                  AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = c.id AND l.asset_id = a.id)
                       OR EXISTS (SELECT 1 FROM cms.course_subjects cs WHERE cs.course_id = c.id
                                    AND cs.subject_id = coalesce(a.subject_id, ch.subject_id)))))
        ) AS entry
        FROM cms.courses c WHERE c.status = 'published'
    ) x
$$;

-- Storage key + type of a thumbnail, only while it is the current thumbnail of a published course.
CREATE FUNCTION app_private.cms_public_image(p_image uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('storageKey', i.storage_key, 'contentType', i.content_type)
    FROM cms.images i
    WHERE i.id = p_image
      AND EXISTS (SELECT 1 FROM cms.courses c WHERE c.thumbnail_image_id = i.id AND c.status = 'published')
$$;

-- Signed-out open: {storageKey} when anyone may read it (Public policy); otherwise storageKey NULL
-- and `visible` says whether it is a published item that needs sign-in/access (→ 401) or not
-- published at all / archived / unknown (→ 404). Published ids are public catalogue data already.
CREATE FUNCTION app_private.cms_public_asset_key(p_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'storageKey', (SELECT a.storage_key FROM cms.assets a WHERE a.id = p_id AND app_private.cms_can_read(NULL, a.id)),
        'visible', app_private.cms_is_visible(p_id))
$$;

-- ---------------------------------------------------------------------------
-- Privileges: helpers callable by nobody but the owner; operations by psu_worker only.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
    app_private.cms_mark_first_published(),
    app_private.cms_is_visible(uuid),
    app_private.cms_can_read(uuid, uuid),
    app_private.cms_course_json(cms.courses),
    app_private.cms_plan_json(cms.price_plans),
    app_private.cms_admin_course_json(cms.courses),
    app_private.cms_node_json(text, uuid),
    app_private.cms_entitlement_json(cms.entitlements),
    app_private.cms_check_rights(jsonb),
    app_private.cms_check_access_change(timestamptz, text),
    app_private.cms_lock_course(uuid, bigint),
    app_private.cms_lock_plan(uuid, bigint),
    app_private.cms_admin_course(uuid, uuid, uuid, uuid),
    app_private.cms_update_course(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_course_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_course_thumbnail(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_link_subject(uuid, uuid, uuid, uuid, uuid),
    app_private.cms_unlink_subject(uuid, uuid, uuid, uuid, uuid),
    app_private.cms_update_node(uuid, uuid, uuid, text, uuid, jsonb),
    app_private.cms_set_node_archived(uuid, uuid, uuid, text, uuid, boolean),
    app_private.cms_delete_node(uuid, uuid, uuid, text, uuid),
    app_private.cms_reorder(uuid, uuid, uuid, text, uuid, jsonb),
    app_private.cms_create_resource(uuid, uuid, uuid, jsonb),
    app_private.cms_update_resource(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_replace_file(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_restore_object(uuid, uuid, uuid, uuid, bigint, uuid, jsonb),
    app_private.cms_asset_objects(uuid, uuid, uuid, uuid),
    app_private.cms_set_asset_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_delete_asset(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_create_plan(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_update_plan(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_plan_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_student_search(uuid, uuid, uuid, text),
    app_private.cms_student_access(uuid, uuid, uuid, uuid),
    app_private.cms_grant_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_adjust_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_revoke_access(uuid, uuid, uuid, uuid, uuid, text),
    app_private.cms_public_catalog(),
    app_private.cms_public_image(uuid),
    app_private.cms_public_asset_key(uuid)
FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.cms_admin_course(uuid, uuid, uuid, uuid),
    app_private.cms_update_course(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_course_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_course_thumbnail(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_link_subject(uuid, uuid, uuid, uuid, uuid),
    app_private.cms_unlink_subject(uuid, uuid, uuid, uuid, uuid),
    app_private.cms_update_node(uuid, uuid, uuid, text, uuid, jsonb),
    app_private.cms_set_node_archived(uuid, uuid, uuid, text, uuid, boolean),
    app_private.cms_delete_node(uuid, uuid, uuid, text, uuid),
    app_private.cms_reorder(uuid, uuid, uuid, text, uuid, jsonb),
    app_private.cms_create_resource(uuid, uuid, uuid, jsonb),
    app_private.cms_update_resource(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_replace_file(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_restore_object(uuid, uuid, uuid, uuid, bigint, uuid, jsonb),
    app_private.cms_asset_objects(uuid, uuid, uuid, uuid),
    app_private.cms_set_asset_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_delete_asset(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_create_plan(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_update_plan(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_plan_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_student_search(uuid, uuid, uuid, text),
    app_private.cms_student_access(uuid, uuid, uuid, uuid),
    app_private.cms_grant_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_adjust_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_revoke_access(uuid, uuid, uuid, uuid, uuid, text),
    app_private.cms_public_catalog(),
    app_private.cms_public_image(uuid),
    app_private.cms_public_asset_key(uuid)
TO psu_worker;

COMMIT;
