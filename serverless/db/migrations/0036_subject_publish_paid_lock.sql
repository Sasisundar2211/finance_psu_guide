-- 0036 (DECISIONS.md D88): subject/chapter Publish, and a price can never be bypassed by a document's access policy.
--   cms.subjects.published_at  NULL = unpublished. Existing subjects are backfilled as published; NEW subjects start
--                              unpublished (Study Resources subjects and Model Question Sets folders alike).
--   cms.chapters.published_at  existing and new chapters are published (the subject gates a new subject's chapters);
--                              the owner can unpublish one chapter.
--   cms_is_visible             a document is visible only when its subject and chapter (if any) are published; the catalog,
--                              reader, counts and public prices all go through it.
--   cms_asset_paid             a non-archived price on the document, its chapter or its subject, or a link (directly or
--                              through its subject) to a course that is not Free and has a live plan.
--   cms_can_read               'public' / 'authenticated-free' open a document only when cms_asset_paid is false; a priced
--                              document falls through to the 'entitled' rule (own purchase, Free or bought parent, bundle).
--                              The D86 Free subject/chapter toggles keep their precedence (cms_item_covered is unchanged).
--   cms_create_order           a priced document is sold whatever its access policy (otherwise it would be locked and unbuyable);
--                              an unpublished subject or chapter is not sold.
--   cms_published_catalog      reports a priced document as 'entitled', so no page labels it Free.
--   cms_public_item_prices     subject / chapter prices are listed only while published.
--   cms_node_json              adds publishedAt; cms_set_node_published is the owner's Publish / Unpublish.
-- CREATE OR REPLACE with unchanged signatures keeps every existing grant.

ALTER TABLE cms.subjects ADD COLUMN published_at timestamptz;
UPDATE cms.subjects SET published_at = coalesce(created_at, now());
ALTER TABLE cms.chapters ADD COLUMN published_at timestamptz DEFAULT now();
UPDATE cms.chapters SET published_at = coalesce(created_at, now());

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
          AND ch.archived_at IS NULL AND su.archived_at IS NULL
          AND (ch.id IS NULL OR ch.published_at IS NOT NULL) AND (su.id IS NULL OR su.published_at IS NOT NULL))
$$;

CREATE FUNCTION app_private.cms_asset_paid(p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM cms.assets a
        LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
        WHERE a.id = p_asset AND (
            EXISTS (SELECT 1 FROM cms.item_prices p WHERE p.archived_at IS NULL
                     AND p.target_id IN (a.id, a.chapter_id, coalesce(a.subject_id, ch.subject_id)))
            OR EXISTS (SELECT 1 FROM cms.courses c
                        WHERE NOT c.free_for_registered
                          AND EXISTS (SELECT 1 FROM cms.price_plans pp WHERE pp.course_id = c.id AND pp.archived_at IS NULL)
                          AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = c.id AND l.asset_id = a.id)
                               OR EXISTS (SELECT 1 FROM cms.course_subjects cs WHERE cs.course_id = c.id
                                          AND cs.subject_id = coalesce(a.subject_id, ch.subject_id))))))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_published_catalog()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'kind', a.kind, 'accessPolicy', CASE WHEN app_private.cms_asset_paid(a.id) THEN 'entitled' ELSE a.access_policy END,   -- D88: never 'Free' while priced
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

CREATE OR REPLACE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_is_visible(p_asset) AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (
        SELECT 1 FROM cms.assets a
        WHERE a.id = p_asset AND CASE
            WHEN a.access_policy = 'public' AND NOT app_private.cms_asset_paid(a.id) THEN true
            WHEN a.access_policy = 'authenticated-free' AND NOT app_private.cms_asset_paid(a.id) THEN p_actor IS NOT NULL
            WHEN a.access_policy IN ('public', 'authenticated-free', 'entitled')
                THEN p_actor IS NOT NULL AND (app_private.cms_item_grant_active(p_actor, a.id)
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
               CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL AND s.published_at IS NOT NULL   -- D88
                                WHEN 'chapter' THEN ch.archived_at IS NULL AND chs.archived_at IS NULL
                                                    AND ch.published_at IS NOT NULL AND chs.published_at IS NOT NULL
                                ELSE app_private.cms_is_visible(a.id) END AS published,
               CASE p.item_kind WHEN 'subject' THEN s.free_for_registered
                                WHEN 'chapter' THEN ch.free_for_registered OR chs.free_for_registered
                                ELSE false END AS free   -- D88: a priced document is Paid whatever its access policy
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
                               AND CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL AND s.published_at IS NOT NULL
                                                    WHEN 'chapter' THEN ch.archived_at IS NULL AND ch.published_at IS NOT NULL
                                                         AND EXISTS (SELECT 1 FROM cms.subjects cs WHERE cs.id = ch.subject_id
                                                                     AND cs.published_at IS NOT NULL)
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
                                'sortOrder', s.sort_order, 'archivedAt', s.archived_at, 'publishedAt', s.published_at)
                             FROM cms.subjects s WHERE s.id = p_id)
        WHEN 'chapter' THEN (SELECT jsonb_build_object('id', c.id, 'subjectId', c.subject_id, 'title', c.title,
                                'description', c.description, 'sortOrder', c.sort_order, 'archivedAt', c.archived_at,
                                'publishedAt', c.published_at)
                             FROM cms.chapters c WHERE c.id = p_id) END
$$;

-- The owner's Publish / Unpublish of a subject or chapter (documents keep their own publish state).
CREATE FUNCTION app_private.cms_set_node_published(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid, p_published boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_published IS NULL THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    ELSIF p_kind = 'subject' THEN
        UPDATE cms.subjects SET published_at = CASE WHEN p_published THEN coalesce(published_at, now()) END, updated_at = now()
         WHERE id = p_id AND archived_at IS NULL;
    ELSIF p_kind = 'chapter' THEN
        UPDATE cms.chapters SET published_at = CASE WHEN p_published THEN coalesce(published_at, now()) END, updated_at = now()
         WHERE id = p_id AND archived_at IS NULL;
    ELSE
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_published THEN 'publish' ELSE 'unpublish' END, p_kind, p_id, '{}'::jsonb);
    RETURN app_private.cms_node_json(p_kind, p_id);
END;
$$;

-- As 0023, but a course's public outline and counts leave out unpublished subjects and chapters (D88-4).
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
                        FROM cms.chapters ch WHERE ch.subject_id = s.id AND ch.archived_at IS NULL AND ch.published_at IS NOT NULL), '[]'::jsonb))
                    ORDER BY cs.sort_order, cs.linked_at)
                FROM cms.course_subjects cs JOIN cms.subjects s ON s.id = cs.subject_id
                WHERE cs.course_id = c.id AND s.archived_at IS NULL AND s.published_at IS NOT NULL), '[]'::jsonb),
            'counts', (
                SELECT jsonb_build_object(
                    'subjects', count(DISTINCT s.id),
                    'chapters', count(DISTINCT ch.id))
                FROM cms.course_subjects cs JOIN cms.subjects s ON s.id = cs.subject_id AND s.archived_at IS NULL AND s.published_at IS NOT NULL
                LEFT JOIN cms.chapters ch ON ch.subject_id = s.id AND ch.archived_at IS NULL AND ch.published_at IS NOT NULL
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
                    WHERE q.state = 'published' AND ch.archived_at IS NULL AND ch.published_at IS NOT NULL
                      AND EXISTS (SELECT 1 FROM cms.subjects su WHERE su.id = ch.subject_id AND su.published_at IS NOT NULL)),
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

REVOKE ALL ON FUNCTION app_private.cms_asset_paid(uuid) FROM PUBLIC, anonymous, authenticated, psu_worker;
REVOKE ALL ON FUNCTION app_private.cms_set_node_published(uuid, uuid, uuid, text, uuid, boolean) FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_set_node_published(uuid, uuid, uuid, text, uuid, boolean) TO psu_worker;
