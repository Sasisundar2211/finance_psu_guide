-- 0003 — owner content manager (CMS): courses, subjects, chapters, private PDF assets
--
-- Development slice for Neon branch `phase9-development` ONLY (scripts/neon_dev.py).
-- Adapted from the supplied review-only draft (finance_psu_cms_starter/sql/
-- 0003_content_cms_REVIEW_ONLY.sql) to the real 0001/0002 conventions:
--   * identities are neon_auth."user".id (uuid); owners are provisioned by an
--     explicit operator step (neon_dev.py grant-owner), never by email match or a
--     browser-supplied role;
--   * tables live in the non-exposed schema `cms`: RLS on, no policies, no grants —
--     the Data API and browsers cannot read or write them at all;
--   * every operation is an app_private SECURITY DEFINER function with a pinned
--     search_path, EXECUTE granted to psu_worker only. Each one re-validates, in its
--     own transaction, that (user, session, nonce) is the user's CURRENT claimed
--     session (0001 profiles, D20/D31.2) — and owner membership for owner actions —
--     so a leaked psu_worker credential alone cannot change or read content;
--   * state changes lock the row first (FOR UPDATE), then compare the version,
--     then re-check every publication predicate (same discipline as D11.2);
--   * no file bytes in Postgres (D22): only the private R2 object key, which must be
--     `<dev|prod>/assets/<this row's id>.pdf`.
-- Deliberately NOT here (not approved yet): products, prices, payments (9G, CL-10).
-- Course entitlements exist so `entitled` access can be enforced and tested; in
-- development they are granted only by the operator (neon_dev.py grant-entitlement).
--
-- Error contract (mapped to HTTP by lib/cms/neon-adapters.js):
--   28000 not_authenticated · PSU01 session_conflict · 42501 owner_required ·
--   PSU04 not_found · PSU09 <CODE> (conflict / not draft / not approved).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.claim_session(uuid, uuid, text)') IS NULL
       OR to_regprocedure('app_private.request_uid()') IS NULL
       OR to_regclass('public.profiles') IS NULL THEN
        RAISE EXCEPTION 'migrations 0001/0002 not found; apply them first';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker') THEN
        RAISE EXCEPTION 'role psu_worker missing';
    END IF;
END $$;

CREATE SCHEMA cms;
REVOKE ALL ON SCHEMA cms FROM PUBLIC;

-- Content owners (the client). Granted only by the operator tool, never by the app.
CREATE TABLE cms.owners (
    user_id    uuid PRIMARY KEY REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    granted_at timestamptz NOT NULL DEFAULT now(),
    granted_by text NOT NULL CHECK (length(trim(granted_by)) BETWEEN 1 AND 200)
);

CREATE TABLE cms.courses (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title         text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    description   text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
    offering_kind text NOT NULL CHECK (offering_kind IN ('generic', 'exam-specific')),
    exam_tag      text NOT NULL DEFAULT '' CHECK (length(exam_tag) <= 140),
    status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT exam_specific_has_tag CHECK (offering_kind <> 'exam-specific' OR trim(exam_tag) <> '')
);

CREATE TABLE cms.subjects (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title       text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
    sort_order  integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_by  uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cms.chapters (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id  uuid NOT NULL REFERENCES cms.subjects (id) ON DELETE RESTRICT,
    title       text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
    sort_order  integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_by  uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chapters_by_subject ON cms.chapters (subject_id, sort_order);

CREATE TABLE cms.assets (
    id                 uuid PRIMARY KEY,
    title              text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    kind               text NOT NULL CHECK (kind IN ('MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF', 'PAPER_PDF', 'MODEL_PDF')),
    chapter_id         uuid REFERENCES cms.chapters (id) ON DELETE RESTRICT,
    subject_id         uuid REFERENCES cms.subjects (id) ON DELETE RESTRICT,
    exam_tag           text NOT NULL DEFAULT '' CHECK (length(exam_tag) <= 140),
    version_label      text NOT NULL DEFAULT '' CHECK (length(version_label) <= 60),
    storage_key        text NOT NULL UNIQUE,
    byte_size          bigint NOT NULL CHECK (byte_size > 0),
    state              text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published')),
    rights_status      text NOT NULL DEFAULT 'pending' CHECK (rights_status IN ('pending', 'cleared', 'rejected')),
    license_kind       text CHECK (license_kind IN ('owned', 'written-permission', 'public-domain', 'compatible-license')),
    rights_evidence    text CHECK (length(rights_evidence) <= 500),
    editorial_approved boolean NOT NULL DEFAULT false,
    access_policy      text NOT NULL DEFAULT 'private-preview'
                       CHECK (access_policy IN ('private-preview', 'authenticated-free', 'entitled')),
    version            bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by         uuid NOT NULL,
    published_by       uuid,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    published_at       timestamptz,
    -- The private object key is generated from the row id, never from user input.
    CONSTRAINT storage_key_matches_id CHECK (storage_key = ANY (ARRAY['dev/assets/' || id || '.pdf', 'prod/assets/' || id || '.pdf'])),
    CONSTRAINT chapter_asset_needs_chapter
        CHECK (kind NOT IN ('MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF') OR chapter_id IS NOT NULL),
    CONSTRAINT model_asset_has_scope CHECK (kind <> 'MODEL_PDF' OR subject_id IS NOT NULL OR trim(exam_tag) <> ''),
    -- Last line of defence: a published row is always cleared, reviewed and on an
    -- approved access policy, whatever code path wrote it.
    CONSTRAINT approved_publication CHECK (
        state <> 'published' OR (
            rights_status = 'cleared' AND editorial_approved
            AND nullif(trim(rights_evidence), '') IS NOT NULL AND license_kind IS NOT NULL
            AND access_policy IN ('authenticated-free', 'entitled')
            AND published_by IS NOT NULL AND published_at IS NOT NULL))
);
CREATE INDEX assets_published ON cms.assets (kind, created_at DESC) WHERE state = 'published';
CREATE INDEX assets_by_chapter ON cms.assets (chapter_id, kind);

CREATE TABLE cms.paper_metadata (
    asset_id     uuid PRIMARY KEY REFERENCES cms.assets (id) ON DELETE CASCADE,
    paper_number integer NOT NULL CHECK (paper_number > 0),
    company      text NOT NULL DEFAULT '' CHECK (length(company) <= 140),
    role_or_exam text NOT NULL DEFAULT '' CHECK (length(role_or_exam) <= 140),
    exam_year    integer CHECK (exam_year BETWEEN 1950 AND 2100),
    CONSTRAINT paper_has_descriptor CHECK (trim(company) <> '' OR trim(role_or_exam) <> '')
);

-- One stored PDF reused by several offerings (CL-09): links, not copies.
CREATE TABLE cms.course_assets (
    course_id uuid NOT NULL REFERENCES cms.courses (id) ON DELETE CASCADE,
    asset_id  uuid NOT NULL REFERENCES cms.assets (id) ON DELETE RESTRICT,
    linked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, asset_id)
);
CREATE INDEX course_assets_by_asset ON cms.course_assets (asset_id);

-- Course-level access for `entitled` assets. Development: operator grants only.
-- Payments (9G) will add `payment` grants through the verified webhook only.
CREATE TABLE cms.entitlements (
    user_id    uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    course_id  uuid NOT NULL REFERENCES cms.courses (id) ON DELETE RESTRICT,
    source     text NOT NULL CHECK (source IN ('dev-grant')),
    granted_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    PRIMARY KEY (user_id, course_id)
);

CREATE TABLE cms.audit (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor     uuid NOT NULL,                 -- no FK: the record outlives the account
    action    text NOT NULL,
    target    text NOT NULL CHECK (target IN ('course', 'subject', 'chapter', 'asset')),
    target_id uuid NOT NULL,
    at        timestamptz NOT NULL DEFAULT now(),
    details   jsonb NOT NULL DEFAULT '{}'::jsonb
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['owners', 'courses', 'subjects', 'chapters', 'assets', 'paper_metadata',
                             'course_assets', 'entitlements', 'audit'] LOOP
        EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON TABLE cms.%I FROM PUBLIC, anonymous, authenticated, psu_worker', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Session gate. Raises unless (p_user, p_session, p_nonce) is the caller's live,
-- CURRENTLY CLAIMED session; with p_owner, also requires cms.owners membership.
-- The Worker obtains p_user/p_session from Neon Auth's own validation of the
-- session cookie (as /api/session/claim does) and p_nonce from the browser's
-- x-psu-session header; none of them is trusted without this check.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_actor(p_user uuid, p_session uuid, p_nonce uuid, p_owner boolean)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_user IS NULL OR p_session IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM neon_auth.session s
     WHERE s.id = p_session AND s."userId" = p_user AND s."expiresAt" > now();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM public.profiles p
     WHERE p.user_id = p_user AND p.active_session_id = p_session
       AND p.active_session_nonce IS NOT NULL AND p.active_session_nonce = p_nonce;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    IF p_owner AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_user) THEN
        RAISE EXCEPTION 'owner_required' USING ERRCODE = '42501';
    END IF;
    RETURN p_user;
END;
$$;

CREATE FUNCTION app_private.cms_audit(p_actor uuid, p_action text, p_target text, p_id uuid, p_details jsonb)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ INSERT INTO cms.audit (actor, action, target, target_id, details) VALUES (p_actor, p_action, p_target, p_id, p_details) $$;

-- Owner view of an asset (includes the private key: only ever used server-side).
CREATE FUNCTION app_private.cms_asset_json(a cms.assets, p_with_key boolean)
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

-- Lock an asset for a state change; version compare-and-swap (optimistic UI).
CREATE FUNCTION app_private.cms_lock_asset(p_id uuid, p_version bigint)
RETURNS cms.assets
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a cms.assets;
BEGIN
    SELECT * INTO a FROM cms.assets WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR a.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN a;
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner operations
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_create_course(p_user uuid, p_session uuid, p_nonce uuid,
                                              p_title text, p_description text, p_kind text, p_exam_tag text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses;
BEGIN
    INSERT INTO cms.courses (title, description, offering_kind, exam_tag, created_by)
    VALUES (trim(p_title), coalesce(p_description, ''), p_kind, coalesce(trim(p_exam_tag), ''), actor)
    RETURNING * INTO c;
    PERFORM app_private.cms_audit(actor, 'create', 'course', c.id, jsonb_build_object('title', c.title));
    RETURN jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description,
                              'offeringKind', c.offering_kind, 'examTag', c.exam_tag, 'status', c.status);
END;
$$;

CREATE FUNCTION app_private.cms_create_subject(p_user uuid, p_session uuid, p_nonce uuid,
                                               p_title text, p_description text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    s cms.subjects;
BEGIN
    INSERT INTO cms.subjects (title, description, sort_order, created_by)
    VALUES (trim(p_title), coalesce(p_description, ''), (SELECT count(*) FROM cms.subjects), actor)
    RETURNING * INTO s;
    PERFORM app_private.cms_audit(actor, 'create', 'subject', s.id, jsonb_build_object('title', s.title));
    RETURN jsonb_build_object('id', s.id, 'title', s.title, 'description', s.description);
END;
$$;

CREATE FUNCTION app_private.cms_create_chapter(p_user uuid, p_session uuid, p_nonce uuid,
                                               p_subject uuid, p_title text, p_description text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.chapters;
BEGIN
    PERFORM 1 FROM cms.subjects WHERE id = p_subject;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.chapters (subject_id, title, description, sort_order, created_by)
    VALUES (p_subject, trim(p_title), coalesce(p_description, ''),
            (SELECT count(*) FROM cms.chapters WHERE subject_id = p_subject), actor)
    RETURNING * INTO c;
    PERFORM app_private.cms_audit(actor, 'create', 'chapter', c.id, jsonb_build_object('title', c.title));
    RETURN jsonb_build_object('id', c.id, 'subjectId', c.subject_id, 'title', c.title, 'description', c.description);
END;
$$;

-- Does a course/subject/chapter/asset exist (owner-only; used for 404s before upload).
CREATE FUNCTION app_private.cms_exists(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN CASE p_kind
        WHEN 'course'  THEN EXISTS (SELECT 1 FROM cms.courses  WHERE id = p_id)
        WHEN 'subject' THEN EXISTS (SELECT 1 FROM cms.subjects WHERE id = p_id)
        WHEN 'chapter' THEN EXISTS (SELECT 1 FROM cms.chapters WHERE id = p_id)
        WHEN 'asset'   THEN EXISTS (SELECT 1 FROM cms.assets   WHERE id = p_id)
        ELSE false END;
END;
$$;

-- New private draft. The R2 object is written first by the Worker; if this insert
-- fails, the Worker deletes that object (service.uploadDraft).
CREATE FUNCTION app_private.cms_create_draft(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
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

CREATE FUNCTION app_private.cms_get_asset(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a cms.assets;
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    SELECT * INTO a FROM cms.assets WHERE id = p_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN app_private.cms_asset_json(a, true);
END;
$$;

-- Metadata edit on a draft: ALWAYS resets rights and editorial clearance.
CREATE FUNCTION app_private.cms_update_draft(p_user uuid, p_session uuid, p_nonce uuid,
                                             p_id uuid, p_version bigint, p jsonb)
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
    UPDATE cms.assets
       SET title = trim(p ->> 'title'), chapter_id = (p ->> 'chapterId')::uuid, subject_id = (p ->> 'subjectId')::uuid,
           exam_tag = coalesce(p ->> 'examTag', ''), version_label = coalesce(p ->> 'versionLabel', ''),
           rights_status = 'pending', license_kind = NULL, rights_evidence = NULL,
           editorial_approved = false, access_policy = 'private-preview',
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    IF jsonb_typeof(p -> 'paper') = 'object' THEN
        UPDATE cms.paper_metadata
           SET paper_number = (p -> 'paper' ->> 'paperNumber')::integer,
               company = coalesce(p -> 'paper' ->> 'company', ''),
               role_or_exam = coalesce(p -> 'paper' ->> 'roleOrExam', ''),
               exam_year = (p -> 'paper' ->> 'year')::integer
         WHERE asset_id = p_id;
    END IF;
    PERFORM app_private.cms_audit(actor, 'edit_draft', 'asset', a.id,
                                  jsonb_build_object('title', a.title, 'clearance_reset', true));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- Explicit rights + editorial clearance (does not publish).
CREATE FUNCTION app_private.cms_clear_draft(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid,
                                            p_version bigint, p_license text, p_evidence text, p_access text)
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
    IF length(trim(coalesce(p_evidence, ''))) < 12 THEN
        RAISE EXCEPTION 'NOT_APPROVED' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.assets
       SET rights_status = 'cleared', license_kind = p_license, rights_evidence = trim(p_evidence),
           editorial_approved = true, access_policy = p_access, version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'clear', 'asset', a.id,
                                  jsonb_build_object('license', p_license, 'access', p_access));
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

-- Publish: lock, compare version, re-check every predicate in this transaction.
CREATE FUNCTION app_private.cms_publish(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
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

CREATE FUNCTION app_private.cms_unpublish(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.assets := app_private.cms_lock_asset(p_id, p_version);
BEGIN
    IF a.state <> 'published' THEN
        RAISE EXCEPTION 'NOT_PUBLISHED' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.assets
       SET state = 'draft', published_by = NULL, published_at = NULL, version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'unpublish', 'asset', a.id, '{}'::jsonb);
    RETURN app_private.cms_asset_json(a, false);
END;
$$;

CREATE FUNCTION app_private.cms_link(p_user uuid, p_session uuid, p_nonce uuid, p_course uuid, p_asset uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF NOT EXISTS (SELECT 1 FROM cms.courses WHERE id = p_course)
       OR NOT EXISTS (SELECT 1 FROM cms.assets WHERE id = p_asset) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.course_assets (course_id, asset_id) VALUES (p_course, p_asset) ON CONFLICT DO NOTHING;
    PERFORM app_private.cms_audit(actor, 'link', 'asset', p_asset, jsonb_build_object('course', p_course));
    RETURN jsonb_build_object('courseId', p_course, 'assetId', p_asset);
END;
$$;

CREATE FUNCTION app_private.cms_admin_catalog(p_user uuid, p_session uuid, p_nonce uuid)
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

-- ---------------------------------------------------------------------------
-- Student / public reads
-- ---------------------------------------------------------------------------
-- Published metadata only: no keys, rights evidence, owner ids or drafts.
CREATE FUNCTION app_private.cms_published_catalog()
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

-- The private object key of a published asset this student may read, else NULL.
-- `entitled` needs an active grant for a course the asset is linked to.
CREATE FUNCTION app_private.cms_student_asset_key(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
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

-- Grants: psu_worker only (the Pages Functions role). Nothing for the Data API roles.
DO $$
DECLARE f regprocedure;
BEGIN
    FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
             WHERE p.pronamespace = 'app_private'::regnamespace AND p.proname LIKE 'cms\_%' LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anonymous, authenticated, psu_worker', f);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION
    app_private.cms_actor(uuid, uuid, uuid, boolean),   -- owner check before reading upload bytes
    app_private.cms_create_course(uuid, uuid, uuid, text, text, text, text),
    app_private.cms_create_subject(uuid, uuid, uuid, text, text),
    app_private.cms_create_chapter(uuid, uuid, uuid, uuid, text, text),
    app_private.cms_exists(uuid, uuid, uuid, text, uuid),
    app_private.cms_create_draft(uuid, uuid, uuid, jsonb),
    app_private.cms_get_asset(uuid, uuid, uuid, uuid),
    app_private.cms_update_draft(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_clear_draft(uuid, uuid, uuid, uuid, bigint, text, text, text),
    app_private.cms_publish(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_unpublish(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_link(uuid, uuid, uuid, uuid, uuid),
    app_private.cms_admin_catalog(uuid, uuid, uuid),
    app_private.cms_published_catalog(),
    app_private.cms_student_asset_key(uuid, uuid, uuid, uuid)
TO psu_worker;

COMMIT;
