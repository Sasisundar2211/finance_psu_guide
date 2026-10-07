-- 0015 — CMS announcements + richer public metadata (DECISIONS.md D36; client decision 2026-10-08)
--
-- Additive only. Nothing existing is renamed, removed or rewritten:
--   * cms.announcements — the homepage exam-update strip (D36-1). RLS on, no policies: reachable only through the
--     functions below. Owner CRUD in the cms_*_blog style (cms_actor owner check, optimistic version lock PSU09,
--     cms_audit rows; delete only if never published). Public: at most 5 published announcements inside their window.
--   * Optional owner-entered metadata, NULL = not configured = not shown (D36-2): price_plans/mock_price_plans
--     .original_price_paise (must exceed the price), mock_tests.exam_pattern/highlights, blog_posts.category.
--   * CREATE OR REPLACE of the public catalog/mock/blog functions and the owner json/create/update functions: they
--     only ADD keys (counts studyPdfs/practiceQuestions/mocks, chapter practiceQuestions, originalPricePaise,
--     examPattern, highlights, category). Counts use published rows only (D36-3).
--   * EXECUTE: revoked from PUBLIC/anonymous/authenticated/psu_worker on new functions, granted to psu_worker.
--     Replaced functions keep their existing grants (CREATE OR REPLACE preserves privileges).
--
-- Rollback: db/rollback/0015_announcements_public_metadata.down.sql.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.d32_sms_hit(bytea, integer, integer, integer)') IS NULL THEN
        RAISE EXCEPTION 'apply 0014 first';
    END IF;
END $$;

-- 1. Announcements -------------------------------------------------------------------------------------------------
CREATE TABLE cms.announcements (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title              text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
    kind               text NOT NULL CHECK (kind IN ('exam_update', 'course', 'mock_test', 'result', 'important', 'general')),
    short_message      text NOT NULL CHECK (length(trim(short_message)) BETWEEN 1 AND 280),
    -- A site path (/courses/…) or an absolute https URL; never javascript:, data: or http:.
    link_url           text CHECK (link_url IS NULL OR (length(link_url) <= 500
                                   -- site path: "/" or "/x…" — never "//host" (protocol-relative = external)
                                   AND link_url ~ '^(/|/[A-Za-z0-9._~?#&=%+-][A-Za-z0-9._~/?#&=%+-]*|https://[^[:space:]<>"/][^[:space:]<>"]*)$')),
    priority           integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
    starts_at          timestamptz NOT NULL DEFAULT now(),
    expires_at         timestamptz,
    status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    version            bigint NOT NULL DEFAULT 1,
    created_by         uuid NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    published_at       timestamptz,
    first_published_at timestamptz,
    CONSTRAINT announcement_window CHECK (expires_at IS NULL OR expires_at > starts_at)
);
CREATE INDEX announcements_by_status ON cms.announcements (status, priority DESC, starts_at DESC);

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement'));
ALTER TABLE cms.announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.announcements FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE FUNCTION app_private.cms_announcement_json(a cms.announcements)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', a.id, 'title', a.title, 'kind', a.kind, 'shortMessage', a.short_message,
        'linkUrl', a.link_url, 'priority', a.priority, 'startsAt', a.starts_at, 'expiresAt', a.expires_at,
        'status', a.status, 'version', a.version, 'createdAt', a.created_at, 'updatedAt', a.updated_at,
        'publishedAt', a.published_at, 'firstPublishedAt', a.first_published_at,
        'active', a.status = 'published' AND a.starts_at <= now() AND (a.expires_at IS NULL OR now() < a.expires_at))
$$;

CREATE FUNCTION app_private.cms_lock_announcement(p_id uuid, p_version bigint)
RETURNS cms.announcements
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a cms.announcements;
BEGIN
    SELECT * INTO a FROM cms.announcements WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR a.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN a;
END;
$$;

CREATE FUNCTION app_private.cms_announcement_list(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_announcement_json(a) ORDER BY a.created_at DESC)
                     FROM cms.announcements a), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_create_announcement(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.announcements;
BEGIN
    INSERT INTO cms.announcements (title, kind, short_message, link_url, priority, starts_at, expires_at, created_by)
    VALUES (trim(p ->> 'title'), p ->> 'kind', trim(p ->> 'shortMessage'), nullif(trim(coalesce(p ->> 'linkUrl', '')), ''),
            coalesce((p ->> 'priority')::integer, 0), coalesce((p ->> 'startsAt')::timestamptz, now()),
            (p ->> 'expiresAt')::timestamptz, actor)
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'create', 'announcement', a.id, jsonb_build_object('title', a.title));
    RETURN app_private.cms_announcement_json(a);
END;
$$;

CREATE FUNCTION app_private.cms_update_announcement(p_user uuid, p_session uuid, p_nonce uuid,
                                                    p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.announcements := app_private.cms_lock_announcement(p_id, p_version);
BEGIN
    UPDATE cms.announcements
       SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           kind = CASE WHEN p ? 'kind' THEN p ->> 'kind' ELSE kind END,
           short_message = CASE WHEN p ? 'shortMessage' THEN trim(p ->> 'shortMessage') ELSE short_message END,
           link_url = CASE WHEN p ? 'linkUrl' THEN nullif(trim(coalesce(p ->> 'linkUrl', '')), '') ELSE link_url END,
           priority = CASE WHEN p ? 'priority' THEN (p ->> 'priority')::integer ELSE priority END,
           starts_at = CASE WHEN p ? 'startsAt' THEN coalesce((p ->> 'startsAt')::timestamptz, now()) ELSE starts_at END,
           expires_at = CASE WHEN p ? 'expiresAt' THEN (p ->> 'expiresAt')::timestamptz ELSE expires_at END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'edit', 'announcement', a.id,
                                  jsonb_build_object('fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p) k)));
    RETURN app_private.cms_announcement_json(a);
END;
$$;

CREATE FUNCTION app_private.cms_set_announcement_status(p_user uuid, p_session uuid, p_nonce uuid,
                                                        p_id uuid, p_version bigint, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.announcements := app_private.cms_lock_announcement(p_id, p_version);
BEGIN
    UPDATE cms.announcements
       SET status = p_status, version = version + 1, updated_at = now(),
           published_at = CASE WHEN p_status = 'published' THEN now() ELSE published_at END,
           first_published_at = CASE WHEN p_status = 'published' THEN coalesce(first_published_at, now()) ELSE first_published_at END
     WHERE id = p_id
    RETURNING * INTO a;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'announcement', a.id, '{}'::jsonb);
    RETURN app_private.cms_announcement_json(a);
END;
$$;

CREATE FUNCTION app_private.cms_delete_announcement(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    a cms.announcements := app_private.cms_lock_announcement(p_id, p_version);
BEGIN
    IF a.first_published_at IS NOT NULL THEN
        RAISE EXCEPTION 'ARCHIVE_INSTEAD' USING ERRCODE = 'PSU09';   -- ever published: unpublish instead
    END IF;
    DELETE FROM cms.announcements WHERE id = p_id;
    PERFORM app_private.cms_audit(actor, 'delete', 'announcement', p_id, jsonb_build_object('title', a.title));
    RETURN jsonb_build_object('id', p_id, 'deleted', true);
END;
$$;

-- Public: display fields of the currently active published announcements only.
CREATE FUNCTION app_private.cms_public_announcements()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'kind', a.kind, 'shortMessage', a.short_message,
               'linkUrl', a.link_url, 'priority', a.priority, 'startsAt', a.starts_at, 'expiresAt', a.expires_at)
           ORDER BY a.priority DESC, a.starts_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM cms.announcements
           WHERE status = 'published' AND starts_at <= now() AND (expires_at IS NULL OR now() < expires_at)
           ORDER BY priority DESC, starts_at DESC
           LIMIT 5) a
$$;

-- 2. Optional metadata ---------------------------------------------------------------------------------------------
ALTER TABLE cms.blog_posts       ADD COLUMN category text
    CHECK (category IS NULL OR length(trim(category)) BETWEEN 1 AND 40);
ALTER TABLE cms.price_plans      ADD COLUMN original_price_paise integer
    CHECK (original_price_paise IS NULL OR original_price_paise > price_paise);
ALTER TABLE cms.mock_price_plans ADD COLUMN original_price_paise integer
    CHECK (original_price_paise IS NULL OR original_price_paise > price_paise);
ALTER TABLE cms.mock_tests       ADD COLUMN exam_pattern text CHECK (exam_pattern IS NULL OR length(exam_pattern) <= 4000),
                                 ADD COLUMN highlights   text CHECK (highlights   IS NULL OR length(highlights)   <= 2000);

-- 3. Replaced functions (keys added only) -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.cms_public_catalog()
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
                                        'pricePaise', p.price_paise, 'originalPricePaise', p.original_price_paise)
                                        ORDER BY p.validity_days)
                               FROM cms.price_plans p WHERE p.course_id = c.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
            'subjects', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'description', s.description,
                    'chapters', coalesce((
                        SELECT jsonb_agg(jsonb_build_object('id', ch.id, 'title', ch.title,
                            'resources', (SELECT count(*) FROM cms.assets a
                                          WHERE a.chapter_id = ch.id AND app_private.cms_is_visible(a.id)),
                            'practiceQuestions', (SELECT count(*) FROM cms.practice_questions q
                                                  WHERE q.chapter_id = ch.id AND q.state = 'published'))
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
                                    AND cs.subject_id = coalesce(a.subject_id, ch.subject_id))))) || jsonb_build_object(
                'studyPdfs', (
                    SELECT count(*) FROM cms.assets a JOIN cms.chapters ch ON ch.id = a.chapter_id
                    JOIN cms.course_subjects cs ON cs.subject_id = ch.subject_id AND cs.course_id = c.id
                    WHERE a.kind = 'STUDY_PDF' AND ch.archived_at IS NULL AND app_private.cms_is_visible(a.id)),
                'practiceQuestions', (
                    SELECT count(*) FROM cms.practice_questions q JOIN cms.chapters ch ON ch.id = q.chapter_id
                    JOIN cms.course_subjects cs ON cs.subject_id = ch.subject_id AND cs.course_id = c.id
                    WHERE q.state = 'published' AND ch.archived_at IS NULL),
                'mocks', (
                    SELECT count(*) FROM cms.course_mocks l JOIN cms.mock_tests m ON m.id = l.mock_id
                    WHERE l.course_id = c.id AND m.status = 'published'))
        ) AS entry
        FROM cms.courses c WHERE c.status = 'published'
    ) x
$$;

CREATE OR REPLACE FUNCTION app_private.cms_plan_json(p cms.price_plans)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'courseId', p.course_id, 'validityDays', p.validity_days,
        'pricePaise', p.price_paise, 'onSale', p.on_sale, 'sortOrder', p.sort_order, 'version', p.version,
        'archivedAt', p.archived_at, 'originalPricePaise', p.original_price_paise)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_plan(p_user uuid, p_session uuid, p_nonce uuid, p_course uuid, p jsonb)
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
    INSERT INTO cms.price_plans (course_id, validity_days, price_paise, original_price_paise, on_sale, sort_order, created_by)
    VALUES (p_course, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer, (p ->> 'originalPricePaise')::integer,
            coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.price_plans WHERE course_id = p_course), actor)
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'create', 'plan', pl.id, jsonb_build_object(
        'course', p_course, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale,
        'originalPaise', pl.original_price_paise));
    RETURN app_private.cms_plan_json(pl);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_update_plan(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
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
           original_price_paise = CASE WHEN p ? 'originalPricePaise' THEN (p ->> 'originalPricePaise')::integer ELSE original_price_paise END,
           on_sale = CASE WHEN p ? 'onSale' THEN (p ->> 'onSale')::boolean ELSE on_sale END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'edit', 'plan', pl.id,
                                  jsonb_build_object('before', before, 'after', app_private.cms_plan_json(pl)));
    RETURN app_private.cms_plan_json(pl);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_mocks()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('mocks', coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'examPattern', m.exam_pattern, 'highlights', m.highlights,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                   'pricePaise', p.price_paise, 'originalPricePaise', p.original_price_paise)
                                   ORDER BY p.validity_days)
                           FROM cms.mock_price_plans p
                           WHERE p.mock_id = m.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
        'courses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title) ORDER BY c.sort_order, c.created_at)
                             FROM cms.course_mocks l JOIN cms.courses c ON c.id = l.course_id
                             WHERE l.mock_id = m.id AND c.status = 'published'), '[]'::jsonb))
        ORDER BY m.sort_order, m.created_at), '[]'::jsonb))
    FROM cms.mock_tests m WHERE m.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_blog_list()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('slug', b.slug, 'title', b.title, 'excerpt', b.excerpt,
                                                 'publishedAt', b.published_at, 'category', b.category)
                              ORDER BY b.published_at DESC), '[]'::jsonb)
    FROM cms.blog_posts b WHERE b.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_blog_post(p_slug text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
                              'publishedAt', b.published_at, 'updatedAt', b.updated_at, 'category', b.category)
    FROM cms.blog_posts b WHERE b.slug = p_slug AND b.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_blog_json(b cms.blog_posts)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', b.id, 'slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
        'status', b.status, 'version', b.version, 'publishedAt', b.published_at, 'updatedAt', b.updated_at,
        'firstPublishedAt', b.first_published_at, 'category', b.category)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_blog(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts;
BEGIN
    INSERT INTO cms.blog_posts (slug, title, excerpt, body, category, created_by)
    VALUES (p ->> 'slug', trim(p ->> 'title'), trim(coalesce(p ->> 'excerpt', '')), p ->> 'body',
            nullif(trim(coalesce(p ->> 'category', '')), ''), actor)
    RETURNING * INTO b;
    PERFORM app_private.cms_audit(actor, 'create', 'blog', b.id, jsonb_build_object('slug', b.slug));
    RETURN app_private.cms_blog_json(b);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_update_blog(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts := app_private.cms_lock_blog(p_id, p_version);
BEGIN
    UPDATE cms.blog_posts
       SET slug = CASE WHEN p ? 'slug' THEN p ->> 'slug' ELSE slug END,
           title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           excerpt = CASE WHEN p ? 'excerpt' THEN trim(coalesce(p ->> 'excerpt', '')) ELSE excerpt END,
           body = CASE WHEN p ? 'body' THEN p ->> 'body' ELSE body END,
           category = CASE WHEN p ? 'category' THEN nullif(trim(coalesce(p ->> 'category', '')), '') ELSE category END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO b;
    PERFORM app_private.cms_audit(actor, 'edit', 'blog', b.id, jsonb_build_object('slug', b.slug));
    RETURN app_private.cms_blog_json(b);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_mock_plan_json(p cms.mock_price_plans)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'mockId', p.mock_id, 'validityDays', p.validity_days,
        'pricePaise', p.price_paise, 'onSale', p.on_sale, 'sortOrder', p.sort_order, 'version', p.version,
        'archivedAt', p.archived_at, 'originalPricePaise', p.original_price_paise)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_mock_plan(p_user uuid, p_session uuid, p_nonce uuid, p_mock uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_mock, NULL);
    pl cms.mock_price_plans;
BEGIN
    INSERT INTO cms.mock_price_plans (mock_id, validity_days, price_paise, original_price_paise, on_sale, sort_order, created_by)
    VALUES (p_mock, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer, (p ->> 'originalPricePaise')::integer,
            coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.mock_price_plans WHERE mock_id = p_mock), actor)
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'create', 'mock_plan', pl.id, jsonb_build_object(
        'mock', p_mock, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale,
        'originalPaise', pl.original_price_paise));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_update_mock_plan(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.mock_price_plans := app_private.cms_lock_mock_plan(p_id, p_version);
    before jsonb := app_private.cms_mock_plan_json(pl);
BEGIN
    UPDATE cms.mock_price_plans
       SET validity_days = CASE WHEN p ? 'validityDays' THEN (p ->> 'validityDays')::integer ELSE validity_days END,
           price_paise = CASE WHEN p ? 'pricePaise' THEN (p ->> 'pricePaise')::integer ELSE price_paise END,
           original_price_paise = CASE WHEN p ? 'originalPricePaise' THEN (p ->> 'originalPricePaise')::integer ELSE original_price_paise END,
           on_sale = CASE WHEN p ? 'onSale' THEN (p ->> 'onSale')::boolean ELSE on_sale END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock_plan', pl.id,
                                  jsonb_build_object('before', before, 'after', app_private.cms_mock_plan_json(pl)));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', m.id, 'title', m.title, 'description', m.description,
        'classification', m.classification, 'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct,
        'negativeMarks', m.negative_marks, 'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'resultsReleasedAt', m.results_released_at, 'status', m.status, 'version', m.version,
        'sortOrder', m.sort_order, 'publishedAt', m.published_at, 'archivedAt', m.archived_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'examPattern', m.exam_pattern, 'highlights', m.highlights)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_mock(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests;
BEGIN
    INSERT INTO cms.mock_tests (title, description, classification, duration_minutes, marks_correct, negative_marks,
                                unanswered_marks, max_attempts, result_visibility, solution_visibility, close_at,
                                exam_pattern, highlights, sort_order, created_by)
    VALUES (trim(p ->> 'title'), coalesce(p ->> 'description', ''), p ->> 'classification',
            (p ->> 'durationMinutes')::integer, (p ->> 'marksCorrect')::numeric, (p ->> 'negativeMarks')::numeric,
            coalesce((p ->> 'unansweredMarks')::numeric, 0), (p ->> 'maxAttempts')::integer,
            p ->> 'resultVisibility', p ->> 'solutionVisibility', (p ->> 'closeAt')::timestamptz,
            nullif(trim(coalesce(p ->> 'examPattern', '')), ''), nullif(trim(coalesce(p ->> 'highlights', '')), ''),
            (SELECT count(*) FROM cms.mock_tests), actor)
    RETURNING * INTO m;
    PERFORM app_private.cms_mock_link_courses(m.id, coalesce(p -> 'courseIds', '[]'::jsonb));
    PERFORM app_private.cms_audit(actor, 'create', 'mock', m.id, jsonb_build_object('title', m.title));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_update_mock(p_user uuid, p_session uuid, p_nonce uuid,
                                                       p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, coalesce(p_version, -1));
BEGIN
    -- Rules apply to attempts started AFTER the change: a running/finished attempt keeps its frozen rules.
    UPDATE cms.mock_tests
       SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           description = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
           classification = CASE WHEN p ? 'classification' THEN p ->> 'classification' ELSE classification END,
           duration_minutes = CASE WHEN p ? 'durationMinutes' THEN (p ->> 'durationMinutes')::integer ELSE duration_minutes END,
           marks_correct = CASE WHEN p ? 'marksCorrect' THEN (p ->> 'marksCorrect')::numeric ELSE marks_correct END,
           negative_marks = CASE WHEN p ? 'negativeMarks' THEN (p ->> 'negativeMarks')::numeric ELSE negative_marks END,
           unanswered_marks = CASE WHEN p ? 'unansweredMarks' THEN (p ->> 'unansweredMarks')::numeric ELSE unanswered_marks END,
           max_attempts = CASE WHEN p ? 'maxAttempts' THEN (p ->> 'maxAttempts')::integer ELSE max_attempts END,
           result_visibility = CASE WHEN p ? 'resultVisibility' THEN p ->> 'resultVisibility' ELSE result_visibility END,
           solution_visibility = CASE WHEN p ? 'solutionVisibility' THEN p ->> 'solutionVisibility' ELSE solution_visibility END,
           close_at = CASE WHEN p ? 'closeAt' THEN (p ->> 'closeAt')::timestamptz ELSE close_at END,
           exam_pattern = CASE WHEN p ? 'examPattern' THEN nullif(trim(coalesce(p ->> 'examPattern', '')), '') ELSE exam_pattern END,
           highlights = CASE WHEN p ? 'highlights' THEN nullif(trim(coalesce(p ->> 'highlights', '')), '') ELSE highlights END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO m;
    IF p ? 'courseIds' THEN
        PERFORM app_private.cms_mock_link_courses(m.id, p -> 'courseIds');
    END IF;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock', m.id, jsonb_build_object('fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p) k)));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

-- 4. Privileges for the new functions -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
    app_private.cms_announcement_json(cms.announcements),
    app_private.cms_lock_announcement(uuid, bigint),
    app_private.cms_announcement_list(uuid, uuid, uuid),
    app_private.cms_create_announcement(uuid, uuid, uuid, jsonb),
    app_private.cms_update_announcement(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_announcement_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_delete_announcement(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_public_announcements()
FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION
    app_private.cms_announcement_list(uuid, uuid, uuid),
    app_private.cms_create_announcement(uuid, uuid, uuid, jsonb),
    app_private.cms_update_announcement(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_announcement_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_delete_announcement(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_public_announcements()
TO psu_worker;

COMMIT;
