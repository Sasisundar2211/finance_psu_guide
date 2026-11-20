-- Rollback of 0023: free access ends. Rows this feature created are deleted, including revoked ones, because the old
-- source check cannot hold them. Paid and owner-granted rows are untouched. Audit rows are kept. Restores the 0016 catalogue.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_grant_free_courses()') IS NULL THEN
        RAISE EXCEPTION '0023 is not applied here; nothing to roll back';
    END IF;
END $$;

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

DROP TRIGGER price_plans_refuse_free_course ON cms.price_plans;
DROP TRIGGER profiles_grant_free_courses ON public.profiles;
DROP FUNCTION app_private.cms_refuse_plan_on_free_course();
DROP FUNCTION app_private.cms_grant_free_courses();
DELETE FROM cms.entitlements WHERE source = 'free-registered';
ALTER TABLE cms.entitlements DROP CONSTRAINT entitlements_source_check;
ALTER TABLE cms.entitlements ADD CONSTRAINT entitlements_source_check CHECK (source IN ('dev-grant', 'owner-grant', 'payment'));
ALTER TABLE cms.courses DROP COLUMN free_for_registered;

COMMIT;
