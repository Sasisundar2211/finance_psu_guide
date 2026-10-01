-- Rollback of 0009_practice_mocks_blog.sql (practice MCQs, mock tests, blog).
--
-- Only for a fresh apply: it REFUSES when any 0009 data exists (practice or mock questions,
-- mock tests, plans, links, grants, attempts, blog posts, or audit rows for those targets),
-- because undoing those would lose owner work or student attempts (D28). On dev it is rehearsed
-- right after the apply, before any content is created. 0009 changed no 0008 function body;
-- it only widened cms.audit's target list, which is restored here.

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.mock_attempts') IS NULL THEN
        RAISE EXCEPTION '0009 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.practice_questions) OR EXISTS (SELECT 1 FROM cms.mock_tests)
       OR EXISTS (SELECT 1 FROM cms.mock_questions) OR EXISTS (SELECT 1 FROM cms.course_mocks)
       OR EXISTS (SELECT 1 FROM cms.mock_price_plans) OR EXISTS (SELECT 1 FROM cms.mock_entitlements)
       OR EXISTS (SELECT 1 FROM cms.mock_attempts) OR EXISTS (SELECT 1 FROM cms.blog_posts)
       OR EXISTS (SELECT 1 FROM cms.audit WHERE target IN ('practice', 'mock', 'mock_question', 'mock_plan',
                                                            'mock_entitlement', 'blog')) THEN
        RAISE EXCEPTION 'refusing: 0009 data exists; this rollback is only for a fresh apply';
    END IF;
END $$;

DROP FUNCTION public.practice_questions(uuid), public.my_mock_tests(), public.mock_test_detail(uuid),
    public.mock_start(uuid), public.mock_attempt(uuid), public.mock_checkpoint(uuid, bigint, jsonb),
    public.mock_submit(uuid, bigint, jsonb);

DROP FUNCTION
    app_private.practice_questions(uuid), app_private.my_mock_tests(), app_private.mock_test_detail(uuid),
    app_private.mock_start(uuid), app_private.mock_attempt(uuid),
    app_private.mock_checkpoint(uuid, bigint, jsonb), app_private.mock_submit(uuid, bigint, jsonb),
    app_private.cms_public_mocks(), app_private.cms_public_blog_list(), app_private.cms_public_blog_post(text),
    app_private.cms_blog_list(uuid, uuid, uuid), app_private.cms_create_blog(uuid, uuid, uuid, jsonb),
    app_private.cms_lock_blog(uuid, bigint), app_private.cms_update_blog(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_blog_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_delete_blog(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_grant_mock_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_revoke_mock_access(uuid, uuid, uuid, uuid, uuid, text),
    app_private.cms_student_mock_access(uuid, uuid, uuid, uuid),
    app_private.cms_create_mock_plan(uuid, uuid, uuid, uuid, jsonb), app_private.cms_lock_mock_plan(uuid, bigint),
    app_private.cms_update_mock_plan(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_mock_plan_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_reorder_mock_questions(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_delete_mock_question(uuid, uuid, uuid, uuid),
    app_private.cms_update_mock_question(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_add_mock_question(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_mock_unattempted(uuid),
    app_private.cms_release_mock_results(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_set_mock_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_mock_courses(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_update_mock(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_create_mock(uuid, uuid, uuid, jsonb),
    app_private.cms_mock_link_courses(uuid, jsonb), app_private.cms_lock_mock(uuid, bigint),
    app_private.cms_admin_mock(uuid, uuid, uuid, uuid), app_private.cms_mock_list(uuid, uuid, uuid),
    app_private.cms_delete_practice(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_set_practice_state(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_update_practice(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_lock_practice(uuid, bigint), app_private.cms_create_practice(uuid, uuid, uuid, jsonb),
    app_private.cms_practice_list(uuid, uuid, uuid, uuid),
    app_private.cms_lock_my_attempt(uuid, uuid), app_private.cms_mock_clean_answers(cms.mock_attempts, jsonb),
    app_private.cms_mock_result_json(cms.mock_attempts, cms.mock_tests),
    app_private.cms_mock_running_json(cms.mock_attempts, cms.mock_tests),
    app_private.cms_mock_finalize(uuid, timestamptz, text), app_private.cms_mock_rule_open(text, cms.mock_tests),
    app_private.cms_can_take_mock(uuid, uuid), app_private.cms_can_practice(uuid, uuid),
    app_private.cms_blog_json(cms.blog_posts), app_private.cms_mock_entitlement_json(cms.mock_entitlements),
    app_private.cms_admin_mock_json(cms.mock_tests), app_private.cms_mock_plan_json(cms.mock_price_plans),
    app_private.cms_mock_question_json(cms.mock_questions), app_private.cms_mock_json(cms.mock_tests),
    app_private.cms_practice_json(cms.practice_questions);

DROP TABLE cms.blog_posts, cms.mock_attempts, cms.mock_entitlements, cms.mock_price_plans, cms.course_mocks,
    cms.mock_questions, cms.mock_tests, cms.practice_questions;

DROP FUNCTION app_private.cms_valid_mcq(jsonb, integer);

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check
    CHECK (target IN ('course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image'));

COMMIT;
