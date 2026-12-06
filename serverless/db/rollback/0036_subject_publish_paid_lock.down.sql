-- Rollback for 0036 (DECISIONS.md D88). Restores the exact previous bodies: cms_is_visible and cms_node_json (0008),
-- cms_can_read, cms_create_order and cms_public_item_prices (0035), cms_published_catalog (0034), cms_public_catalog (0023). CREATE OR REPLACE keeps their grants. The new functions
-- and columns are dropped (an unpublished subject becomes visible again, as before 0036).

DROP FUNCTION app_private.cms_set_node_published(uuid, uuid, uuid, text, uuid, boolean);
CREATE OR REPLACE FUNCTION app_private.cms_is_visible(p_asset uuid)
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

CREATE OR REPLACE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_is_visible(p_asset) AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (
        SELECT 1 FROM cms.assets a
        WHERE a.id = p_asset AND CASE a.access_policy
            WHEN 'public' THEN true
            WHEN 'authenticated-free' THEN p_actor IS NOT NULL
            WHEN 'entitled' THEN p_actor IS NOT NULL AND (app_private.cms_item_grant_active(p_actor, a.id)
                                                         OR app_private.cms_item_covered(p_actor, 'asset', a.id))
            ELSE false END))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_create_order(p_user uuid, p_session uuid, p_nonce uuid, p_target text, p_plan uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    pr record;
    o cms.orders;
BEGIN
    IF p_target IS NULL OR p_target NOT IN ('course', 'mock_test', 'item') THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF (SELECT count(*) FROM cms.orders WHERE user_id = actor AND created_at > now() - interval '1 hour') >= 10 THEN
        RAISE EXCEPTION 'TOO_MANY_ORDERS' USING ERRCODE = 'PSU09';   -- API.md §10.2 step 7 (shared quotas)
    END IF;
    IF p_target = 'course' THEN
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, c.id AS product_id,
               c.title, c.status = 'published' AS published, false AS free, NULL::text AS item_kind
          INTO pr
          FROM cms.price_plans p JOIN cms.courses c ON c.id = p.course_id WHERE p.id = p_plan;
    ELSIF p_target = 'mock_test' THEN
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, m.id AS product_id,
               m.title, m.status = 'published' AS published, m.free_for_registered AS free, NULL::text AS item_kind
          INTO pr
          FROM cms.mock_price_plans p JOIN cms.mock_tests m ON m.id = p.mock_id WHERE p.id = p_plan;
    ELSE
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, p.target_id AS product_id,
               coalesce(s.title, ch.title, a.title) AS title, p.item_kind,
               CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL
                                WHEN 'chapter' THEN ch.archived_at IS NULL AND chs.archived_at IS NULL
                                ELSE app_private.cms_is_visible(a.id) END AS published,
               CASE p.item_kind WHEN 'subject' THEN s.free_for_registered
                                WHEN 'chapter' THEN ch.free_for_registered OR chs.free_for_registered
                                ELSE a.access_policy <> 'entitled' END AS free
          INTO pr
          FROM cms.item_prices p
          LEFT JOIN cms.subjects s ON s.id = p.subject_id
          LEFT JOIN cms.chapters ch ON ch.id = p.chapter_id
          LEFT JOIN cms.subjects chs ON chs.id = ch.subject_id
          LEFT JOIN cms.assets a ON a.id = p.asset_id
         WHERE p.id = p_plan;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF NOT pr.published OR NOT pr.on_sale OR pr.archived_at IS NOT NULL OR pr.free THEN
        RAISE EXCEPTION 'NOT_PURCHASABLE' USING ERRCODE = 'PSU09';
    END IF;
    -- D33: an active FINITE entitlement may be renewed; permanent or parent-included access is not sold again.
    IF (p_target = 'course' AND EXISTS (SELECT 1 FROM cms.entitlements e WHERE e.user_id = actor AND e.course_id = pr.product_id
                                        AND e.revoked_at IS NULL AND e.expires_at IS NULL))
       OR (p_target = 'mock_test' AND (
              EXISTS (SELECT 1 FROM cms.mock_entitlements x WHERE x.user_id = actor AND x.mock_id = pr.product_id
                      AND x.revoked_at IS NULL AND x.expires_at IS NULL)
              OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                         WHERE l.mock_id = pr.product_id AND e.user_id = actor AND e.revoked_at IS NULL
                           AND (e.expires_at IS NULL OR e.expires_at > now()))))
       OR (p_target = 'item' AND app_private.cms_item_covered(actor, pr.item_kind, pr.product_id)) THEN
        RAISE EXCEPTION 'ALREADY_ENTITLED' USING ERRCODE = 'PSU09';
    END IF;
    INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, mock_id, mock_plan_id,
                            item_kind, item_id, item_plan_id, product_title, validity_days, amount_paise, currency)
    VALUES (actor, p_target,
            CASE WHEN p_target = 'course' THEN pr.product_id END, CASE WHEN p_target = 'course' THEN pr.plan_id END,
            CASE WHEN p_target = 'mock_test' THEN pr.product_id END, CASE WHEN p_target = 'mock_test' THEN pr.plan_id END,
            pr.item_kind, CASE WHEN p_target = 'item' THEN pr.product_id END, CASE WHEN p_target = 'item' THEN pr.plan_id END,
            left(pr.title, 160), pr.validity_days, pr.price_paise, 'INR')
    RETURNING * INTO o;
    RETURN app_private.cms_order_json(o);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_item_prices()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'prices', coalesce((SELECT jsonb_agg((app_private.cms_item_price_json(p) - 'onSale')
                                             || jsonb_build_object('title', coalesce(s.title, ch.title, a.title)) ORDER BY p.target_id)
                              FROM cms.item_prices p
                              LEFT JOIN cms.subjects s ON s.id = p.subject_id
                              LEFT JOIN cms.chapters ch ON ch.id = p.chapter_id
                              LEFT JOIN cms.assets a ON a.id = p.asset_id
                             WHERE p.archived_at IS NULL AND p.on_sale
                               AND CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL
                                                    WHEN 'chapter' THEN ch.archived_at IS NULL
                                                    ELSE app_private.cms_is_visible(p.asset_id) END), '[]'::jsonb),
        'free', coalesce((SELECT jsonb_agg(x ORDER BY x->>'id') FROM (
                    SELECT jsonb_build_object('kind', 'subject', 'id', id) AS x FROM cms.subjects
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'chapter', 'id', id) FROM cms.chapters
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'mock', 'id', id) FROM cms.mock_tests
                     WHERE free_for_registered AND status = 'published') f), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_node_json(p_kind text, p_id uuid)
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

-- cms_public_catalog exactly as 0023.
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
            'freeForRegistered', c.free_for_registered,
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
                                                  WHERE q.chapter_id = ch.id AND q.state = 'published'),
                            'mcqPdfs', (SELECT count(*) FROM cms.assets a
                                        WHERE a.chapter_id = ch.id AND a.kind = 'MCQ_PDF' AND app_private.cms_is_visible(a.id)))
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
                    WHERE l.course_id = c.id AND m.status = 'published')) || jsonb_build_object(
                'mcqPdfs', (
                    SELECT count(*) FROM cms.assets a JOIN cms.chapters ch ON ch.id = a.chapter_id
                    JOIN cms.course_subjects cs ON cs.subject_id = ch.subject_id AND cs.course_id = c.id
                    WHERE a.kind = 'MCQ_PDF' AND ch.archived_at IS NULL AND app_private.cms_is_visible(a.id)),
                'notesPdfs', (
                    SELECT count(*) FROM cms.assets a JOIN cms.chapters ch ON ch.id = a.chapter_id
                    JOIN cms.course_subjects cs ON cs.subject_id = ch.subject_id AND cs.course_id = c.id
                    WHERE a.kind IN ('STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF') AND ch.archived_at IS NULL
                      AND app_private.cms_is_visible(a.id)),
                'previousPapers', (
                    SELECT count(*) FROM cms.assets a LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
                    WHERE a.kind = 'PAPER_PDF' AND app_private.cms_is_visible(a.id)
                      AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = c.id AND l.asset_id = a.id)
                           OR EXISTS (SELECT 1 FROM cms.course_subjects cs WHERE cs.course_id = c.id
                                        AND cs.subject_id = coalesce(a.subject_id, ch.subject_id)))))
        ) AS entry
        FROM cms.courses c WHERE c.status = 'published'
    ) x
$$;

DROP FUNCTION app_private.cms_asset_paid(uuid);
ALTER TABLE cms.chapters DROP COLUMN published_at;
ALTER TABLE cms.subjects DROP COLUMN published_at;
