-- 0023 — Free access to the AAI offering for every signed-up user (DECISIONS.md D56; owner instruction 2026-11-02, issue #27).
--
-- Access stays an ordinary cms.entitlements row, so cms_can_read, cms_can_practice, cms_can_take_mock and my_courses are
-- unchanged and the owner's per-student revoke still applies. R2 objects stay private and presigned.
--   cms.courses.free_for_registered  set here for the one AAI course; there is no owner control for it.
--   profile insert trigger           new accounts. A profile only exists after a verified session claim (0001), so an
--                                    unverified signup gets nothing.
--   backfill                         accounts that already have a profile.
--   price plan trigger               a free course cannot have a live plan, so no checkout can exist for it. The payment
--                                    functions are not touched.
-- A revoked row is never granted again by this file or the trigger. Rollback: db/rollback/0023_free_course_access.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.profiles') IS NULL OR to_regclass('cms.entitlements') IS NULL
       OR to_regclass('cms.price_plans') IS NULL OR to_regprocedure('app_private.cms_audit(uuid, text, text, uuid, jsonb)') IS NULL THEN
        RAISE EXCEPTION '0023 requires 0001, 0003, 0008 and 0010';
    END IF;
    IF (SELECT count(*) FROM cms.courses WHERE title = 'AAI Finance Course Bundle') > 1 THEN
        RAISE EXCEPTION '0023: more than one course is titled AAI Finance Course Bundle; the free offering would be ambiguous';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.price_plans p JOIN cms.courses c ON c.id = p.course_id
               WHERE c.title = 'AAI Finance Course Bundle' AND p.archived_at IS NULL) THEN
        RAISE EXCEPTION '0023: the AAI course has a live price plan; archive it before making the course free';
    END IF;
END;
$$;

ALTER TABLE cms.courses ADD COLUMN free_for_registered boolean NOT NULL DEFAULT false;
ALTER TABLE cms.entitlements DROP CONSTRAINT entitlements_source_check;
ALTER TABLE cms.entitlements ADD CONSTRAINT entitlements_source_check
    CHECK (source IN ('dev-grant', 'owner-grant', 'payment', 'free-registered'));

CREATE FUNCTION app_private.cms_grant_free_courses()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO cms.entitlements (user_id, course_id, source, reason)
    SELECT NEW.user_id, c.id, 'free-registered', 'Free for registered users'
    FROM cms.courses c WHERE c.free_for_registered
    ON CONFLICT (user_id, course_id) DO NOTHING;
    RETURN NULL;
END;
$$;
CREATE TRIGGER profiles_grant_free_courses AFTER INSERT ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION app_private.cms_grant_free_courses();

CREATE FUNCTION app_private.cms_refuse_plan_on_free_course()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.archived_at IS NULL AND EXISTS (SELECT 1 FROM cms.courses c WHERE c.id = NEW.course_id AND c.free_for_registered) THEN
        RAISE EXCEPTION 'FREE_COURSE_NO_PLAN' USING ERRCODE = 'PSU09';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER price_plans_refuse_free_course BEFORE INSERT OR UPDATE ON cms.price_plans
    FOR EACH ROW EXECUTE FUNCTION app_private.cms_refuse_plan_on_free_course();

UPDATE cms.courses SET free_for_registered = true WHERE title = 'AAI Finance Course Bundle';

WITH granted AS (
    INSERT INTO cms.entitlements (user_id, course_id, source, reason)
    SELECT p.user_id, c.id, 'free-registered', 'Free for registered users'
    FROM public.profiles p CROSS JOIN cms.courses c WHERE c.free_for_registered
    ON CONFLICT (user_id, course_id) DO NOTHING
    RETURNING course_id
)
SELECT app_private.cms_audit('00000000-0000-0000-0000-000000000000', 'free-access-backfill', 'course', course_id,
                             jsonb_build_object('accounts', count(*), 'migration', '0023'))
FROM granted GROUP BY course_id;

-- As 0016, plus freeForRegistered.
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

REVOKE ALL ON FUNCTION app_private.cms_grant_free_courses() FROM PUBLIC, anonymous, authenticated, psu_worker;
REVOKE ALL ON FUNCTION app_private.cms_refuse_plan_on_free_course() FROM PUBLIC, anonymous, authenticated, psu_worker;

COMMIT;
