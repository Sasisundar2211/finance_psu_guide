-- Rollback of 0015_announcements_public_metadata.sql: restores the 0008/0009 bodies of the 17 replaced functions
-- (verbatim), THEN drops the five optional columns and the announcements table with its functions and audit rows. Safe while the
-- new data is unused; once owners rely on announcements or the new fields, roll forward instead (DEPLOYMENT.md §10.2).

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.announcements') IS NULL THEN
        RAISE EXCEPTION '0015 is not applied here; nothing to roll back';
    END IF;
END $$;

-- 1. Original function bodies (they reference none of the columns dropped below).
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

CREATE OR REPLACE FUNCTION app_private.cms_plan_json(p cms.price_plans)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'courseId', p.course_id, 'validityDays', p.validity_days,
        'pricePaise', p.price_paise, 'onSale', p.on_sale, 'sortOrder', p.sort_order, 'version', p.version,
        'archivedAt', p.archived_at)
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
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                   'pricePaise', p.price_paise) ORDER BY p.validity_days)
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
                                                 'publishedAt', b.published_at) ORDER BY b.published_at DESC), '[]'::jsonb)
    FROM cms.blog_posts b WHERE b.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_blog_post(p_slug text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
                              'publishedAt', b.published_at, 'updatedAt', b.updated_at)
    FROM cms.blog_posts b WHERE b.slug = p_slug AND b.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_blog_json(b cms.blog_posts)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', b.id, 'slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
        'status', b.status, 'version', b.version, 'publishedAt', b.published_at, 'updatedAt', b.updated_at,
        'firstPublishedAt', b.first_published_at)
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
    INSERT INTO cms.blog_posts (slug, title, excerpt, body, created_by)
    VALUES (p ->> 'slug', trim(p ->> 'title'), trim(coalesce(p ->> 'excerpt', '')), p ->> 'body', actor)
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
        'archivedAt', p.archived_at)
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
    INSERT INTO cms.mock_price_plans (mock_id, validity_days, price_paise, on_sale, sort_order, created_by)
    VALUES (p_mock, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer, coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.mock_price_plans WHERE mock_id = p_mock), actor)
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'create', 'mock_plan', pl.id, jsonb_build_object(
        'mock', p_mock, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale));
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
           on_sale = CASE WHEN p ? 'onSale' THEN (p ->> 'onSale')::boolean ELSE on_sale END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock_plan', pl.id,
                                  jsonb_build_object('before', before, 'after', app_private.cms_mock_plan_json(pl)));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_mock_json(m) || jsonb_build_object(
        'courseIds', coalesce((SELECT jsonb_agg(l.course_id ORDER BY l.sort_order, l.linked_at)
                               FROM cms.course_mocks l WHERE l.mock_id = m.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_mock_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.mock_price_plans p WHERE p.mock_id = m.id), '[]'::jsonb),
        'questions', coalesce((SELECT jsonb_agg(app_private.cms_mock_question_json(q) ORDER BY q.sort_order, q.created_at)
                               FROM cms.mock_questions q WHERE q.mock_id = m.id), '[]'::jsonb),
        'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id))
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
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id))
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
                                sort_order, created_by)
    VALUES (trim(p ->> 'title'), coalesce(p ->> 'description', ''), p ->> 'classification',
            (p ->> 'durationMinutes')::integer, (p ->> 'marksCorrect')::numeric, (p ->> 'negativeMarks')::numeric,
            coalesce((p ->> 'unansweredMarks')::numeric, 0), (p ->> 'maxAttempts')::integer,
            p ->> 'resultVisibility', p ->> 'solutionVisibility', (p ->> 'closeAt')::timestamptz,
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

-- 2. New functions and table.
DROP FUNCTION app_private.cms_public_announcements();
DROP FUNCTION app_private.cms_delete_announcement(uuid, uuid, uuid, uuid, bigint);
DROP FUNCTION app_private.cms_set_announcement_status(uuid, uuid, uuid, uuid, bigint, text);
DROP FUNCTION app_private.cms_update_announcement(uuid, uuid, uuid, uuid, bigint, jsonb);
DROP FUNCTION app_private.cms_create_announcement(uuid, uuid, uuid, jsonb);
DROP FUNCTION app_private.cms_announcement_list(uuid, uuid, uuid);
DROP FUNCTION app_private.cms_lock_announcement(uuid, bigint);
DROP FUNCTION app_private.cms_announcement_json(cms.announcements);
DROP TABLE cms.announcements;
-- Announcement audit rows cannot satisfy the restored 0010 target list; they describe rows that no longer exist.
DELETE FROM cms.audit WHERE target = 'announcement';
ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order'));

-- 3. Optional columns.
ALTER TABLE cms.blog_posts       DROP COLUMN category;
ALTER TABLE cms.price_plans      DROP COLUMN original_price_paise;
ALTER TABLE cms.mock_price_plans DROP COLUMN original_price_paise;
ALTER TABLE cms.mock_tests       DROP COLUMN exam_pattern, DROP COLUMN highlights;

COMMIT;
