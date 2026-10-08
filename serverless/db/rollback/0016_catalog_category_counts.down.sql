-- Rollback of 0016: restores the 0015 app_private.cms_public_catalog() verbatim (drops the 0016 count keys).
BEGIN;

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

COMMIT;
